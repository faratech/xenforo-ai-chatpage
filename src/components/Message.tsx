import { createPortal } from 'react-dom';
import { use, useState, useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, memo, lazy, Suspense } from 'react';
import { useCompactLayout } from './StartupPrimitives';
import { Tooltip } from './Tooltip';
import { AssistantCard, TypingIndicator, UserCard } from './MessageCards';
import { TurnInProgress } from './turnState';
import { Icon } from './icons';
import { SOURCE_PANEL_EVENT, SOURCE_PANEL_ID, SourcePanelContext } from './sourcePanel';
import type { Annotation, MessageProps } from '../types';
import {
  mergeSourceAnnotations,
  sourceIdentity,
  parseHttpUrl,
  sanitizeAndParseToFragment,
  userTextToFragment,
  hasBareCitation,
  normalizeAssistantMarkup,
  readerAnnotations,
  sanitizeEnhancedHtml,
  splitStreamingMarkdown,
} from '../utils/helpers';
import { downloadFile } from '../utils/downloadFile';
import { ASSISTANT_NAME } from '../config/brand';
import { focusFirstMenuItem, moveMenuFocus } from '../utils/menuFocus';
import { loadOptionalModule } from '../services/lazyImport';
import { reportClientEvent, reportSourceOpened } from '../services/telemetry';

export { QuoteSelection } from './QuoteSelection';

const MessageOverlays = lazy(() => loadOptionalModule(async () => {
  const module = await import('./MessageOverlays');
  return { default: module.MessageOverlays };
}));

/** Quote the same rendered text a reader sees, without toolbar labels, raw
 * Markdown addresses or citation buttons. Leave the actual answer untouched. */
function selectableAnswer(article: HTMLElement): string {
  const body = article.querySelector('.message-content')!.cloneNode(true) as HTMLElement;
  body.querySelectorAll('button,.wf-code-toolbar').forEach(control => control.remove());
  // Marked usually supplies the newline between blocks. Add only missing
  // boundaries, keeping blank lines inside code and logs exactly as shown.
  body.querySelectorAll('br,p,li,pre,tr,h1,h2,h3,h4,h5,h6').forEach(block => {
    if (!block.nextSibling?.textContent?.startsWith('\n')) block.after('\n');
  });
  body.querySelectorAll('td,th').forEach(cell => cell.after('\t'));
  return body.textContent.trimEnd();
}

const fileLabels = {
  file_citation: 'File',
  container_file_citation: 'Attached file',
  file_path: 'Generated file',
};

const COLLAPSED_SOURCE_COUNT = 4;

type MessageComponentProps = MessageProps & {
  /** Copies a stable link to this message when the conversation host supports it. */
  onCopyPermalink?: (messageId: string) => Promise<void> | void;
};

const MAX_EDIT_BYTES = 4096;
const editEncoder = new TextEncoder();

// Only the individual action needs to disappear during a turn. Leave the
// formatted answer, sources, focus state and other controls mounted.
function IdleAction({ children }: { children: React.ReactElement }) {
  return use(TurnInProgress) ? null : children;
}

/**
 * Adds controlled code actions, keyboard-operable answer images, and citation
 * navigation after sanitization. The assistant cannot forge these controls:
 * sanitizeAndParseToFragment removes buttons and data attributes before this runs.
 *
 * Operates directly on the sanitized DocumentFragment so the pipeline never
 * serializes and re-parses an intermediate HTML string before prepareAnswerContent.
 */
interface EnhancedRichContent {
  content: DocumentFragment | string;
  /** True when app-generated controls (code toolbar, image button, citation button) were injected. */
  mutated: boolean;
}

const enhanceRichContent = (
  sanitized: DocumentFragment | string,
  interactiveCitations = true,
): EnhancedRichContent => {
  if (typeof sanitized === 'string') return { content: sanitized, mutated: false };
  let mutated = false;

  for (const table of sanitized.querySelectorAll('table')) {
    mutated = true;
    const wrapper = document.createElement('div');
    wrapper.className = 'wf-table-scroll';
    table.parentNode?.insertBefore(wrapper, table);
    wrapper.append(table);
  }

  for (const pre of sanitized.querySelectorAll('pre')) {
    mutated = true;
    const wrapper = document.createElement('div');
    wrapper.className = 'wf-code-block';
    const toolbar = document.createElement('div');
    toolbar.className = 'wf-code-toolbar';
    const language = pre.querySelector('code')?.className.match(/(?:^|\s)language-([^\s]+)/)?.[1];
    const label = document.createElement('span');
    label.className = 'wf-code-language';
    label.textContent = language || 'Code';

    const actions = document.createElement('span');
    actions.className = 'wf-code-actions';
    for (const [action, text, ariaLabel] of [
      ['wrap', 'Wrap', 'Toggle code wrapping'],
      ['copy', 'Copy', 'Copy code'],
      ['download', 'Download', 'Download code'],
    ] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.codeAction = action;
      button.textContent = text;
      button.setAttribute('aria-label', ariaLabel);
      if (action === 'wrap') button.setAttribute('aria-pressed', 'false');
      actions.appendChild(button);
    }
    toolbar.append(label, actions);
    pre.parentNode?.insertBefore(wrapper, pre);
    wrapper.append(toolbar, pre);
  }

  for (const image of sanitized.querySelectorAll('img')) {
    mutated = true;
    image.classList.add('wf-answer-image');
    image.tabIndex = 0;
    image.setAttribute('role', 'button');
    image.setAttribute('aria-label', `Open image${image.alt ? `: ${image.alt}` : ''}`);
  }

  if (interactiveCitations) {
    for (const marker of sanitized.querySelectorAll('sup')) {
      const match = /^\[(\d+)\]$/.exec(marker.textContent?.trim() ?? '');
      if (!match) continue;
      mutated = true;
      const index = Number(match[1]);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'wf-inline-citation';
      button.dataset.sourceIndex = String(index);
      button.setAttribute('aria-label', `Go to source ${index}`);
      button.title = `Go to source ${index}`;
      button.textContent = String(index);
      marker.replaceChildren(button);
    }
  }

  return { content: sanitized, mutated };
};

