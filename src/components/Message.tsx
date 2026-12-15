import { use, useState, useCallback, useEffect, useId, useMemo, useRef, memo, lazy, Suspense } from 'react';
import { Tooltip } from './Tooltip';
import { AssistantCard, TypingIndicator, UserCard } from './MessageCards';
import { TurnInProgress } from './turnState';
import { CheckIcon } from './StartupPrimitives';
import type { Annotation, MessageProps } from '../types';
import {
  canonicalHttpUrlKey,
  parseHttpUrl,
  sanitizeAndParseToFragment,
  sanitizeEnhancedHtml,
  splitStreamingMarkdown,
} from '../utils/helpers';
import { ASSISTANT_NAME } from '../config/brand';
import { loadLazyModule } from '../services/lazyImport';
const SupportResponseDetails = lazy(() => loadLazyModule(async () => {
  const [module, { MuiThemeBridge }] = await Promise.all([
    import('./SupportResponseDetails'),
    import('./MuiThemeBridge'),
  ]);
  const Wrapped = (props: React.ComponentProps<typeof module.SupportResponseDetails>) => (
    <MuiThemeBridge>
      <module.SupportResponseDetails {...props} />
    </MuiThemeBridge>
  );
  return { default: Wrapped };
}));
const MessageOverlays = lazy(() => loadLazyModule(async () => {
  const module = await import('./MessageOverlays');
  return { default: module.MessageOverlays };
}));
import { reportClientEvent, reportSourceOpened, type SourceKind } from '../services/telemetry';

const MsgIcon = ({ path, testId }: { path: string; testId: string }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" data-testid={testId}>
    <path d={path} />
  </svg>
);
const COPY_PATH = 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2m0 16H8V7h11z';
const REFRESH_PATH = 'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z';
const MORE_HORIZ_PATH = 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2m12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2m-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2';
const CLOSE_PATH = 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z';
const LINK_PATH = 'M17 7h-4v2h4c1.65 0 3 1.35 3 3s-1.35 3-3 3h-4v2h4c2.76 0 5-2.24 5-5s-2.24-5-5-5m-6 8H7c-1.65 0-3-1.35-3-3s1.35-3 3-3h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4zm-3-4h8v2H8z';
const EDIT_PATH = 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z';
const STOP_CIRCLE_PATH = 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2m0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8m4-4H8V8h8z';
const VOLUME_UP_PATH = 'M3 9v6h4l5 5V4L7 9zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02M14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77';
const THUMB_UP_PATH = 'M9 21h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.58 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2M9 9l4.34-4.34L12 10h9v2l-3 7H9zM1 9h4v12H1z';
const THUMB_DOWN_PATH = 'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2m0 12-4.34 4.34L12 14H3v-2l3-7h9zm4-12h4v12h-4z';

const citationLabel = (annotation: Annotation): string => {
  switch (annotation.type) {
    case 'url_citation': {
      if (annotation.title?.trim()) return annotation.title.trim();
      const url = parseHttpUrl(annotation.url);
      return url ? url.hostname : annotation.url;
    }
    case 'file_citation':
      return annotation.filename || annotation.fileId || 'Source';
    case 'container_file_citation':
      return annotation.filename || annotation.fileId || annotation.containerId || 'Source';
    case 'file_path':
      return annotation.filename || annotation.fileId || 'Source';
  }
};

const citationReactKey = (annotation: Annotation, index: number): string => {
  switch (annotation.type) {
    case 'url_citation':
      return `url_${canonicalHttpUrlKey(annotation.url) ?? annotation.url}_${index}`;
    case 'file_citation':
      return `file_${annotation.fileId || annotation.filename || ''}_${index}`;
    case 'container_file_citation':
      return `container_${annotation.containerId || ''}_${annotation.fileId || ''}_${index}`;
    case 'file_path':
      return `path_${annotation.fileId || ''}_${index}`;
  }
};

const sourceIdentity = (annotation: Annotation): string => {
  switch (annotation.type) {
    case 'url_citation':
      return `url:${canonicalHttpUrlKey(annotation.url) ?? annotation.url}`;
    case 'file_citation':
      return `file:${annotation.fileId || annotation.filename || ''}`;
    case 'container_file_citation':
      return `container:${annotation.containerId || ''}:${annotation.fileId || ''}`;
    case 'file_path':
      return `path:${annotation.fileId || ''}`;
  }
};

