import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { latestAnswer } from '../services/localMessages';
import { useCompactLayout } from './StartupPrimitives';
import { BrandMark, Icon } from './icons';
import type { Conversation, ConversationSidebarProps } from '../types';
import { focusFirstMenuItem, moveMenuFocus } from '../utils/menuFocus';



type DateGroup = 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older';
type LibraryView = 'all' | 'pinned' | 'archived';

type LibraryConversation = Conversation & {
  pinnedAt?: number;
  archivedAt?: number;
};

interface ConversationSearchResult {
  conversation: LibraryConversation;
  excerpt?: string;
  matchCount: number;
}

const togetherByFamily = (results: ConversationSearchResult[]): ConversationSearchResult[] => {
  if (!results.some(result => result.conversation.lineage)) return results;
  const families = new Map<string, ConversationSearchResult[]>();
  for (const result of results) {
    const family = result.conversation.lineage?.family_id ?? result.conversation.id;
    const members = families.get(family) ?? [];
    members.push(result);
    families.set(family, members);
  }
  return [...families.values()].flatMap(members => members.sort((left, right) =>
    Number(Boolean(left.conversation.lineage)) - Number(Boolean(right.conversation.lineage))
      || right.conversation.updatedAt - left.conversation.updatedAt));
};

const normalizeSearchText = (value: string): string => value.replace(/\s+/g, ' ').trim();

/**
 * Pre-normalized search corpus for one conversation, built only when the
 * conversation list changes. The title and every message are whitespace
 * normalized once, then joined into `lower` with '\n' — a character a
 * normalized query can never contain, so no match can span a segment boundary
 * and one scan counts the whole conversation. `compactSegments` keeps each
 * segment's original casing for excerpt slicing, addressed via `segmentStarts`.
 */
interface ConversationSearchIndex {
  lower: string;
  segmentStarts: number[];
  compactSegments: string[];
}

// Drafts and library state can change without replacing the message array.
// Index on the first search, and let discarded transcripts be collected.
const indexes = new WeakMap<Conversation['messages'], { title: string; index: ConversationSearchIndex }>();

const searchIndexFor = (conversation: LibraryConversation): ConversationSearchIndex => {
  const cached = indexes.get(conversation.messages);
  if (cached?.title === conversation.title) return cached.index;
  let lower = '';
  const segmentStarts: number[] = [];
  const compactSegments: string[] = [];

  for (const source of [conversation.title, ...conversation.messages.map(message =>
    message.id.endsWith('_welcome') ? '' : message.rawContent)]) {
    const compact = normalizeSearchText(source);
    if (segmentStarts.length) lower += '\n';
    segmentStarts.push(lower.length);
    compactSegments.push(compact);
    lower += compact.toLocaleLowerCase();
  }

  const index = { lower, segmentStarts, compactSegments };
  indexes.set(conversation.messages, { title: conversation.title, index });
  return index;
};

const segmentAt = (index: ConversationSearchIndex, offset: number): number => {
  let segment = 0;
  while (segment + 1 < index.segmentStarts.length && index.segmentStarts[segment + 1] <= offset) segment += 1;
  return segment;
};

const countMatches = (index: ConversationSearchIndex, normalizedQuery: string): number => {
  const haystack = index.lower;
  let count = 0;
  let offset = 0;

  while (offset < haystack.length) {
    const matchAt = haystack.indexOf(normalizedQuery, offset);
    if (matchAt < 0) break;
    count += 1;
    offset = matchAt + normalizedQuery.length;
  }

  return count;
};

// Only collect destinations when opening a result, never on each keystroke.
// A message with multiple occurrences is one navigation stop.
function matchingMessages(conversation: LibraryConversation, query: string): string[] {
  const { lower, segmentStarts } = searchIndexFor(conversation);
  const ids: string[] = [];
  for (let segment = 1; segment < segmentStarts.length; segment += 1) {
    const at = lower.indexOf(query, segmentStarts[segment]);
    if (at < 0) break;
    while (segmentStarts[segment + 1] <= at) segment += 1;
    ids.push(conversation.messages[segment - 1].id);
  }
  return ids;
}

const excerptAroundMatch = (compact: string, normalizedQuery: string): string | undefined => {
  const matchAt = compact.toLocaleLowerCase().indexOf(normalizedQuery);
  if (matchAt < 0) return undefined;

  const contextBefore = 42;
  const contextAfter = 72;
  let start = Math.max(0, matchAt - contextBefore);
  let end = Math.min(compact.length, matchAt + normalizedQuery.length + contextAfter);

  if (start > 0) {
    const nextSpace = compact.indexOf(' ', start);
    if (nextSpace >= 0 && nextSpace < matchAt) start = nextSpace + 1;
  }
  if (end < compact.length) {
    const previousSpace = compact.lastIndexOf(' ', end);
    if (previousSpace > matchAt + normalizedQuery.length) end = previousSpace;
  }

  return `${start > 0 ? '…' : ''}${compact.slice(start, end)}${end < compact.length ? '…' : ''}`;
};

const highlightMatches = (value: string, normalizedQuery: string) => {
  if (!normalizedQuery) return value;

  const normalizedValue = value.toLocaleLowerCase();
  const parts: Array<string | React.ReactElement> = [];
  let offset = 0;
  let key = 0;

  while (offset < value.length) {
    const matchAt = normalizedValue.indexOf(normalizedQuery, offset);
    if (matchAt < 0) break;
    if (matchAt > offset) parts.push(value.slice(offset, matchAt));
    parts.push(
      <mark key={key} className="wf-history-match">
        {value.slice(matchAt, matchAt + normalizedQuery.length)}
      </mark>,
    );
    key += 1;
    offset = matchAt + normalizedQuery.length;
  }

  if (!parts.length) return value;
  if (offset < value.length) parts.push(value.slice(offset));
  return parts;
};