interface RenderedAnswerContent {
  html: string;
  citations: Annotation[];
}

const MAX_RENDER_CACHE_ENTRIES = 200;
const renderedAnswerCache = new Map<string, RenderedAnswerContent>();

const getCachedRenderedAnswer = (key: string): RenderedAnswerContent | undefined => {
  const cached = renderedAnswerCache.get(key);
  if (!cached) return undefined;
  renderedAnswerCache.delete(key);
  renderedAnswerCache.set(key, cached);
  return cached;
};

const setCachedRenderedAnswer = (key: string, value: RenderedAnswerContent): void => {
  if (renderedAnswerCache.has(key)) renderedAnswerCache.delete(key);
  else if (renderedAnswerCache.size >= MAX_RENDER_CACHE_ENTRIES) {
    const oldest = renderedAnswerCache.keys().next().value;
    if (oldest !== undefined) renderedAnswerCache.delete(oldest);
  }
  renderedAnswerCache.set(key, value);
};

const isAuthoredSourcesLabel = (element: Element): boolean => {
  if (!/^(?:H[1-6]|P)$/.test(element.tagName)) return false;
  return element.textContent?.trim().replace(/:$/, '').toLowerCase() === 'sources';
};

const appendSafeLinkCitations = (root: ParentNode, citations: Annotation[]): void => {
  root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(anchor => {
    const url = parseHttpUrl(anchor.href);
    if (!url) return;
    citations.push({
      type: 'url_citation',
      url: url.href,
      title: anchor.textContent?.trim() || url.hostname,
    });
  });
};

/**
 * `sanitizeAndParse` keeps its portable string contract, including its Sources
 * footer. Inside the React message surface we lift that generated footer back
 * into data so model links and streamed annotations share one accessible
 * provenance panel. Some providers also append their own Markdown `Sources`
 * section. When structured citations exist, fold that trailing section into
 * the same panel instead of displaying two source lists.
 *
 * Takes the enhanced DocumentFragment from enhanceRichContent and serializes it
 * once at the return. A string input is an unenhanced pass-through (empty
 * content, or no DOM to parse into) and carries no citations.
 */
const prepareAnswerContent = (
  enhanced: DocumentFragment | string,
  hasStructuredAnnotations = false,
  foldSources = true,
): RenderedAnswerContent => {
  if (typeof enhanced === 'string') return { html: enhanced, citations: [] };
  const footer = enhanced.lastElementChild;
  const label = footer?.querySelector(':scope > small:first-child')?.textContent?.trim().toLowerCase();
  const citations: Annotation[] = [];

  if (foldSources && footer instanceof HTMLParagraphElement && label === 'sources:') {
    appendSafeLinkCitations(footer, citations);
    const separator = footer.previousElementSibling;
    footer.remove();
    if (separator?.tagName === 'HR') separator.remove();
  }

  const topLevelElements = [...enhanced.children];
  const authoredSources = foldSources ? [...topLevelElements].reverse().find(isAuthoredSourcesLabel) : undefined;
  if (authoredSources) {
    const authoredTail = topLevelElements.slice(topLevelElements.indexOf(authoredSources));
    const authoredBody = authoredTail.slice(1);
    const isTrailingSourceList = authoredBody.every((element) => {
      if (!/^(?:OL|P|UL)$/.test(element.tagName)) return false;
      // A list folds when its entries cite; a paragraph folds only when it
      // carries no prose of its own — links, citation markers, and numbering
      // aside, the text must be empty. Prose that merely mentions a URL
      // ("See https://… for details") is answer content and stays in the body.
      if (element.querySelector('a[href], sup') === null) return false;
      if (element.tagName !== 'P') return true;
      const clone = element.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('a[href], sup').forEach(node => node.remove());
      const residue = (clone.textContent ?? '')
        .replace(/\[\d+\]/g, '')
        .replace(/[\s·•|,.;:()[\]-]+/g, '');
      return residue.length === 0;
    });
    if (isTrailingSourceList) {
      authoredTail.forEach(element => appendSafeLinkCitations(element, citations));
    }
    if (isTrailingSourceList && (citations.length > 0 || hasStructuredAnnotations)) {
      const precedingSeparator = authoredSources.previousElementSibling;
      authoredTail.forEach(element => element.remove());
      if (precedingSeparator?.tagName === 'HR') precedingSeparator.remove();
    }
  }

  // Serialize once from the enhanced fragment.
  const serializer = document.createElement('div');
  serializer.appendChild(enhanced);
  return { html: serializer.innerHTML, citations };
};

const CODE_FILE_EXTENSIONS: Record<string, string> = {
  bash: 'sh', css: 'css', html: 'html', javascript: 'js', js: 'js', json: 'json',
  powershell: 'ps1', ps1: 'ps1', python: 'py', sql: 'sql', ts: 'ts', typescript: 'ts',
  xml: 'xml', yaml: 'yml', yml: 'yml',
};

const codeFilename = (code: HTMLElement): string => {
  const language = code.className.match(/(?:^|\s)language-([^\s]+)/)?.[1]?.toLowerCase();
  return `windowsforum-snippet.${CODE_FILE_EXTENSIONS[language ?? ''] ?? 'txt'}`;
};

// The side-by-side desktop panel remains nonmodal. When the same panel
// overlays the chat, only the panel should receive keyboard and touch input.
function SourcePanel({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const compact = useCompactLayout();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    const host = panel?.parentElement;
    if (!panel || !host) return;
    if (!panel.contains(document.activeElement)) panel.querySelector('button')?.focus({ preventScroll: true });
    if (!compact) return;
    const siblings = Array.from(host.parentElement?.children ?? [])
      .filter(el => el !== host && !el.hasAttribute('inert'));
    for (const el of siblings) el.setAttribute('inert', '');
    return () => { for (const el of siblings) el.removeAttribute('inert'); };
  }, [compact]);

  return (
    <div ref={ref} className="wf-source-panel"
      role={compact ? 'dialog' : undefined} aria-modal={compact || undefined}
      aria-label={compact ? 'Answer sources' : undefined}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (compact && event.key === 'Tab') {
          const items = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]');
          const first = items[0], last = items[items.length - 1];
          if (document.activeElement === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
      }}>
      {children}
    </div>
  );
}