const citationTitleScore = (annotation: Annotation): number => {
  if (annotation.type !== 'url_citation' || !annotation.title?.trim()) return 0;
  const title = annotation.title.trim();
  const hostname = parseHttpUrl(annotation.url)?.hostname.replace(/^www\./, '') ?? '';
  return title.replace(/^www\./, '').toLowerCase() === hostname.toLowerCase()
    ? 1
    : 10 + Math.min(title.length, 100);
};

const citationMeta = (annotation: Annotation): string => {
  switch (annotation.type) {
    case 'url_citation':
      return parseHttpUrl(annotation.url)?.hostname.replace(/^www\./, '') || 'Link unavailable';
    case 'file_citation':
      return 'File';
    case 'container_file_citation':
      return 'Attached file';
    case 'file_path':
      return 'Generated file';
  }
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
      button.textContent = `[${index}]`;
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
): RenderedAnswerContent => {
  if (typeof enhanced === 'string') return { html: enhanced, citations: [] };
  const footer = enhanced.lastElementChild;
  const label = footer?.querySelector(':scope > small:first-child')?.textContent?.trim().toLowerCase();
  const citations: Annotation[] = [];

  if (footer instanceof HTMLParagraphElement && label === 'sources:') {
    appendSafeLinkCitations(footer, citations);
    const separator = footer.previousElementSibling;
    footer.remove();
    if (separator?.tagName === 'HR') separator.remove();
  }

  const topLevelElements = [...enhanced.children];
  const authoredSources = [...topLevelElements].reverse().find(isAuthoredSourcesLabel);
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

const downloadText = (text: string, filename: string): void => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Deferred like the export helpers: Safari may resolve the URL only after
  // the user confirms the save, so revoking on the next tick can yield an
  // empty file.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

const sourceKind = (annotation: Annotation): SourceKind => {
  switch (annotation.type) {
    case 'url_citation': return 'url';
    case 'file_citation': return 'file';
    case 'container_file_citation': return 'container_file';
    case 'file_path': return 'generated_file';
  }
};

const SourcesList = ({
  annotations,
  eventId,
  expanded,
  highlightedIndex,
  listId,
  onToggle,
}: {
  annotations: Annotation[];
  eventId?: string;
  expanded: boolean;
  highlightedIndex: number | null;
  listId: string;
  onToggle: () => void;
}) => {
  const hiddenCount = annotations.length - COLLAPSED_SOURCE_COUNT;

  return (
    <section
      aria-label="Sources"
      className="message-file-sources"
    >
      <div className="wf-sources-header">
        <h3 className="wf-sources-title">Sources</h3>
        <span className="wf-sources-count">{annotations.length}</span>
      </div>
      <ol id={listId} className="wf-sources-list">
        {annotations.map((annotation, index) => {
          // Only validated http(s) URLs become links; everything else is text.
          const safeUrl = annotation.type === 'url_citation' ? parseHttpUrl(annotation.url) : null;
          const label = citationLabel(annotation);
          const meta = citationMeta(annotation);
          const showMeta = meta.replace(/^www\./, '').toLowerCase()
            !== label.trim().replace(/^www\./, '').toLowerCase();
          const highlighted = highlightedIndex === index + 1;
          const collapsed = !expanded && index >= COLLAPSED_SOURCE_COUNT;
          return (
            <li
              key={citationReactKey(annotation, index)}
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
                    onClick={() => reportSourceOpened(sourceKind(annotation), index + 1, eventId)}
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
      {hiddenCount > 0 && (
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
    </section>
  );
};

// The input has already passed the streaming fence and partial-token checks.
// Only split simple single-line paragraphs and ATX headings. Keep everything
// from the first list, table, fence, link, raw tag or citation together so
// later text can still affect numbering, reference links and block structure.
function partitionPrefix(closed: string) {
  const blocks: string[] = [];
  let start = 0;
  const boundaries = /\n[ \t]*\n+/g;
  // Bound the number of wrappers even for a response made of tiny lines.
  while (start < closed.length && blocks.length < 128) {
    const boundary = boundaries.exec(closed);
    const block = closed.slice(start, boundary?.index ?? closed.length).replace(/\n$/, '');
    if (!/^(?:\p{L}|#{1,6}[ \t])/u.test(block) || /[\n\r<[(@]|(?:https?|ftp):|www\.|\bsources\b/i.test(block)) break;
    blocks.push(block);
    start = boundary ? boundaries.lastIndex : closed.length;
  }
  return { blocks, rest: closed.slice(start) };
}

const StreamingBlock = memo(function StreamingBlock({ source }: { source: string }) {
  const enhanced = enhanceRichContent(sanitizeAndParseToFragment(source), false);
  const prepared = prepareAnswerContent(enhanced.content);
  const html = enhanced.mutated ? sanitizeEnhancedHtml(prepared.html) : prepared.html;
  return <div className="wf-stream-block" dangerouslySetInnerHTML={{ __html: html }} />;
});

function StreamTail({ text }: { text: string }) {
  return (
    <span className="wf-streaming-plain">
      {text}
      <span className="streaming-cursor" aria-hidden="true" />
    </span>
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
  const extra = closed.slice(visible.length);
  return (
    <>
      <StreamingBlock source={visible} />
      <StreamTail text={extra ? extra + '\n' + trailing : trailing} />
    </>
  );
}

function StreamingMarkdown({ content }: { content: string }) {
  const { closed, trailing } = splitStreamingMarkdown(content);
  const { blocks, rest } = useMemo(() => partitionPrefix(closed), [closed]);
  return (
    <>
      {blocks.map((source, index) => <StreamingBlock key={index} source={source} />)}
      {rest ? <RevisableBlocks closed={rest} trailing={trailing} /> : <StreamTail text={trailing} />}
    </>
  );
}

/**
 * Message Component — WindowsForum "Ask the AI" bubble layout.
 * User messages are right-aligned brand-blue bubbles; assistant messages are
 * left-aligned cards with the bot avatar, name + AI badge, and hover actions.
 *
 * Completed blocks can render during a stream. The unfinished tail remains
 * escaped plain text until a block boundary or the final answer.
 */
export const Message = memo<MessageComponentProps>(({ msg,
  userAvatar,
  userName,
  onEdit,
  onRegenerate,
  onRetry,
  isLastMessage,
  isLastUserMessage,
  canBranch = false,
  showSupportDetails = true,
  onSupportOutcome,
  isStreaming,
  isBusy: readOnly = false,
  isSpeaking = false,
  onSpeak,
  onStopSpeaking,
  feedback,
  feedbackPending = false,
  onFeedback,
  onCopyPermalink,
}) => {
  const isUser = msg.role === 'user';
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const [editError, setEditError] = useState('');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [actionAnnouncement, setActionAnnouncement] = useState('');
  const [selectedImage, setSelectedImage] = useState<{ src: string; alt: string } | null>(null);
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false);
  const [feedbackReason, setFeedbackReason] = useState('');
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [highlightedSourceIndex, setHighlightedSourceIndex] = useState<number | null>(null);
  const [actionsMenuAnchor, setActionsMenuAnchor] = useState<HTMLElement | null>(null);
  // React's use(context) subscribes only while the edit menu or support
  // controls need it. Copy-only triggers stay usable during an answer.
  const needsBusyState = (isUser && (!onCopyPermalink || actionsMenuAnchor !== null))
    || (showSupportDetails && !!msg.details);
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

  const hasStructuredAnnotations = Boolean(msg.annotations?.length);
  const renderedAnswer = useMemo(
    () => {
      if (isStreaming) return { html: '', citations: [] };
      const cacheKey = `${isUser ? 'u' : 'a'}:${hasStructuredAnnotations ? '1' : '0'}:${msg.rawContent}`;
      const cached = getCachedRenderedAnswer(cacheKey);
      if (cached) return cached;
      // Citation extraction is an assistant-output feature (see
      // sanitizeAndParse): user text keeps plain links, no [n] markers, and no
      // Sources footer to fold.
      const sanitized = sanitizeAndParseToFragment(msg.rawContent, { extractCitations: !isUser });
      const enhanced = enhanceRichContent(sanitized, !isUser);
      const prepared = prepareAnswerContent(enhanced.content, hasStructuredAnnotations);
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

  // Inline citations and SSE annotations can describe the same source. Merge
  // them by canonical URL/file identity before rendering a single panel.
  const visibleAnnotations = useMemo(() => {
    if (isStreaming) return [];
    const merged: Annotation[] = [];
    const positions = new Map<string, number>();

    for (const annotation of [...renderedAnswer.citations, ...(msg.annotations ?? [])]) {
      const key = sourceIdentity(annotation);
      const existingIndex = positions.get(key);
      if (existingIndex === undefined) {
        positions.set(key, merged.length);
        merged.push(annotation);
        continue;
      }

      const existing = merged[existingIndex];
      if (
        existing.type === 'url_citation'
        && annotation.type === 'url_citation'
        && citationTitleScore(annotation) > citationTitleScore(existing)
      ) {
        // Inline order determines marker numbering. Keep its position and URL,
        // but let the richer structured annotation improve the visible title.
        merged[existingIndex] = { ...existing, title: annotation.title };
      }
    }

    return merged;
  }, [isStreaming, msg.annotations, renderedAnswer.citations]);

  const copyResetRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current);
    if (sourceHighlightResetRef.current !== null) window.clearTimeout(sourceHighlightResetRef.current);
  }, []);

  const focusSourceRow = useCallback((index: number): boolean => {
    const row = articleRef.current?.querySelector<HTMLElement>(`[data-source-row-index="${index}"]`);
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
  }, []);

  const focusSource = useCallback((index: number) => {
    if (index < 1 || index > visibleAnnotations.length) return;
    if (focusSourceRow(index)) return;

    pendingSourceFocusRef.current = index;
    if (index > COLLAPSED_SOURCE_COUNT) setSourcesExpanded(true);
  }, [focusSourceRow, visibleAnnotations.length]);

  useEffect(() => {
    const pendingIndex = pendingSourceFocusRef.current;
    if (pendingIndex !== null && focusSourceRow(pendingIndex)) {
      pendingSourceFocusRef.current = null;
    }
  }, [focusSourceRow, sourcesExpanded, visibleAnnotations.length]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(msg.rawContent);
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
        void navigator.clipboard.writeText(code.textContent ?? '').then(() => {
          button.textContent = 'Copied';
          setActionAnnouncement('Code copied.');
          window.setTimeout(() => { if (button.isConnected) button.textContent = 'Copy'; }, 1800);
        }).catch(() => setActionAnnouncement('Code could not be copied.'));
      } else if (action === 'download') {
        downloadText(code.textContent ?? '', codeFilename(code));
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
      if (onEdit(msg.id, trimmed) === false) {
        setEditError('This edit cannot be sent yet. Reconnect or finish the current chat action, then try again.');
        return;
      }
      closeEditorAndRestoreFocus();
    } else {
      setEditText(msg.rawContent);
      setEditError('');
      setIsEditing(true);
    }
  }, [closeEditorAndRestoreFocus, isEditing, editText, msg.id, msg.rawContent, onEdit]);

  const handleCopyPermalink = useCallback(async () => {
    if (!onCopyPermalink) return;
    setActionsMenuAnchor(null);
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
      onClick={handleRichContentClick}
      onKeyDown={handleRichContentKeyDown}
    >
      <StreamingMarkdown key={msg.id} content={msg.rawContent} />
    </div>
  ) : (
    <div
      className="message-content"
      onClick={handleRichContentClick}
      onKeyDown={handleRichContentKeyDown}
      dangerouslySetInnerHTML={{ __html: renderedContent }}
    />
  );

  const actions = !isStreaming && !isEditing && (
    <div className="message-actions">
      <Tooltip title={copyStatus === 'copied' ? 'Copied!' : copyStatus === 'failed' ? 'Copy failed' : 'Copy'}>
        <button type="button" className="wf-icon-btn" onClick={() => { void handleCopy(); }} aria-label="Copy message content">
          {copyStatus === 'copied' ? <CheckIcon size={18} /> : <MsgIcon path={COPY_PATH} testId="ContentCopyIcon" />}
        </button>
      </Tooltip>

      {isUser && msg.status === 'failed' && !isBusy && (
        <IdleAction>
          <Tooltip title="Retry">
            <button type="button" className="wf-icon-btn" onClick={() => onRetry(msg.id)} aria-label="Retry message">
              <MsgIcon path={REFRESH_PATH} testId="RefreshIcon" />
            </button>
          </Tooltip>
        </IdleAction>
      )}

      {!isUser && (isLastMessage || canBranch) && !isBusy && (
        <IdleAction>
          <Tooltip title="Regenerate">
            <button type="button" className="wf-icon-btn" onClick={() => onRegenerate(msg.id)} aria-label="Regenerate response">
              <MsgIcon path={REFRESH_PATH} testId="RefreshIcon" />
            </button>
          </Tooltip>
        </IdleAction>
      )}

      {(onCopyPermalink
        || (isUser && (isLastUserMessage || canBranch) && !isBusy)
        || (!isUser && Boolean(onSpeak))
        || (!isUser && Boolean(msg.responseId && msg.turnId && onFeedback))) && (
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
              <MsgIcon path={MORE_HORIZ_PATH} testId="MoreHorizIcon" />
            </button>
          </Tooltip>
          {actionsMenuAnchor && (
            <div id={actionsMenuId} role="menu" aria-label="Message actions" className="wf-msg-menu">
              {onCopyPermalink && (
                <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={() => { void handleCopyPermalink(); }}>
                  <MsgIcon path={LINK_PATH} testId="LinkOutlinedIcon" />
                  <span>Copy link to this message</span>
                </button>
              )}
              {isUser && (isLastUserMessage || canBranch) && !isBusy && (
                <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={() => { setActionsMenuAnchor(null); handleEdit(); }}>
                  <MsgIcon path={EDIT_PATH} testId="EditIcon" />
                  <span>Edit message</span>
                </button>
              )}
              {!isUser && onSpeak && (
                <button
                  type="button"
                  role="menuitem"
                  className="wf-msg-menu-item"
                  onClick={() => {
                    setActionsMenuAnchor(null);
                    if (isSpeaking) onStopSpeaking?.();
                    else void onSpeak(msg.id, msg.rawContent);
                  }}
                >
                  {isSpeaking
                    ? <MsgIcon path={STOP_CIRCLE_PATH} testId="StopCircleOutlinedIcon" />
                    : <MsgIcon path={VOLUME_UP_PATH} testId="VolumeUpOutlinedIcon" />}
                  <span>{isSpeaking ? 'Stop reading aloud' : 'Read aloud'}</span>
                </button>
              )}
              {!isUser && msg.responseId && msg.turnId && onFeedback && (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={feedback === 'up'}
                  disabled={feedbackPending}
                  className="wf-msg-menu-item"
                  onClick={() => {
                    setActionsMenuAnchor(null);
                    void onFeedback(msg.id, 'up');
                  }}
                >
                  <MsgIcon path={THUMB_UP_PATH} testId="ThumbUpOutlinedIcon" />
                  <span>Helpful</span>
                </button>
              )}
              {!isUser && msg.responseId && msg.turnId && onFeedback && (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={feedback === 'down'}
                  disabled={feedbackPending}
                  className="wf-msg-menu-item"
                  onClick={() => {
                    setActionsMenuAnchor(null);
                    setOverlaysMounted(true);
                    setFeedbackDialogOpen(true);
                  }}
                >
                  <MsgIcon path={THUMB_DOWN_PATH} testId="ThumbDownOutlinedIcon" />
                  <span>Not helpful</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const editor = (
    <div className="wf-msg-editor">
      <label className="wf-sr-only" htmlFor={editFieldId}>Edit message</label>
      <textarea
        id={editFieldId}
        ref={editInputRef}
        className={editError ? 'wf-msg-editor-input is-error' : 'wf-msg-editor-input'}
        value={editText}
        onChange={(e) => setEditText(e.target.value)}
        autoFocus
        rows={3}
        aria-invalid={Boolean(editError) || undefined}
        aria-describedby={editHelpId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') closeEditorAndRestoreFocus();
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) handleEdit();
        }}
      />
      <div id={editHelpId} className={editError ? 'wf-msg-editor-help is-error' : 'wf-msg-editor-help'}>
        {editError || `${editEncoder.encode(editText).byteLength} / ${MAX_EDIT_BYTES} bytes`}
      </div>
      <div className="wf-msg-editor-actions">
        <button type="button" className="wf-btn wf-btn-contained wf-btn-sm" onClick={handleEdit}>
          <CheckIcon size={16} />
          Save
        </button>
        <button type="button" className="wf-btn wf-btn-sm" onClick={closeEditorAndRestoreFocus}>
          <MsgIcon path={CLOSE_PATH} testId="CloseIcon" />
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
          <UserCard msg={msg} userName={userName} userAvatar={userAvatar} editor={isEditing && editor} actions={actions}>
            {contentBlock}
          </UserCard>
        ) : (
          <AssistantCard timestamp={msg.timestamp} editor={isEditing && editor} actions={actions}>
            {contentBlock}
            {!!visibleAnnotations.length && !isStreaming && (
              <SourcesList
                annotations={visibleAnnotations}
                eventId={msg.turnId}
                expanded={sourcesExpanded}
                highlightedIndex={highlightedSourceIndex}
                listId={sourcesListId}
                onToggle={() => {
                  setSourcesExpanded(current => !current);
                  setHighlightedSourceIndex(null);
                }}
              />
            )}
            {showSupportDetails && msg.details && !isStreaming && <Suspense fallback={<span role="status" className="wf-msg-time">Loading evidence…</span>}><SupportResponseDetails details={msg.details} onOutcome={onSupportOutcome} disabled={isBusy} /></Suspense>}
          </AssistantCard>
        )}
      </div>
      <div className="wf-sr-only" role="status" aria-live="polite">{actionAnnouncement}</div>
    </article>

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