const groupForDate = (timestamp: number): DateGroup => {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const age = startToday - timestamp;
  if (timestamp >= startToday) return 'Today';
  if (age <= 24 * 60 * 60 * 1000) return 'Yesterday';
  if (age < 7 * 24 * 60 * 60 * 1000) return 'Previous 7 days';
  return 'Older';
};

const GROUP_ORDER: DateGroup[] = ['Today', 'Yesterday', 'Previous 7 days', 'Older'];

// A draft edit clones one record and the array. The rail only shows whether
// that draft exists. Compare every other prop (especially event handlers)
// and every displayed field so typing doesn't rebuild two lists of MUI rows.
function sameSidebar(previous: ConversationSidebarProps, next: ConversationSidebarProps): boolean {
  const keys = Object.keys(previous) as (keyof ConversationSidebarProps)[];
  if (keys.length !== Object.keys(next).length
    || keys.some(key => key !== 'conversations' && previous[key] !== next[key])) return false;
  const before = previous.conversations;
  const after = next.conversations;
  return before === after || (before.length === after.length && before.every((a, i) => {
    const b = after[i];
    return a === b || (a.id === b.id && a.title === b.title && a.updatedAt === b.updatedAt
      && a.messages === b.messages && a.lineage === b.lineage
      && a.localOutcome?.messageId === b.localOutcome?.messageId
      && a.localOutcome?.result === b.localOutcome?.result
      && a.pinnedAt === b.pinnedAt && a.archivedAt === b.archivedAt
      && Boolean(a.draft?.trim()) === Boolean(b.draft?.trim()));
  }));
}

/**
 * Conversation navigation uses a compact permanent support rail on desktop and
 * the same searchable history as a modal drawer on smaller screens.
 */