// Only the newest, completed answer needs a size observer. Keep this out of
// the live stream and avoid reading every old message in a long history.
function AnswerStart({ article }: { article: React.RefObject<HTMLElement | null> }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const row = article.current;
    const pane = row?.closest<HTMLElement>('.chat-messages-container');
    if (!row || !pane || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setLong(pane.clientHeight > 0 && row.offsetHeight > pane.clientHeight);
    });
    observer.observe(row);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [article]);
  if (!long) return null;
  return (
    <button type="button" className="wf-btn wf-btn-sm" onClick={() => {
      const row = article.current;
      const pane = row?.closest<HTMLElement>('.chat-messages-container');
      if (!row || !pane) return;
      pane.scrollTop += row.getBoundingClientRect().top - pane.getBoundingClientRect().top;
      row.focus({ preventScroll: true });
    }}>Start of answer</button>
  );
}

// A historical line range describes the submitted derivative, never a
// download link or proof that the model cited a particular line.
const fileName = (name?: string) => name && !/^(?:v2_.*\.md|(?:diagnostic_)?att_[a-f0-9]{32})$/i.test(name.trim())
  ? name.trim() : 'File';

function suppliedFiles(details: MessageProps['msg']['details'], context: MessageProps['answerContext']) {
  const files = new Map(context?.supplied.map(file => [file.id, fileName(file.name)]));
  for (const item of details?.evidence ?? []) {
    if (item.kind !== 'diagnostic') continue;
    const lines = item.line_start && item.line_end ? ` · lines ${item.line_start}–${item.line_end}` : '';
    files.set(item.attachment_id ?? item.id, fileName(item.title) + lines);
  }
  return [...files.values()];
}

const SourcesList = ({
  annotations,
  files,
  eventId,
  expanded,
  highlightedIndex,
  listId,
  onToggle,
  onClose,
}: {
  annotations: Annotation[];
  files: string[];
  eventId?: string;
  expanded: boolean;
  highlightedIndex: number | null;
  listId: string;
  onToggle: () => void;
  /** Present only in the side panel, which never folds its list. */
  onClose?: () => void;
}) => {
  const hiddenCount = annotations.length - COLLAPSED_SOURCE_COUNT;

  return (
    <section
      aria-label="Sources"
      className="message-file-sources"
    >
      <div className="wf-sources-header">
        <h3 className="wf-sources-title">Sources</h3>
        {onClose ? (
          <button type="button" className="wf-icon-btn" aria-label="Close sources" onClick={onClose}>
            <Icon name="close" />
          </button>
        ) : <span className="wf-sources-count">{annotations.length + files.length}</span>}
      </div>
      {annotations.length > 0 && <h4 className="wf-detail">
        {annotations.every(item => item.type === 'url_citation') ? 'Cited links' : 'Cited sources'}
      </h4>}
      <ol id={listId} className="wf-sources-list">
        {annotations.map((annotation, index) => {
          // Only validated http(s) URLs become links; everything else is text.
          const safeUrl = annotation.type === 'url_citation' ? parseHttpUrl(annotation.url) : null;
          const meta = annotation.type === 'url_citation'
            ? safeUrl?.hostname.replace(/^www\./, '') || 'Link unavailable'
            : fileLabels[annotation.type];
          // File and container handles are private, even when no label was supplied.
          const label = annotation.type === 'url_citation'
            ? annotation.title?.trim() || safeUrl?.hostname || meta
            : annotation.filename && annotation.filename !== annotation.fileId
              && (annotation.type !== 'container_file_citation' || annotation.filename !== annotation.containerId)
              ? fileName(annotation.filename) : meta;
          const showMeta = meta.replace(/^www\./, '').toLowerCase()
            !== label.trim().replace(/^www\./, '').toLowerCase();
          const highlighted = highlightedIndex === index + 1;
          const collapsed = !expanded && index >= COLLAPSED_SOURCE_COUNT;
          return (
            <li
              key={sourceIdentity(annotation)}
              className="wf-source-row"
              style={collapsed ? { display: 'none' } : undefined}
              tabIndex={-1}
              aria-label={`Source ${index + 1}: ${label}`}
              data-source-row-index={index + 1}
              data-source-highlighted={highlighted ? 'true' : undefined}
              data-source-collapsed={collapsed ? 'true' : undefined}
            >
              <div className="wf-source-row-inner">
                {safeUrl ? (
                  <a
                    className="wf-source-link"
                    href={safeUrl.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={label}
                    onClick={() => reportSourceOpened('url', index + 1, eventId)}
                  >
                    {label}
                  </a>
                ) : (
                  <span className="wf-source-link">{label}</span>
                )}
                {showMeta && (
                  <span className="wf-source-meta">{meta}</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!onClose && hiddenCount > 0 && (
        <button
          className="wf-btn wf-btn-sm wf-source-toggle"
          type="button"
          aria-controls={listId}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          {expanded ? 'Show fewer sources' : `Show ${hiddenCount} more ${hiddenCount === 1 ? 'source' : 'sources'}`}
        </button>
      )}
      {files.length > 0 && (
        <div className="wf-supplied">
          <h4 className="wf-detail">Files supplied</h4>
          <ul className="wf-sources-list">
            {files.map((label, i) => <li key={i} className="wf-source-row"><bdi>{label}</bdi></li>)}
          </ul>
        </div>
      )}
    </section>
  );
};

// The input has already passed the streaming fence and partial-token checks.
// Only split simple single-line paragraphs and ATX headings. Keep everything
// from the first list, table, fence, link, raw tag or citation together so
// later text can still affect numbering, reference links and block structure.
function makePrefixPartitioner() {
  // Per reply, retain only blocks ending at an actual blank line. Check the
  // exact prefix on every call so corrections and discarded renders are safe.
  let prefix = '';
  let stable: string[] = [];
  return (closed: string) => {
    const reuse = closed.startsWith(prefix);
    const blocks = reuse ? stable.slice() : [];
    let start = reuse ? prefix.length : 0;
    const boundaries = /\n[ \t]*\n+/g;
    boundaries.lastIndex = start;
    let next = start;
    while (start < closed.length && blocks.length < 128) {
      const boundary = boundaries.exec(closed);
      const block = closed.slice(start, boundary?.index ?? closed.length).replace(/\n$/, '');
      if (!/^(?:\p{L}|#{1,6}[ \t])/u.test(block)
        || /[\n\r<[@]|(?:https?|ftp):|www\.|\bsources\b/i.test(block) || hasBareCitation(block)) break;
      blocks.push(block);
      start = boundary ? boundaries.lastIndex : closed.length;
      if (boundary) next = start;
    }
    prefix = closed.slice(0, next);
    stable = blocks.slice(0, next === start ? blocks.length : -1);
    return { blocks, rest: closed.slice(start) };
  };
}

const StreamingBlock = memo(function StreamingBlock({ source }: { source: string }) {
  const enhanced = enhanceRichContent(sanitizeAndParseToFragment(source), false);
  const prepared = prepareAnswerContent(enhanced.content);
  const html = enhanced.mutated ? sanitizeEnhancedHtml(prepared.html) : prepared.html;
  return <div className="wf-stream-block" dangerouslySetInnerHTML={{ __html: html }} />;
});

/**
 * Text that is not formatted yet. `closed` holds whole blocks, set apart the
 * way they will be once formatted: a blank line drawn as such is taller than
 * the gap it becomes, and the answer would shrink at every paragraph.
 */
function StreamTail({ closed = '', trailing }: { closed?: string; trailing: string }) {
  return (
    <>
      {closed.split(/\n[^\S\n]*\n/).map((block, index) => {
        const text = block.replace(/^\n+|\n+$/g, '');
        return text && <span key={index} className="wf-streaming-plain">{text}</span>;
      })}
      {/* A new paragraph is a new element. Reusing this one would count as the old text moving. */}
      <span key={closed.length} className="wf-streaming-plain">
        {trailing}
        <span className="streaming-cursor" aria-hidden="true" />
      </span>
    </>
  );
}

function RevisableBlocks({ closed, trailing }: { closed: string; trailing: string }) {
  const [formatted, setFormatted] = useState(closed);
  const latest = useRef(closed);
  const pending = formatted !== closed;
  useEffect(() => { latest.current = closed; }, [closed]);
  // Coalesce expensive full-prefix parses. A continuously arriving stream
  // cannot postpone the timer. New text is always shown immediately as text.
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setFormatted(latest.current), 120);
    return () => window.clearTimeout(timer);
  }, [formatted, pending]);
  const visible = closed.startsWith(formatted) ? formatted : closed;
  return (
    <>
      <StreamingBlock source={visible} />
      {/* A new key when the formatted part grows: the browser would score one
          element reused further down as content that jumped. */}
      <StreamTail key={visible.length} closed={closed.slice(visible.length)} trailing={trailing} />
    </>
  );
}

function StreamingMarkdown({ content }: { content: string }) {
  const { closed, trailing } = splitStreamingMarkdown(content);
  const partition = useMemo(() => makePrefixPartitioner(), []);
  const { blocks, rest } = useMemo(() => partition(closed), [closed, partition]);
  return (
    <>
      {blocks.map((source, index) => <StreamingBlock key={index} source={source} />)}
      {rest ? <RevisableBlocks closed={rest} trailing={trailing} /> : <StreamTail key={closed.length} trailing={trailing} />}
    </>
  );
}

// Only the latest eligible answer mounts an observer. A long answer can
// finish well before its footer reaches the reader.
function AnswerActions({ id, action, unresolved, canBranch, menu }: {
  id: string;
  action: NonNullable<MessageProps['onAnswerAction']>;
  unresolved?: boolean;
  canBranch: boolean;
  menu: React.RefObject<HTMLButtonElement | null>;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (unresolved || !row.current || typeof IntersectionObserver === 'undefined') return;
    const element = row.current;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || document.hidden) return;
      observer.disconnect();
      document.removeEventListener('visibilitychange', observe);
      action(id, 'prompt_shown');
    });
    function observe() {
      observer.disconnect();
      if (!document.hidden) observer.observe(element);
    }
    observe();
    document.addEventListener('visibilitychange', observe);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', observe);
    };
  }, [action, id, unresolved]);

  return (
    <div className="wf-row wf-outcome" ref={row} role="group" aria-label={unresolved ? 'Next steps' : 'Did this solve your problem?'}>
      <button type="button" className="wf-btn wf-btn-sm wf-btn-outlined"
        onClick={() => {
          if (!unresolved) menu.current?.focus({ preventScroll: true });
          action(id, unresolved ? 'describe' : 'resolved');
        }}>
        {!unresolved && <Icon name="check" size={16} />}
        {unresolved ? 'Tell us what happened' : 'Solved my problem'}
      </button>
      {(!unresolved || canBranch) && (
        <button type="button" className="wf-btn wf-btn-sm" onClick={event => {
          if (event.detail > 1) return;
          if (!unresolved) row.current?.querySelector('button')?.focus({ preventScroll: true });
          action(id, unresolved ? 'branch' : 'unresolved');
        }}>
          {unresolved ? 'Try another approach' : 'Still unresolved'}
        </button>
      )}
    </div>
  );
}

/**
 * Message Component — WindowsForum "Ask the AI" bubble layout.
 * User messages are right-aligned neutral bubbles; answers are plain text with
 * a quiet action row. Sources open in the chat's side panel.
 *
 * Completed blocks can render during a stream. The unfinished tail remains
 * escaped plain text until a block boundary or the final answer.
 */