export const ConversationSidebar = memo<ConversationSidebarProps>(({
  open,
  historyLoading = false,
  onOpen,
  onClose,
  onSearchUsed,
  onSearchResultOpened,
  onOpenMatches,
  onSearchChanged,
  conversations,
  currentConversationId,
  accountName,
  onOpenPreferences,
  onSelectConversation,
  onDeleteConversation,
  onNewConversation,
  onRenameConversation,
  onPinConversation,
  onArchiveConversation,
  onBulkArchive,
  onBulkRestore,
  onBulkDelete,
  onBulkExport,
  desktopCollapsed = false,
  onToggleDesktopCollapsed,
}) => {
  const mobileLayout = useCompactLayout();
  // Keep the swipe target mounted. Populate the hidden drawer only when a
  // gesture or keyboard/button open begins, then preserve its scroll state.
  const [drawerVisited, setDrawerVisited] = useState(false);
  const swipeStartXRef = useRef<number | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const drawerPaperRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [libraryView, setLibraryView] = useState<LibraryView>('all');
  const [selectionMode, setSelectionMode] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // On /pages/ai the forum header already carries the logo.
  const [underForumHeader] = useState(() => document.querySelector('.p-header') !== null);
  const [selectedConversationIds, setSelectedConversationIds] = useState<Set<string>>(() => new Set());
  const [activeResultIndex, setActiveResultIndex] = useState(-1);
  const [menuState, setMenuState] = useState<{
    anchor: HTMLElement;
    conversation: LibraryConversation;
  } | null>(null);
  const desktopSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);
  const desktopResultRefs = useRef(new Map<string, HTMLButtonElement>());
  const mobileResultRefs = useRef(new Map<string, HTMLButtonElement>());
  const desktopSelectRef = useRef<HTMLButtonElement | null>(null);
  const mobileSelectRef = useRef<HTMLButtonElement | null>(null);
  const mobileDrawerOpenRef = useRef(open);
  const previousMobileOpenRef = useRef(false);
  const mobileReturnFocusRef = useRef<HTMLElement | null>(null);
  const shortcutFocusPendingRef = useRef(false);
  const searchSessionReportedRef = useRef(false);
  const pendingMenuFocusRef = useRef<{
    mobile: boolean;
    trigger: HTMLElement;
    conversationId: string;
    fallbackIds: string[];
  } | null>(null);
  const pendingMenuDialogActionRef = useRef<{
    mobile: boolean;
    run: () => void;
  } | null>(null);
  const [searchAnnouncement, setSearchAnnouncement] = useState('');
  const conversationMenuId = useId();
  const handleMobileOpen = useCallback(() => onOpen?.(), [onOpen]);

  // Save the opener before the drawer moves focus, and handle open/close lifecycle.
  useLayoutEffect(() => {
    const wasOpen = previousMobileOpenRef.current;
    if (open && !wasOpen) {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement && !activeElement.closest('.wf-history-mobile-drawer')) {
        mobileReturnFocusRef.current = activeElement;
      }
    }
    mobileDrawerOpenRef.current = open;
    previousMobileOpenRef.current = open;
    if (open && !wasOpen) {
      setDrawerVisited(true);
    } else if (!open && wasOpen) {
      const returnFocus = mobileReturnFocusRef.current;
      mobileReturnFocusRef.current = null;
      if (returnFocus?.isConnected) returnFocus.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!mobileLayout || !open) return;
    if (shortcutFocusPendingRef.current) {
      shortcutFocusPendingRef.current = false;
      requestAnimationFrame(() => mobileSearchRef.current?.focus());
    } else {
      drawerPaperRef.current?.focus();
    }
  }, [mobileLayout, open]);

  useEffect(() => {
    if (!mobileLayout || !open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // The row menu, or a dialog opened from it, sits above the drawer.
      if (menuState || document.querySelector('.wf-dialog-surface[data-open="true"]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'Tab') {
        const drawer = drawerPaperRef.current;
        const controls = drawer?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href]');
        if (!drawer || !controls?.length) return;
        const active = document.activeElement;
        const outside = !drawer.contains(active);
        const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
        if (!outside && active !== edge && !(event.shiftKey && active === drawer)) return;
        event.preventDefault();
        controls[event.shiftKey ? controls.length - 1 : 0].focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuState, mobileLayout, onClose, open]);

  useEffect(() => {
    if (menuState) {
      focusFirstMenuItem(menuContainerRef.current);
      const onPointerDown = (event: MouseEvent) => {
        if (
          menuContainerRef.current
          && !menuContainerRef.current.contains(event.target as Node)
          && !menuState.anchor.contains(event.target as Node)
        ) {
          setMenuState(null);
        }
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          pendingMenuFocusRef.current = {
            mobile: Boolean(menuState.anchor.closest('.wf-history-mobile-drawer')),
            trigger: menuState.anchor,
            conversationId: menuState.conversation.id,
            fallbackIds: [],
          };
          setMenuState(null);
        }
      };
      document.addEventListener('mousedown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('mousedown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      };
    }
    // Menu closed: run pending dialog or focus restoration after unmount.
    const pendingDialogAction = pendingMenuDialogActionRef.current;
    pendingMenuDialogActionRef.current = null;
    if (pendingDialogAction) {
      (pendingDialogAction.mobile ? mobileSearchRef : desktopSearchRef).current?.focus();
      pendingDialogAction.run();
      return undefined;
    }
    const pendingFocus = pendingMenuFocusRef.current;
    pendingMenuFocusRef.current = null;
    if (!pendingFocus) return undefined;
    if (pendingFocus.mobile && !mobileDrawerOpenRef.current) return undefined;
    const refs = pendingFocus.mobile ? mobileResultRefs : desktopResultRefs;
    const result = [pendingFocus.conversationId, ...pendingFocus.fallbackIds]
      .map(id => refs.current.get(id))
      .find(Boolean);
    const trigger = pendingFocus.trigger.isConnected ? pendingFocus.trigger : null;
    (trigger ?? result ?? (pendingFocus.mobile ? mobileSearchRef : desktopSearchRef).current)?.focus();
    return undefined;
  }, [menuState]);

  // A breakpoint change can unmount the menu anchor or an open drawer.
  useLayoutEffect(() => {
    if (!mobileLayout && open) onClose();
    if (menuState && !menuState.anchor.isConnected) {
      queueMicrotask(() => {
        setMenuState(current => (current && !current.anchor.isConnected ? null : current));
      });
    }
  }, [mobileLayout, menuState, onClose, open]);

  const normalizedQuery = normalizeSearchText(query).toLocaleLowerCase();

  const matchingResults = useMemo<ConversationSearchResult[]>(() => conversations.flatMap(conversationValue => {
    const conversation = conversationValue as LibraryConversation;
    if (!normalizedQuery) return [{ conversation, matchCount: 0 }];

    const index = searchIndexFor(conversation);
    const matchCount = countMatches(index, normalizedQuery);
    if (!matchCount) return [];

    // The excerpt comes from the first matching message, falling back to the
    // title when every match lives in the title itself.
    const firstMessageMatchAt = index.lower.indexOf(normalizedQuery, index.segmentStarts[1] ?? index.lower.length);
    const excerptSegment = firstMessageMatchAt < 0
      ? index.compactSegments[0]
      : index.compactSegments[segmentAt(index, firstMessageMatchAt)];

    return [{
      conversation,
      excerpt: excerptAroundMatch(excerptSegment, normalizedQuery),
      matchCount,
    }];
  }), [conversations, normalizedQuery]);

  const visibleResults = useMemo(() => matchingResults.filter(({ conversation }) => {
    const isArchived = Boolean(conversation.archivedAt);
    if (libraryView === 'archived') return isArchived;
    if (libraryView === 'pinned') return Boolean(conversation.pinnedAt) && !isArchived;
    // The normal history stays uncluttered, but search deliberately reaches
    // the archive so an old conversation never feels lost.
    return normalizedQuery ? true : !isArchived;
  }), [libraryView, matchingResults, normalizedQuery]);

  const groups = useMemo(() => {
    if (libraryView === 'pinned') {
      return visibleResults.length ? [{ label: 'Pinned', results: togetherByFamily(visibleResults) }] : [];
    }
    if (libraryView === 'archived') {
      return visibleResults.length ? [{ label: 'Archived', results: togetherByFamily(visibleResults) }] : [];
    }

    const activePinned = visibleResults.filter(({ conversation }) => conversation.pinnedAt && !conversation.archivedAt);
    const activeRecent = visibleResults.filter(({ conversation }) => !conversation.pinnedAt && !conversation.archivedAt);
    const archived = visibleResults.filter(({ conversation }) => conversation.archivedAt);
    const familyUpdated = new Map<string, number>();
    for (const { conversation } of activeRecent) {
      const family = conversation.lineage?.family_id ?? conversation.id;
      familyUpdated.set(family, Math.max(familyUpdated.get(family) ?? 0, conversation.updatedAt));
    }
    const sections: Array<{ label: string; results: ConversationSearchResult[] }> = [];
    if (activePinned.length) sections.push({ label: 'Pinned', results: togetherByFamily(activePinned) });
    sections.push(...GROUP_ORDER.map(label => ({
      label,
      results: togetherByFamily(activeRecent.filter(({ conversation }) => groupForDate(familyUpdated.get(conversation.lineage?.family_id ?? conversation.id) ?? conversation.updatedAt) === label)),
    })).filter(group => group.results.length > 0));
    if (archived.length) sections.push({ label: 'Archived', results: togetherByFamily(archived) });
    return sections;
  }, [libraryView, visibleResults]);

  const orderedResults = useMemo(() => groups.flatMap(group => group.results), [groups]);
  const resultIndexById = useMemo(() => new Map(
    orderedResults.map((result, index) => [result.conversation.id, index]),
  ), [orderedResults]);
  const canSelect = Boolean(onBulkArchive || onBulkRestore || onBulkDelete || onBulkExport);
  const selectedConversations = useMemo(() => conversations
    .filter(conversation => selectedConversationIds.has(conversation.id))
    .map(conversation => conversation as LibraryConversation), [conversations, selectedConversationIds]);
  const selectedIds = useMemo(() => selectedConversations.map(conversation => conversation.id), [selectedConversations]);
  const selectedActiveIds = useMemo(() => selectedConversations
    .filter(conversation => !conversation.archivedAt)
    .map(conversation => conversation.id), [selectedConversations]);
  const selectedArchivedIds = useMemo(() => selectedConversations
    .filter(conversation => conversation.archivedAt)
    .map(conversation => conversation.id), [selectedConversations]);

  const clearSelection = useCallback(() => setSelectedConversationIds(new Set()), []);
  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    clearSelection();
  }, [clearSelection]);

  const toggleConversationSelection = useCallback((conversationId: string) => {
    setSelectedConversationIds(current => {
      const next = new Set(current);
      if (next.has(conversationId)) next.delete(conversationId);
      else next.add(conversationId);
      return next;
    });
  }, []);

  const changeLibraryView = useCallback((nextView: LibraryView | null) => {
    if (!nextView) return;
    setLibraryView(nextView);
    setActiveResultIndex(-1);
    clearSelection();
  }, [clearSelection]);

  const runBulkAction = useCallback((
    callback: ((conversationIds: readonly string[]) => void) | undefined,
    conversationIds: readonly string[],
    restoreSelectFocus = false,
  ) => {
    if (!callback || conversationIds.length === 0) return;
    const mobile = Boolean(document.activeElement?.closest('.wf-history-mobile-drawer'));
    // Export/delete open a dialog. Move focus to the persistent Select button
    // before the callback so the dialog records a connected restore target
    // instead of the bulk-toolbar button that is about to unmount.
    if (!restoreSelectFocus) {
      (mobile ? mobileSelectRef : desktopSelectRef).current?.focus();
    }
    callback(conversationIds);
    exitSelectionMode();
    // The focused bulk toolbar unmounts when selection mode exits. Restore
    // focus for in-place organization actions. Export/delete open dialogs,
    // whose own focus trap must remain in control.
    if (restoreSelectFocus) {
      window.setTimeout(() => {
        if (mobile && !mobileDrawerOpenRef.current) return;
        (mobile ? mobileSelectRef : desktopSelectRef).current?.focus();
      }, 0);
    }
  }, [exitSelectionMode]);

  useEffect(() => {
    if (!normalizedQuery || historyLoading) {
      searchSessionReportedRef.current = false;
      return;
    }

    const announcementTimer = window.setTimeout(() => {
      setSearchAnnouncement(orderedResults.length === 0
        ? 'No chats found.'
        : `${orderedResults.length} ${orderedResults.length === 1 ? 'chat' : 'chats'} found.`);
    }, 250);

    if (searchSessionReportedRef.current) {
      return () => window.clearTimeout(announcementTimer);
    }

    const telemetryTimer = window.setTimeout(() => {
      searchSessionReportedRef.current = true;
      onSearchUsed?.(orderedResults.length);
    }, 600);
    return () => {
      window.clearTimeout(announcementTimer);
      window.clearTimeout(telemetryTimer);
    };
  }, [historyLoading, normalizedQuery, onSearchUsed, orderedResults.length]);

  const focusSearch = useCallback((mobile: boolean) => {
    (mobile ? mobileSearchRef : desktopSearchRef).current?.focus();
  }, []);

  const setSearchInputRef = useCallback((mobile: boolean, element: HTMLInputElement | null) => {
    if (mobile) mobileSearchRef.current = element;
    else desktopSearchRef.current = element;
  }, []);

  const setSelectButtonRef = useCallback((mobile: boolean, element: HTMLButtonElement | null) => {
    if (mobile) mobileSelectRef.current = element;
    else desktopSelectRef.current = element;
  }, []);

  const setResultButtonRef = useCallback((mobile: boolean, conversationId: string, element: HTMLButtonElement | null) => {
    const map = mobile ? mobileResultRefs.current : desktopResultRefs.current;
    if (element) map.set(conversationId, element);
    else map.delete(conversationId);
  }, []);

  useEffect(() => {
    if (!shortcutFocusPendingRef.current) return;
    // The temporary Drawer's focus trap runs as it mounts. Mobile focus is
    // intentionally deferred to the transition's onEntered callback so it
    // cannot be replaced by the drawer paper's initial focus.
    if (mobileLayout || desktopCollapsed) return;
    shortcutFocusPendingRef.current = false;
    focusSearch(false);
  }, [desktopCollapsed, focusSearch, mobileLayout, open]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLocaleLowerCase() !== 'k') return;

      const isOpenBlockingSurface = (element: Element | null): element is HTMLElement => {
        if (!(element instanceof HTMLElement) || element.closest('.wf-history-mobile-drawer')) return false;
        if (element.closest('[aria-hidden="true"], .MuiModal-hidden')) return false;
        const style = window.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
      };
      const eventElement = event.target instanceof Element ? event.target : document.activeElement;
      const targetSurface = eventElement?.closest('[role="dialog"], [role="menu"]') ?? null;
      const activeBlockingSurface = isOpenBlockingSurface(targetSurface)
        ? targetSurface
        : [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"]')]
          .find(isOpenBlockingSurface);
      if (activeBlockingSurface) return;

      if (mobileLayout && !open && !onOpen) return;
      if (!mobileLayout && desktopCollapsed && !onToggleDesktopCollapsed) return;

      event.preventDefault();
      shortcutFocusPendingRef.current = true;
      if (mobileLayout && !open) {
        onOpen?.();
      } else if (!mobileLayout && desktopCollapsed) {
        onToggleDesktopCollapsed?.();
      } else {
        shortcutFocusPendingRef.current = false;
        focusSearch(mobileLayout);
      }
    };

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [desktopCollapsed, focusSearch, mobileLayout, onOpen, onToggleDesktopCollapsed, open]);

  const chooseConversation = (conversationId: string, closeAfter: boolean) => {
    if (selectionMode) {
      toggleConversationSelection(conversationId);
      return;
    }
    if (normalizedQuery) onSearchResultOpened?.();
    const position = resultIndexById.get(conversationId);
    const conversation = position === undefined ? null : orderedResults[position]?.conversation;
    const ids = normalizedQuery && conversation && onOpenMatches ? matchingMessages(conversation, normalizedQuery) : [];
    if (ids.length && onOpenMatches) {
      // Focus moves to the transcript, not back to the drawer opener.
      if (closeAfter) mobileReturnFocusRef.current = null;
      onOpenMatches(conversationId, ids);
    } else {
      onSelectConversation(conversationId);
    }
    if (closeAfter) onClose();
  };

  const focusResult = (index: number, mobile: boolean) => {
    if (!orderedResults.length) return;
    const wrappedIndex = (index + orderedResults.length) % orderedResults.length;
    const result = orderedResults[wrappedIndex];
    setActiveResultIndex(wrappedIndex);
    const refs = mobile ? mobileResultRefs : desktopResultRefs;
    requestAnimationFrame(() => refs.current.get(result.conversation.id)?.focus());
  };

  const clearSearch = (mobile: boolean) => {
    onSearchChanged?.();
    setQuery('');
    setActiveResultIndex(-1);
    requestAnimationFrame(() => focusSearch(mobile));
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent, mobile: boolean) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (normalizedQuery) clearSearch(mobile);
      else if (selectionMode) exitSelectionMode();
      else if (mobile) onClose();
      return;
    }
    // While an input method is composing, these keys choose and confirm a word.
    // 229: the key belongs to an input method. Safari has already ended the composition by then.
    if (!normalizedQuery || !orderedResults.length || event.keyCode === 229) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const nextIndex = activeResultIndex < 0
        ? event.key === 'ArrowDown' ? 0 : orderedResults.length - 1
        : activeResultIndex + (event.key === 'ArrowDown' ? 1 : -1);
      focusResult(nextIndex, mobile);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const result = orderedResults[Math.max(0, Math.min(activeResultIndex, orderedResults.length - 1))];
      if (result) chooseConversation(result.conversation.id, mobile);
    }
  };

  const handleResultKeyDown = (event: React.KeyboardEvent, resultIndex: number, mobile: boolean) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (normalizedQuery) clearSearch(mobile);
      else if (selectionMode) exitSelectionMode();
      else if (mobile) onClose();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusResult(resultIndex + (event.key === 'ArrowDown' ? 1 : -1), mobile);
    }
  };

  const prepareConversationMenuFocus = () => {
    if (!menuState) return;
    const { anchor, conversation } = menuState;
    const mobile = Boolean(anchor.closest('.wf-history-mobile-drawer'));
    const oldResultIds = orderedResults.map(result => result.conversation.id);
    const oldIndex = oldResultIds.indexOf(conversation.id);
    pendingMenuFocusRef.current = {
      mobile,
      trigger: anchor,
      conversationId: conversation.id,
      fallbackIds: [
        ...oldResultIds.slice(Math.max(0, oldIndex + 1)),
        ...oldResultIds.slice(0, Math.max(0, oldIndex)).reverse(),
      ],
    };
  };

  const runConversationMenuAction = (action: (conversation: LibraryConversation) => void) => {
    if (!menuState) return;
    const { conversation } = menuState;
    prepareConversationMenuFocus();
    setMenuState(null);
    action(conversation);
  };

  const runConversationDialogAction = (action: (conversation: LibraryConversation) => void) => {
    if (!menuState) return;
    const { anchor, conversation } = menuState;
    pendingMenuDialogActionRef.current = {
      mobile: Boolean(anchor.closest('.wf-history-mobile-drawer')),
      run: () => action(conversation),
    };
    setMenuState(null);
  };

  const mobile = mobileLayout;
  const collapsed = !mobileLayout && desktopCollapsed;
  const sidebarContent = (!mobileLayout || open || drawerVisited) ? (
    <div className={collapsed ? 'wf-history-rail is-collapsed' : 'wf-history-rail'}>
      <div className={collapsed ? 'wf-sidebar-header is-collapsed' : 'wf-sidebar-header'}>
        {!collapsed && (
          <div className="wf-sidebar-brand">
            {underForumHeader ? <span className="wf-sidebar-title">Chats</span> : (
              <>
                <BrandMark />
                <span className="wf-sidebar-title">WindowsForum</span>
              </>
            )}
          </div>
        )}
        {mobile ? (
          <button type="button" className="wf-icon-btn" onClick={onClose} aria-label="Close chat history">
            <Icon name="close" />
          </button>
        ) : (
          <Tooltip title={collapsed ? 'Expand chat history' : 'Collapse chat history'} placement="right">
            <button type="button" className="wf-icon-btn" onClick={() => {
              // The narrow rail shows neither the search box nor the selection bar, so it must not keep their state.
              if (!collapsed) {
                setQuery('');
                changeLibraryView('all');
                exitSelectionMode();
              }
              onToggleDesktopCollapsed?.();
            }} aria-label={collapsed ? 'Expand chat history' : 'Collapse chat history'}>
              {collapsed ? <Icon name="sidebar" /> : <Icon name="sidebar" />}
            </button>
          </Tooltip>
        )}
      </div>

      <div className={collapsed ? 'wf-sidebar-new-wrap is-collapsed' : 'wf-sidebar-new-wrap'}>
        {collapsed ? (
          <Tooltip title="New chat" placement="right">
            <button
              type="button"
              className="wf-icon-btn wf-sidebar-new-collapsed"
              aria-label="New chat"
              onClick={() => { onNewConversation(); if (mobile) onClose(); }}
            >
              <Icon name="compose" />
            </button>
          </Tooltip>
        ) : (
          <button
            type="button"
            className="wf-sidebar-action"
            onClick={() => { onNewConversation(); if (mobile) onClose(); }}
          >
            <Icon name="compose" />
            New chat
          </button>
        )}
      </div>

      {!collapsed && (
        <div className="wf-sidebar-search-wrap">
          <div className="wf-sidebar-search-box">
            <Icon name="search" />
            <input
              type="search"
              className="wf-sidebar-search-input"
              value={query}
              onChange={(event) => {
                onSearchChanged?.();
                setQuery(event.target.value);
                setActiveResultIndex(-1);
              }}
              onKeyDown={(event) => handleSearchKeyDown(event, mobile)}
              ref={(element) => setSearchInputRef(mobile, element)}
              placeholder="Search chats"
              aria-label="Search chat history"
              aria-keyshortcuts="Control+K Meta+K"
            />
            {query && (
              <button type="button" className="wf-icon-btn" onClick={() => clearSearch(mobile)} aria-label="Clear chat search">
                <Icon name="close" size={16} />
              </button>
            )}
            <Tooltip title="Pinned, archived and bulk actions">
              <button
                type="button"
                className="wf-icon-btn"
                aria-label="Filter and select chats"
                aria-expanded={filtersOpen}
                onClick={() => {
                  if (filtersOpen) {
                    changeLibraryView('all');
                    exitSelectionMode();
                  }
                  setFiltersOpen(!filtersOpen);
                }}
              >
                <Icon name="filter" size={16} />
              </button>
            </Tooltip>
          </div>
          {historyLoading && (
            <div role="status" style={{ marginTop: 6, fontSize: 12, color: 'var(--wf-muted)' }}>
              Loading history… Search and selection cover loaded chats.
            </div>
          )}
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="wf-sr-only"
          >
            {normalizedQuery && !historyLoading ? searchAnnouncement : ''}
          </div>
        </div>
      )}

      {!collapsed && (
        <div className={filtersOpen ? 'wf-sidebar-controls' : 'wf-sidebar-controls is-folded'}>
          <div className="wf-sidebar-controls-row">
            <div role="group" aria-label="Chat history view" className="wf-sidebar-tabs">
              {([
                ['all', 'All'],
                ['pinned', 'Pinned'],
                ['archived', 'Archived'],
              ] as const).map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  className={libraryView === view ? 'wf-sidebar-tab is-active' : 'wf-sidebar-tab'}
                  aria-label={`${label} chats`}
                  aria-pressed={libraryView === view}
                  onClick={() => changeLibraryView(view)}
                >
                  {label}
                </button>
              ))}
            </div>
            {canSelect && (
              <button
                ref={(element) => setSelectButtonRef(mobile, element)}
                type="button"
                className={selectionMode ? 'wf-sidebar-tab is-active' : 'wf-sidebar-tab'}
                onClick={() => selectionMode ? exitSelectionMode() : setSelectionMode(true)}
              >
                {selectionMode ? 'Done' : 'Select'}
              </button>
            )}
          </div>
          {selectionMode && (
            <div className="wf-sidebar-sel-bar">
              <span role="status" aria-live="polite">
                {selectedIds.length} selected
              </span>
              <button
                type="button"
                className="wf-btn wf-btn-sm"
                style={{ fontSize: 10.5, padding: '2px 4px' }}
                disabled={selectedIds.length === 0}
                onClick={clearSelection}
              >
                Clear selection
              </button>
            </div>
          )}
        </div>
      )}

      <ul aria-label="Chat history" className={collapsed ? 'wf-sidebar-list is-collapsed' : 'wf-sidebar-list'}>
        {groups.map(group => (
          <li key={group.label}>
            {!collapsed && (
              <div className="MuiListSubheader-root wf-sidebar-group-header">
                {group.label}
              </div>
            )}
            {group.results.map(result => {
              const { conversation } = result;
              const isCurrent = conversation.id === currentConversationId;
              const isSelected = selectedConversationIds.has(conversation.id);
              const resultIndex = resultIndexById.get(conversation.id) ?? 0;
              const resultLabel = conversation.localOutcome
                && conversation.localOutcome.messageId === latestAnswer(conversation.messages)?.id
                ? (conversation.localOutcome.result === 'resolved' ? 'Solved' : 'Unresolved') : null;
              const secondaryLabel = normalizedQuery ? null
                : conversation.lineage ? 'Alternate approach'
                  : conversation.archivedAt ? 'Archived'
                    : conversation.draft?.trim() ? 'Draft saved' : null;
              const row = (
                <div
                  key={conversation.id}
                  className={isCurrent && !selectionMode ? 'wf-sidebar-row is-current' : 'wf-sidebar-row'}
                >
                  <button
                    type="button"
                    id={`wf-history-${mobile ? 'mobile' : 'desktop'}-result-${resultIndex}`}
                    ref={(element) => setResultButtonRef(mobile, conversation.id, element)}
                    className={`wf-sidebar-row-btn${collapsed ? ' is-collapsed' : ''}${(selectionMode ? isSelected : isCurrent) ? ' is-selected' : ''}`}
                    role={selectionMode ? 'checkbox' : undefined}
                    aria-checked={selectionMode ? isSelected : undefined}
                    aria-current={!selectionMode && isCurrent ? 'page' : undefined}
                    aria-label={selectionMode
                      ? `${isSelected ? 'Deselect' : 'Select'} ${conversation.title}`
                      : collapsed ? conversation.title : undefined}
                    onClick={() => chooseConversation(conversation.id, mobile)}
                    onFocus={() => setActiveResultIndex(resultIndex)}
                    onKeyDown={(event) => handleResultKeyDown(event, resultIndex, mobile)}
                  >
                    {selectionMode ? (
                      <span
                        aria-hidden="true"
                        className={isSelected ? 'wf-sidebar-check is-checked' : 'wf-sidebar-check'}
                      >
                        {isSelected ? '✓' : ''}
                      </span>
                    ) : collapsed && <Icon name="chat" />}
                    {!collapsed && (
                      <div className="wf-sidebar-row-text">
                        <span className={isCurrent ? 'wf-sidebar-row-title is-current' : 'wf-sidebar-row-title'}>
                          {normalizedQuery ? highlightMatches(conversation.title, normalizedQuery) : conversation.title}
                        </span>
                        {resultLabel && <div className="wf-sidebar-row-secondary">{resultLabel}</div>}
                        {normalizedQuery ? (
                          <div className="wf-sidebar-row-secondary is-search">
                            <span className="wf-sidebar-excerpt">
                              {highlightMatches(result.excerpt ?? conversation.title, normalizedQuery)}
                            </span>
                            <span className="wf-sidebar-match-count">
                              {conversation.archivedAt ? 'Archived · ' : ''}{result.matchCount} {result.matchCount === 1 ? 'match' : 'matches'}
                            </span>
                          </div>
                        ) : secondaryLabel && (
                          <div className="wf-sidebar-row-secondary">{secondaryLabel}</div>
                        )}
                      </div>
                    )}
                    {!collapsed && !selectionMode && conversation.pinnedAt && !conversation.archivedAt && (
                      <Icon name="pin" size={14} style={{ color: 'var(--wf-muted)' }} />
                    )}
                  </button>
                  {!collapsed && !selectionMode && (
                    <button
                      type="button"
                      className="wf-icon-btn conversation-menu"
                      aria-label={`Actions for ${conversation.title}`}
                      aria-haspopup="menu"
                      aria-expanded={menuState?.conversation.id === conversation.id}
                      aria-controls={menuState?.conversation.id === conversation.id ? conversationMenuId : undefined}
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenuState({ anchor: event.currentTarget, conversation });
                      }}
                    >
                      <Icon name="more" size={18} />
                    </button>
                  )}
                </div>
              );
              return collapsed ? <Tooltip key={conversation.id} title={conversation.title} placement="right">{row}</Tooltip> : row;
            })}
          </li>
        ))}
        {!groups.length && !collapsed && !historyLoading && (
          <li style={{ padding: '32px 12px', textAlign: 'center' }}>
            <Icon name="search" size={22} style={{ color: 'var(--wf-muted)', opacity: 0.5, marginBottom: 6 }} />
            <div style={{ fontSize: 13, color: 'var(--wf-muted)' }}>
              {normalizedQuery
                ? `No chats match “${query.trim()}”.`
                : libraryView === 'pinned'
                  ? 'No pinned chats yet.'
                  : libraryView === 'archived'
                    ? 'No archived chats.'
                    : 'No chats yet.'}
            </div>
          </li>
        )}
      </ul>

      {!collapsed && selectionMode && (
        <div role="toolbar" aria-label="Bulk chat actions" className="wf-sidebar-bulk-bar">
          {onBulkArchive && (
            <Tooltip title="Archive selected chats">
              <span>
                <button
                  type="button"
                  className="wf-icon-btn"
                  disabled={selectedActiveIds.length === 0}
                  aria-label="Archive selected chats"
                  onClick={() => runBulkAction(onBulkArchive, selectedActiveIds, true)}
                >
                  <Icon name="archive" size={18} />
                </button>
              </span>
            </Tooltip>
          )}
          {onBulkRestore && (
            <Tooltip title="Restore selected chats">
              <span>
                <button
                  type="button"
                  className="wf-icon-btn"
                  disabled={selectedArchivedIds.length === 0}
                  aria-label="Restore selected chats"
                  onClick={() => runBulkAction(onBulkRestore, selectedArchivedIds, true)}
                >
                  <Icon name="archive" size={18} style={{ transform: 'rotate(180deg)' }} />
                </button>
              </span>
            </Tooltip>
          )}
          {onBulkExport && (
            <Tooltip title="Export selected chats">
              <span>
                <button
                  type="button"
                  className="wf-icon-btn"
                  disabled={selectedIds.length === 0}
                  aria-label="Export selected chats"
                  onClick={() => runBulkAction(onBulkExport, selectedIds)}
                >
                  <Icon name="download" size={18} />
                </button>
              </span>
            </Tooltip>
          )}
          {onBulkDelete && (
            <Tooltip title="Delete selected chats">
              <span>
                <button
                  type="button"
                  className="wf-icon-btn"
                  style={{ color: '#d9214e' }}
                  disabled={selectedIds.length === 0}
                  aria-label="Delete selected chats"
                  onClick={() => runBulkAction(onBulkDelete, selectedIds)}
                >
                  <Icon name="trash" size={18} />
                </button>
              </span>
            </Tooltip>
          )}
        </div>
      )}

      {onOpenPreferences && (
        <div className="wf-sidebar-footer">
          <button
            type="button"
            className={collapsed ? 'wf-sidebar-action is-collapsed' : 'wf-sidebar-action'}
            aria-label={collapsed ? 'Chat settings' : undefined}
            onClick={() => { if (mobile) onClose(); onOpenPreferences(); }}
          >
            <Icon name="sliders" />
            {!collapsed && <span>{accountName ? <>{accountName}<span className="wf-sr-only">, chat settings</span></> : 'Settings'}</span>}
          </button>
        </div>
      )}
    </div>
  ) : null;

  const menuRect = menuState ? menuState.anchor.getBoundingClientRect() : null;
  const menuStyle: React.CSSProperties | undefined = menuRect ? {
    top: Math.min(menuRect.bottom + 4, Math.max(8, window.innerHeight - 200)),
    left: Math.min(Math.max(8, menuRect.left - 120), Math.max(8, window.innerWidth - 200)),
  } : undefined;

  const mobileDrawerNode = mobileLayout ? (
    <>
      {!open && (
        <div
          className="wf-swipe-area"
          aria-hidden="true"
          style={{ touchAction: 'pan-y pinch-zoom' }}
          onTouchStart={(event) => {
            const x = event.touches[0]?.clientX;
            if (x !== undefined && x <= 28) swipeStartXRef.current = x;
          }}
          onTouchMove={(event) => {
            if (swipeStartXRef.current === null) return;
            const x = event.touches[0]?.clientX;
            if (x !== undefined && x - swipeStartXRef.current >= 40) {
              swipeStartXRef.current = null;
              handleMobileOpen();
            }
          }}
          onTouchEnd={() => { swipeStartXRef.current = null; }}
          onTouchCancel={() => { swipeStartXRef.current = null; }}
        />
      )}
      <div
        className={open ? 'MuiModal-root wf-mobile-modal' : 'MuiModal-root MuiModal-hidden wf-mobile-modal'}
        aria-hidden={!open || undefined}
        style={open ? undefined : { display: 'none' }}
      >
        <div className="wf-mobile-backdrop" aria-hidden="true" onClick={onClose} />
        <div
          ref={drawerPaperRef}
          role="dialog"
          aria-modal="true"
          aria-label="Chat history"
          tabIndex={-1}
          className="MuiDrawer-paper wf-history-mobile-drawer"
          style={{ width: '92vw', maxWidth: '360px' }}
        >
          {sidebarContent}
        </div>
      </div>
    </>
  ) : null;

  const menuNode = menuState ? (
    <div
      ref={menuContainerRef}
      id={conversationMenuId}
      role="menu"
      aria-label={`Actions for ${menuState.conversation.title}`}
      className="wf-floating-menu"
      style={menuStyle}
      onKeyDown={moveMenuFocus}
    >
      {onPinConversation && !menuState.conversation.archivedAt && (
        <button
          type="button"
          role="menuitem"
          className="wf-msg-menu-item"
          onClick={() => {
            runConversationMenuAction(conversation => {
              onPinConversation(conversation.id, !conversation.pinnedAt);
            });
          }}
        >
          <Icon name="pin" size={18} />
          <span>{menuState.conversation.pinnedAt ? 'Unpin' : 'Pin'}</span>
        </button>
      )}
      {onArchiveConversation && (
        <button
          type="button"
          role="menuitem"
          className="wf-msg-menu-item"
          onClick={() => {
            runConversationMenuAction(conversation => {
              onArchiveConversation(conversation.id, !conversation.archivedAt);
            });
          }}
        >
          <Icon
            name="archive"
            size={18}
            style={menuState.conversation.archivedAt ? { transform: 'rotate(180deg)' } : undefined}
          />
          <span>{menuState.conversation.archivedAt ? 'Restore' : 'Archive'}</span>
        </button>
      )}
      {onRenameConversation && (
        <button
          type="button"
          role="menuitem"
          className="wf-msg-menu-item"
          onClick={() => {
            runConversationDialogAction(conversation => onRenameConversation(conversation.id));
          }}
        >
          <Icon name="edit" size={18} />
          <span>Rename</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="wf-msg-menu-item is-danger"
        onClick={() => {
          runConversationDialogAction(conversation => onDeleteConversation(conversation.id));
        }}
      >
        <Icon name="trash" size={18} />
        <span>Delete</span>
      </button>
    </div>
  ) : null;

  return (
    <>
      {/* This component is already a child of the chat window. A DOM lookup
          during the first render can precede its mount and lose scoped CSS. */}
      {mobileLayout ? mobileDrawerNode : (
        <aside
          className="MuiDrawer-docked wf-sidebar-desktop"
          style={{ width: desktopCollapsed ? 56 : 256 }}
        >
          {sidebarContent}
        </aside>
      )}
      {menuNode}
    </>
  );
}, sameSidebar);

ConversationSidebar.displayName = 'ConversationSidebar';