export const Message = memo<MessageComponentProps>(({ msg,
  userName,
  onEdit,
  onRegenerate,
  onRetry,
  isLastMessage,
  isLastUserMessage,
  canBranch = false,
  isStreaming,
  isBusy: readOnly = false,
  isSpeaking = false,
  onSpeak,
  onStopSpeaking,
  feedback,
  feedbackPending = false,
  onFeedback,
  onAnswerAction,
  answerContext,
  onQuote,
  unresolved,
  onCopyPermalink,
}) => {
  const isUser = msg.role === 'user';
  const canQuote = !!onQuote && !isUser && !isStreaming && msg.status === 'complete';
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const [editError, setEditError] = useState('');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [actionAnnouncement, setActionAnnouncement] = useState('');
  const [selectedImage, setSelectedImage] = useState<{ src: string; alt: string } | null>(null);
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false);
  const [feedbackReason, setFeedbackReason] = useState('');
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const usesSourcePanel = use(SourcePanelContext);
  const [sourcePanelOpen, setSourcePanelOpen] = useState(false);
  const sourceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [highlightedSourceIndex, setHighlightedSourceIndex] = useState<number | null>(null);
  const [actionsMenuAnchor, setActionsMenuAnchor] = useState<HTMLElement | null>(null);
  // React's use(context) subscribes only while the edit menu needs it. Copy-only triggers stay usable during an answer.
  const needsBusyState = isUser && (!onCopyPermalink || actionsMenuAnchor !== null);
  const isBusy = readOnly || (needsBusyState && use(TurnInProgress));
  const sourcesListId = useId();
  const actionsMenuId = useId();
  const articleRef = useRef<HTMLElement | null>(null);
  const actionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const editInputRef = useRef<HTMLTextAreaElement | null>(null);
  const editFieldId = useId();
  const editHelpId = useId();
  const [overlaysMounted, setOverlaysMounted] = useState(false);
  const actionsMenuWrapRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!actionsMenuAnchor) return;
    const menu = actionsMenuWrapRef.current?.querySelector<HTMLElement>('[role="menu"]');
    const pane = actionsMenuAnchor.closest('.chat-messages-container');
    if (!menu || !pane) return;
    // Account for wrapped labels and a narrow or
    // resized transcript. The rest of the message rows need no observer.
    const fit = () => {
      const bounds = pane.getBoundingClientRect();
      const trigger = actionsMenuAnchor.getBoundingClientRect();
      const above = trigger.top - bounds.top - 6;
      const below = bounds.bottom - trigger.bottom - 6;
      menu.style.maxWidth = `${Math.max(0, pane.clientWidth - 12)}px`;
      menu.style.transform = '';
      const upwards = below < menu.scrollHeight + 2 && above > below;
      menu.classList.toggle('is-above', upwards);
      menu.style.maxHeight = `${Math.max(44, upwards ? above : below)}px`;
      const box = menu.getBoundingClientRect();
      const shift = Math.max(bounds.left + 6 - box.left, Math.min(0, bounds.left + pane.clientWidth - 6 - box.right));
      menu.style.transform = `translateX(${shift}px)`;
    };
    fit();
    focusFirstMenuItem(menu);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(pane);
    return () => observer?.disconnect();
  }, [actionsMenuAnchor]);

  useEffect(() => {
    if (!actionsMenuAnchor) return;
    const onPointerDown = (event: MouseEvent) => {
      if (actionsMenuWrapRef.current && !actionsMenuWrapRef.current.contains(event.target as Node)) {
        setActionsMenuAnchor(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActionsMenuAnchor(null);
        actionsButtonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [actionsMenuAnchor]);
  const pendingSourceFocusRef = useRef<number | null>(null);
  const sourceHighlightResetRef = useRef<number | null>(null);

  const annotations = useMemo(() => readerAnnotations(msg.annotations), [msg.annotations]);
  const hasStructuredAnnotations = annotations.length > 0;
  const renderedAnswer = useMemo(
    () => {
      if (isStreaming) return { html: '', citations: [] };
      const cacheKey = `${isUser ? 'u' : 'a'}:${hasStructuredAnnotations ? '1' : '0'}:${msg.rawContent}`;
      const cached = getCachedRenderedAnswer(cacheKey);
      if (cached) return cached;
      // User text is shown as typed: no Markdown, no [n] markers and no
      // Sources section to fold away.
      const enhanced = enhanceRichContent(isUser
        ? userTextToFragment(msg.rawContent)
        : sanitizeAndParseToFragment(msg.rawContent), !isUser);
      const prepared = prepareAnswerContent(enhanced.content, hasStructuredAnnotations, !isUser);
      // When enhanceRichContent injected app controls (code toolbars, image
      // buttons, citation buttons), sanitize once more so nothing that slipped
      // in during DOM mutation reaches dangerouslySetInnerHTML. Unmutated
      // fragments are already strict subsets of DOMPurify output.
      const result = {
        html: enhanced.mutated ? sanitizeEnhancedHtml(prepared.html) : prepared.html,
        citations: prepared.citations,
      };
      setCachedRenderedAnswer(cacheKey, result);
      return result;
    },
    [msg.rawContent, hasStructuredAnnotations, isStreaming, isUser]
  );
  const renderedContent = renderedAnswer.html;
  // Native table semantics stay on the table. Only an overflowing wrapper
  // needs a keyboard stop, and only finished answers need an observer.
  useEffect(() => {
    if (!renderedContent.includes('wf-table-scroll') || !articleRef.current) return;
    const update = (box: HTMLElement) => {
      if (box.scrollWidth > box.clientWidth + 1) {
        box.tabIndex = 0;
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', 'Table with more columns. Use the left and right arrow keys to scroll.');
      } else {
        box.removeAttribute('tabindex');
        box.removeAttribute('role');
        box.removeAttribute('aria-label');
      }
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
      for (const entry of entries) if (entry.contentRect.width) update(entry.target as HTMLElement);
    });
    for (const box of articleRef.current.querySelectorAll<HTMLElement>('.wf-table-scroll')) {
      if (observer) observer.observe(box);
      else update(box);
    }
    return () => observer?.disconnect();
  }, [renderedContent]);

  const visibleAnnotations = useMemo(
    () => isStreaming ? [] : mergeSourceAnnotations(renderedAnswer.citations, annotations),
    [annotations, isStreaming, renderedAnswer.citations],
  );

  const files = useMemo(() => suppliedFiles(msg.details, answerContext), [msg.details, answerContext]);
  const hasSources = visibleAnnotations.length > 0 || files.length > 0;

  const copyResetRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current);
    if (sourceHighlightResetRef.current !== null) window.clearTimeout(sourceHighlightResetRef.current);
  }, []);

  const focusSourceRow = useCallback((index: number): boolean => {
    const scope = usesSourcePanel ? document.getElementById(SOURCE_PANEL_ID) : articleRef.current;
    // Another answer may still own the panel while this one is opening.
    if (usesSourcePanel && !sourcePanelOpen) return false;
    const row = scope?.querySelector<HTMLElement>(`[data-source-row-index="${index}"]`);
    if (!row || row.dataset.sourceCollapsed === 'true') return false;

    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView?.({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
    row.focus({ preventScroll: true });
    setHighlightedSourceIndex(index);
    setActionAnnouncement(`Source ${index} focused.`);

    if (sourceHighlightResetRef.current !== null) {
      window.clearTimeout(sourceHighlightResetRef.current);
    }
    sourceHighlightResetRef.current = window.setTimeout(() => {
      sourceHighlightResetRef.current = null;
      setHighlightedSourceIndex(current => current === index ? null : current);
    }, 2200);
    return true;
  }, [sourcePanelOpen, usesSourcePanel]);

  const openSourcePanel = useCallback(() => {
    window.dispatchEvent(new CustomEvent(SOURCE_PANEL_EVENT, { detail: msg.id }));
    setSourcePanelOpen(true);
  }, [msg.id]);

  const closeSourcePanel = useCallback(() => {
    setSourcePanelOpen(false);
    requestAnimationFrame(() => sourceTriggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!sourcePanelOpen) return;
    const onOtherOpened = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== msg.id) setSourcePanelOpen(false);
    };
    window.addEventListener(SOURCE_PANEL_EVENT, onOtherOpened);
    return () => window.removeEventListener(SOURCE_PANEL_EVENT, onOtherOpened);
  }, [msg.id, sourcePanelOpen]);

  const focusSource = useCallback((index: number) => {
    if (index < 1 || index > visibleAnnotations.length) return;
    if (focusSourceRow(index)) return;

    pendingSourceFocusRef.current = index;
    if (usesSourcePanel) openSourcePanel();
    else if (index > COLLAPSED_SOURCE_COUNT) setSourcesExpanded(true);
  }, [focusSourceRow, openSourcePanel, usesSourcePanel, visibleAnnotations.length]);

  useEffect(() => {
    const pendingIndex = pendingSourceFocusRef.current;
    if (pendingIndex !== null && focusSourceRow(pendingIndex)) {
      pendingSourceFocusRef.current = null;
    }
  }, [focusSourceRow, sourcesExpanded, visibleAnnotations.length]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(isUser ? msg.rawContent : normalizeAssistantMarkup(msg.rawContent));
      setCopyStatus('copied');
      setActionAnnouncement('Message copied.');
      reportClientEvent('message_copied', {
        eventId: msg.turnId,
        outcome: isUser ? 'user' : 'assistant',
      });
    } catch (error) {
      console.error('Clipboard write failed:', error);
      setCopyStatus('failed');
      setActionAnnouncement('Message could not be copied.');
    }
    // Repeated clicks must not let an earlier timer clear a later "Copied!",
    // and a pending timer must not outlive the component.
    if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current);
    copyResetRef.current = window.setTimeout(() => {
      copyResetRef.current = null;
      setCopyStatus('idle');
    }, 3500);
  }, [isUser, msg.rawContent, msg.turnId]);

  const handleRichContentClick = useCallback((event: React.MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const citationButton = target.closest<HTMLButtonElement>('button.wf-inline-citation[data-source-index]');
    if (citationButton) {
      const sourceIndex = Number(citationButton.dataset.sourceIndex);
      if (Number.isInteger(sourceIndex)) {
        event.preventDefault();
        focusSource(sourceIndex);
      }
      return;
    }

    const button = target.closest<HTMLButtonElement>('button[data-code-action]');
    if (button) {
      const block = button.closest<HTMLElement>('.wf-code-block');
      const code = block?.querySelector<HTMLElement>('code');
      if (!block || !code) return;
      const action = button.dataset.codeAction;
      if (action === 'wrap') {
        const wrapped = block.classList.toggle('is-wrapped');
        button.setAttribute('aria-pressed', String(wrapped));
        button.textContent = wrapped ? 'Scroll' : 'Wrap';
        setActionAnnouncement(wrapped ? 'Code wrapping enabled.' : 'Code wrapping disabled.');
      } else if (action === 'copy') {
        // Without the final line break, a console waits for Enter after a paste.
        void navigator.clipboard.writeText((code.textContent ?? '').replace(/\n$/, '')).then(() => {
          button.textContent = 'Copied';
          setActionAnnouncement('Code copied.');
          window.setTimeout(() => { if (button.isConnected) button.textContent = 'Copy'; }, 1800);
        }).catch(() => setActionAnnouncement('Code could not be copied.'));
      } else if (action === 'download') {
        downloadFile({
          blob: new Blob([code.textContent ?? ''], { type: 'text/plain;charset=utf-8' }),
          filename: codeFilename(code),
        });
        setActionAnnouncement('Code download started.');
      }
      return;
    }

    const link = target.closest<HTMLAnchorElement>('a[href]');
    const sourceUrl = link ? parseHttpUrl(link.href) : null;
    if (sourceUrl) {
      const candidateIndex = Number(link?.dataset.sourceIndex);
      reportSourceOpened(
        'url',
        Number.isInteger(candidateIndex) && candidateIndex > 0 ? candidateIndex : undefined,
        msg.turnId,
      );
    }

    const image = target.closest<HTMLImageElement>('img.wf-answer-image');
    if (image) {
      setOverlaysMounted(true);
      setSelectedImage({ src: image.currentSrc || image.src, alt: image.alt || 'Answer image' });
    }
  }, [focusSource, msg.turnId]);

  const handleRichContentKeyDown = useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (!(target instanceof HTMLImageElement) || !target.classList.contains('wf-answer-image')) return;
    event.preventDefault();
    setOverlaysMounted(true);
    setSelectedImage({ src: target.currentSrc || target.src, alt: target.alt || 'Answer image' });
  }, []);

  const closeEditorAndRestoreFocus = useCallback(() => {
    setIsEditing(false);
    requestAnimationFrame(() => (actionsButtonRef.current ?? articleRef.current)?.focus());
  }, []);

  const handleEdit = useCallback(() => {
    if (isEditing) {
      if (!isUser) {
        const field = editInputRef.current;
        const text = field?.value.slice(field.selectionStart, field.selectionEnd) ?? '';
        if (!text.trim()) {
          setEditError('Select text in the answer first.');
          field?.focus();
        } else if (onQuote?.(msg.id, text)) {
          setIsEditing(false);
        }
        return;
      }
      const trimmed = editText.trim();
      const bytes = editEncoder.encode(trimmed).byteLength;
      if (!trimmed) {
        setEditError('Enter a message before saving.');
        return;
      }
      if (bytes > MAX_EDIT_BYTES) {
        const excess = bytes - MAX_EDIT_BYTES;
        setEditError(`Message is ${excess} ${excess === 1 ? 'byte' : 'bytes'} too long.`);
        return;
      }
      setEditError('');
      const sent = onEdit(msg.id, trimmed);
      if (sent === null) return;
      if (!sent) {
        setEditError('This edit cannot be sent yet. Reconnect or finish the current chat action, then try again.');
        return;
      }
      closeEditorAndRestoreFocus();
    } else {
      setEditText(isUser ? msg.rawContent : selectableAnswer(articleRef.current!));
      setEditError('');
      setIsEditing(true);
    }
  }, [closeEditorAndRestoreFocus, isEditing, editText, msg.id, msg.rawContent, onEdit, isUser, onQuote]);

  const handleCopyPermalink = useCallback(async () => {
    if (!onCopyPermalink) return;
    try {
      await onCopyPermalink(msg.id);
      setActionAnnouncement('Link to message copied.');
    } catch (error) {
      console.error('Message link copy failed:', error);
      setActionAnnouncement('Link to message could not be copied.');
    }
  }, [msg.id, onCopyPermalink]);

  const isThinking = isStreaming && !msg.rawContent.trim();

  const contentBlock = isThinking ? (
    <TypingIndicator />
  ) : isStreaming ? (
    <div
      className="message-content"
      dir="auto"
      onClick={handleRichContentClick}
      onKeyDown={handleRichContentKeyDown}
    >
      <StreamingMarkdown key={msg.id} content={msg.rawContent} />
    </div>
  ) : (
    <div
      className="message-content"
      dir="auto"
      onClick={handleRichContentClick}
      onKeyDown={handleRichContentKeyDown}
      data-wf-answer={canQuote ? msg.id : undefined}
      dangerouslySetInnerHTML={{ __html: renderedContent }}
    />
  );

  const actions = !isStreaming && !isEditing && (
    <div className="message-actions">
      <Tooltip title={copyStatus === 'copied' ? 'Copied!' : copyStatus === 'failed' ? 'Copy failed' : 'Copy'}>
        <button type="button" className="wf-icon-btn" onClick={() => { void handleCopy(); }} aria-label="Copy message content">
          {copyStatus === 'copied' ? <Icon name="check" /> : <Icon name="copy" />}
        </button>
      </Tooltip>

      {isUser && msg.status === 'failed' && !isBusy && (
        <IdleAction>
          <Tooltip title="Retry">
            <button type="button" className="wf-icon-btn" onClick={() => onRetry(msg.id)} aria-label="Retry message">
              <Icon name="refresh" />
            </button>
          </Tooltip>
        </IdleAction>
      )}

      {!isUser && (isLastMessage || canBranch) && !isBusy && (
        <IdleAction>
          <Tooltip title="Regenerate">
            <button type="button" className="wf-icon-btn" onClick={() => onRegenerate(msg.id)} aria-label="Regenerate response">
              <Icon name="refresh" />
            </button>
          </Tooltip>
        </IdleAction>
      )}

      {!isUser && msg.responseId && msg.turnId && onFeedback && (
        <>
          <Tooltip title="Helpful">
            <button
              type="button"
              className="wf-icon-btn"
              aria-label="Helpful"
              aria-pressed={feedback === 'up'}
              disabled={feedbackPending}
              onClick={() => { void onFeedback(msg.id, 'up'); }}
            >
              <Icon name="thumbUp" />
            </button>
          </Tooltip>
          <Tooltip title="Not helpful">
            <button
              type="button"
              className="wf-icon-btn"
              aria-label="Not helpful"
              aria-pressed={feedback === 'down'}
              disabled={feedbackPending}
              onClick={() => {
                setOverlaysMounted(true);
                setFeedbackDialogOpen(true);
              }}
            >
              <Icon name="thumbDown" />
            </button>
          </Tooltip>
        </>
      )}

      {(onCopyPermalink || canQuote
        || (isUser && (isLastUserMessage || canBranch) && !isBusy)
        || (!isUser && Boolean(onSpeak))) && (
        <div ref={actionsMenuWrapRef} className="wf-msg-menu-wrap">
          <Tooltip title="Message actions">
            <button
              ref={actionsButtonRef}
              type="button"
              className="wf-icon-btn"
              aria-label="Message actions"
              aria-haspopup="menu"
              aria-controls={actionsMenuAnchor ? actionsMenuId : undefined}
              aria-expanded={actionsMenuAnchor ? 'true' : undefined}
              onClick={(event) => {
                const target = event.currentTarget;
                setActionsMenuAnchor(current => current ? null : target);
              }}
            >
              <Icon name="more" />
            </button>
          </Tooltip>
          {actionsMenuAnchor && (
            <div
              id={actionsMenuId}
              role="menu"
              aria-label="Message actions"
              className="wf-msg-menu"
              onKeyDown={moveMenuFocus}
              onClick={(event) => {
                if (!(event.target as Element).closest('button')) return;
                setActionsMenuAnchor(null);
                actionsButtonRef.current?.focus();
              }}
            >
              {onCopyPermalink && (
                <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={() => { void handleCopyPermalink(); }}>
                  <Icon name="link" />
                  <span>Copy link to this message</span>
                </button>
              )}
              {canQuote && (
                <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={handleEdit}>
                  <Icon name="chat" />Ask about selection
                </button>
              )}
              {isUser && (isLastUserMessage || canBranch) && !isBusy && (
                <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={handleEdit}>
                  <Icon name="edit" />
                  <span>Edit message</span>
                </button>
              )}
              {!isUser && onSpeak && (
                <button
                  type="button"
                  role="menuitem"
                  className="wf-msg-menu-item"
                  onClick={() => {
                    if (isSpeaking) onStopSpeaking?.();
                    else void onSpeak(msg.id, msg.rawContent);
                  }}
                >
                  {isSpeaking
                    ? <Icon name="stop" />
                    : <Icon name="volume" />}
                  <span>{isSpeaking ? 'Stop reading aloud' : 'Read aloud'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {usesSourcePanel && hasSources && (
        <button
          ref={sourceTriggerRef}
          type="button"
          className="wf-btn wf-btn-sm wf-sources-trigger"
          aria-expanded={sourcePanelOpen}
          aria-controls={sourcePanelOpen ? SOURCE_PANEL_ID : undefined}
          onClick={sourcePanelOpen ? closeSourcePanel : openSourcePanel}
        >
          {visibleAnnotations.length > 0 && `${visibleAnnotations.length} ${visibleAnnotations.length === 1 ? 'source' : 'sources'}`}
          {files.length > 0 && `${visibleAnnotations.length ? ' · ' : ''}${files.length} ${files.length === 1 ? 'file' : 'files'} supplied`}
        </button>
      )}
      {!isUser && isLastMessage && <AnswerStart article={articleRef} />}
    </div>
  );

  const sourcePanelHost = sourcePanelOpen ? document.getElementById(SOURCE_PANEL_ID) : null;

  const editor = isEditing && (
    <div className="wf-msg-editor">
      <label className={isUser ? 'wf-sr-only' : 'wf-field-label'} htmlFor={editFieldId}>
        {isUser ? 'Edit message' : 'Select text from the answer'}
      </label>
      <textarea
        id={editFieldId}
        ref={editInputRef}
        className={editError ? 'wf-msg-editor-input is-error' : 'wf-msg-editor-input'}
        readOnly={!isUser}
        value={editText}
        onChange={(e) => setEditText(e.target.value)}
        autoFocus
        rows={isUser ? 3 : 7}
        aria-invalid={Boolean(editError) || undefined}
        aria-describedby={editHelpId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') closeEditorAndRestoreFocus();
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) handleEdit();
        }}
      />
      <div id={editHelpId} className={editError ? 'wf-msg-editor-help is-error' : 'wf-msg-editor-help'}>
        {editError || (isUser ? `${editEncoder.encode(editText).byteLength} / ${MAX_EDIT_BYTES} bytes`
          : 'Use Shift and the arrow keys to select a passage.')}
      </div>
      <div className="wf-msg-editor-actions">
        <button type="button" className="wf-btn wf-btn-contained wf-btn-sm" onClick={handleEdit}>
          <Icon name="check" size={16} />
          {isUser ? 'Save' : 'Quote selection'}
        </button>
        <button type="button" className="wf-btn wf-btn-sm" onClick={closeEditorAndRestoreFocus}>
          <Icon name="close" />
          Cancel
        </button>
      </div>
    </div>
  );

  return (
    <>
    <article
      ref={articleRef}
      id={`wf-message-${msg.id}`}
      className="wf-msg-article"
      data-wf-message-editing={isEditing ? 'true' : undefined}
      tabIndex={-1}
      aria-label={`${isUser ? userName : ASSISTANT_NAME} message`}
    >
      <div className="wf-msg-inner">
        {isUser ? (
          <UserCard msg={msg} editor={editor} actions={actions}>
            {contentBlock}
          </UserCard>
        ) : (
          <AssistantCard timestamp={msg.timestamp} editor={editor} actions={actions}>
            {contentBlock}
            {answerContext?.recovery && (
              <p className="wf-note" role="note">{answerContext.recovery === 'limited'
                ? 'Only part of the earlier chat was restored. Repeat any missing details.'
                : 'Earlier messages were restored for this reply.'}</p>
            )}
            {hasSources && !isStreaming && (
              <div className={usesSourcePanel ? 'wf-print-sources' : undefined}>
              <SourcesList
                annotations={visibleAnnotations}
                files={files}
                eventId={msg.turnId}
                expanded={sourcesExpanded}
                highlightedIndex={highlightedSourceIndex}
                listId={sourcesListId}
                onToggle={() => {
                  setSourcesExpanded(current => !current);
                  setHighlightedSourceIndex(null);
                }}
              />
              </div>
            )}
          </AssistantCard>
        )}
        {onAnswerAction && !isEditing && !isUser && !isStreaming && msg.status === 'complete' && (
          <AnswerActions id={msg.id} action={onAnswerAction} menu={actionsButtonRef}
            unresolved={unresolved} canBranch={canBranch} />
        )}
      </div>
      <div className="wf-sr-only" role="status" aria-live="polite">{actionAnnouncement}</div>
    </article>

    {sourcePanelHost && createPortal(
      <SourcePanel onClose={closeSourcePanel}>
        <SourcesList
          annotations={visibleAnnotations}
          files={files}
          eventId={msg.turnId}
          expanded
          highlightedIndex={highlightedSourceIndex}
          listId={`${sourcesListId}-panel`}
          onToggle={() => undefined}
          onClose={closeSourcePanel}
        />
      </SourcePanel>,
      sourcePanelHost,
    )}

    {overlaysMounted && (
      <Suspense fallback={null}>
        <MessageOverlays
          msgId={msg.id}
          feedbackPending={feedbackPending}
          onFeedback={onFeedback}
          selectedImage={selectedImage}
          onCloseImage={() => setSelectedImage(null)}
          feedbackDialogOpen={feedbackDialogOpen}
          onCloseFeedbackDialog={() => setFeedbackDialogOpen(false)}
          feedbackReason={feedbackReason}
          onChangeFeedbackReason={setFeedbackReason}
        />
      </Suspense>
    )}
    </>
  );
});
