import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatStoreV5, Conversation } from '../types';
import {
  applyTombstones,
  emptyStore,
  enforceConversationCap,
  loadStore,
  mergeStores,
  parseStore,
  saveCurrentConversationId,
  saveStore,
  serializeStore,
  storageKeys,
} from '../services/storage';

it('keeps only the latest device outcome for the same answer and clear generation', () => {
  const answer = { role: 'ai' as const, rawContent: 'Reply', id: 'answer', timestamp: 2, status: 'complete' as const };
  const localOutcome = { messageId: answer.id, result: 'resolved' as const };
  const source = { ...emptyStore(), conversations: { c: conversation('c', 1000, { messages: [answer], localOutcome }) } };
  const saved = parseStore(serializeStore(source))!;
  expect(saved.conversations.c.localOutcome).toEqual(localOutcome);
  const stale = { ...emptyStore(), conversations: { c: conversation('c', 1000, { messages: [answer] }) } };
  expect(mergeStores(stale, saved).conversations.c.localOutcome).toEqual(localOutcome);
  const newer = conversation('c', 2000, { messages: [{ ...answer, id: 'next' }] });
  const changed = { ...emptyStore(), conversations: { c: newer } };
  expect(mergeStores(changed, saved).conversations.c.localOutcome).toBeUndefined();
  expect(parseStore(serializeStore({ ...emptyStore(), conversations: { c: { ...newer, localOutcome } } }))!
    .conversations.c.localOutcome).toBeUndefined();
  const cleared = { ...emptyStore(), conversations: { c: { ...newer, messages: [], clearRevision: 8, cloudRevision: 8 } } };
  expect(mergeStores(saved, cleared).conversations.c.localOutcome).toBeUndefined();
  expect(mergeStores(cleared, saved).conversations.c.localOutcome).toBeUndefined();
});

it('never resurrects a pre-clear transcript on cross-tab merge, even with clock skew', () => {
  const stale = { ...emptyStore(), conversations: { c: conversation('c', 99000, {
    cloudRevision: 2, draft: 'Stays local', draftUpdatedAt: 10000,
    messages: [{ role: 'user', rawContent: 'Removed', id: 'before', timestamp: 1 }],
  }) } };
  const cleared = { ...emptyStore(), conversations: { c: conversation('c', 3000, {
    cloudRevision: 3, clearRevision: 3, clearPending: true, messages: [],
  }) } };
  for (const merged of [mergeStores(stale, cleared), mergeStores(cleared, stale)]) {
    const restored = parseStore(serializeStore(merged))!;
    expect(restored.conversations.c).toMatchObject({
      messages: [], clearRevision: 3, clearPending: true, draft: 'Stays local',
    });
  }
});

interface FakeStorage extends Storage {
  /** When set, setItem for this key throws QuotaExceededError this many times. */
  failWrites: (key: string, times: number) => void;
}

const installFakeStorage = (): FakeStorage => {
  const values = new Map<string, string>();
  let failKey: string | null = null;
  let failCount = 0;
  const storage: FakeStorage = {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key); },
    setItem: (key, value) => {
      if (key === failKey && failCount > 0) {
        failCount -= 1;
        const error = new DOMException('quota exceeded', 'QuotaExceededError');
        throw error;
      }
      values.set(key, String(value));
    },
    failWrites: (key, times) => { failKey = key; failCount = times; },
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  return storage;
};

const conversation = (id: string, updatedAt: number, overrides: Partial<Conversation> = {}): Conversation => ({
  id,
  title: `Conversation ${id}`,
  messages: [{
    id: `msg_${id}`,
    role: 'user',
    rawContent: `content ${id}`,
    timestamp: updatedAt,
    status: 'complete',
  }],
  createdAt: updatedAt,
  updatedAt,
  ...overrides,
});

let storage: FakeStorage;

beforeEach(() => {
  storage = installFakeStorage();
  vi.restoreAllMocks();
});

describe('storage migrations', () => {
  it('migrates v4 with drafts and deletion state while retaining the source on quota failure', () => {
    const keys = storageKeys('support-migration');
    const legacy = JSON.stringify({ version: 4, conversations: { conv_old: conversation('conv_old', 1000, { draft: 'Unsent diagnostic details', draftUpdatedAt: 2000 }) }, tombstones: { conv_deleted: 3000 }, pendingServerDeletions: { conv_pending: 2500 }, trimmed: { conv_trimmed: 1000 } });
    storage.setItem(keys.legacyStoreV4, legacy);
    storage.setItem(keys.legacyCurrentV4, 'conv_old');
    storage.failWrites(keys.store, 10);
    const loaded = loadStore('support-migration');
    expect(loaded.store.conversations.conv_old.draft).toBe('Unsent diagnostic details');
    expect(loaded.store.trimmed.conv_deleted).toBe(3000);
    expect(loaded.store.tombstones).toEqual({});
    expect(loaded.store.trimmed.conv_pending).toBe(2500);
    expect(loaded.store.pendingServerDeletions).toEqual({});
    expect(storage.getItem(keys.legacyStoreV4)).toBe(legacy);
    storage.failWrites(keys.store, 0);
    saveStore('support-migration', loaded.store, 'conv_old');
    expect(parseStore(storage.getItem(keys.store))?.version).toBe(5);
    expect(storage.getItem(keys.legacyStoreV4)).toBe(legacy);
    expect(loadStore('support-migration').store.conversations.conv_old.draft).toBe('Unsent diagnostic details');
    expect(storage.getItem(keys.legacyStoreV4)).toBeNull();
    expect(storage.getItem(keys.legacyCurrentV4)).toBeNull();
  });

  it('imports a newer v4 transcript and draft without losing branch lineage', () => {
    const keys = storageKeys('support-mixed-tabs');
    const current = emptyStore();
    current.conversations.conv_old = conversation('conv_old', 1000, {
      lineage: { parent_conversation_id: 'conv_parent', fork_message_id: 'm1', family_id: 'conv_parent' },
    });
    saveStore('support-mixed-tabs', current, 'conv_old');
    storage.setItem(keys.legacyStoreV4, JSON.stringify({ version: 4, conversations: { conv_old: conversation('conv_old', 3000, { draft: 'New draft in older tab', draftUpdatedAt: 4000 }) }, tombstones: {}, pendingServerDeletions: {}, trimmed: {} }));
    const restored = loadStore('support-mixed-tabs').store.conversations.conv_old;
    expect(restored.updatedAt).toBe(3000);
    expect(restored.draft).toBe('New draft in older tab');
    expect(restored.lineage).toEqual(current.conversations.conv_old.lineage);
    // Imported: the private copy under the old key does not outlive the chat.
    expect(storage.getItem(keys.legacyStoreV4)).toBeNull();
    expect(loadStore('support-mixed-tabs').store.conversations.conv_old.draft).toBe('New draft in older tab');
  });
  it('migrates the per-user v2 map into a v4 envelope exactly once', () => {
    const keys = storageKeys('42');
    const legacy = {
      conv_1: {
        ...conversation('conv_1', 1_000),
        messages: [{
          id: 'm1',
          role: 'ai',
          rawContent: 'hello',
          timestamp: 1_000,
          // Legacy file-only annotation shape must migrate to the union.
          annotations: [{ index: 0, filename: 'guide.pdf', fileId: 'file_9' }],
        }],
      },
    };
    storage.setItem(keys.legacyConversations, JSON.stringify(legacy));
    storage.setItem(keys.legacyCurrent, 'conv_1');

    const loaded = loadStore('42');
    expect(loaded.unavailable).toBe(false);
    expect(loaded.currentId).toBe('conv_1');
    expect(loaded.store.conversations.conv_1.messages[0].annotations).toEqual([
      { type: 'file_citation', filename: 'guide.pdf', fileId: 'file_9' },
    ]);
    // Legacy keys are gone and a v4 envelope exists.
    expect(storage.getItem(keys.legacyConversations)).toBeNull();
    expect(storage.getItem(keys.legacyCurrent)).toBeNull();
    expect(parseStore(storage.getItem(keys.store))?.version).toBe(5);
  });

  it('preserves v3 transcripts and converts ambiguous deletion markers into browser-only trims', () => {
    const keys = storageKeys('42');
    storage.setItem(keys.legacyStoreV3, JSON.stringify({
      version: 3,
      conversations: { conv_1: conversation('conv_1', 1_000) },
      tombstones: { conv_gone: 2_000 },
      pendingServerDeletions: { conv_pending: 3_000 },
    }));
    storage.setItem(keys.legacyCurrentV3, 'conv_1');

    const loaded = loadStore('42');

    expect(loaded.store.version).toBe(5);
    expect(loaded.currentId).toBe('conv_1');
    expect(loaded.store.conversations.conv_1).toBeDefined();
    expect(loaded.store.trimmed).toEqual({ conv_gone: 2_000, conv_pending: 3_000 });
    expect(loaded.store.tombstones).toEqual({});
    expect(loaded.store.pendingServerDeletions).toEqual({});
    expect(storage.getItem(keys.legacyStoreV3)).toBeNull();
    expect(storage.getItem(keys.legacyCurrentV3)).toBeNull();
  });

  it('round-trips drafts and support metadata in v4', () => {
    const detailed = conversation('conv_1', 1_000, {
      draft: 'unfinished question',
      draftUpdatedAt: 1_500,
      cloudRevision: 7,
      cloudUpdatedAt: 1_400,
      cloudSyncedLocalUpdatedAt: 1_000,
      pinnedAt: 1_600,
      archivedAt: 1_700,
      metadataRevision: 3,
      metadataUpdatedAt: 1_800,
      messages: [{
        id: 'msg_ai',
        role: 'ai',
        rawContent: 'answer',
        timestamp: 1_000,
        status: 'complete',
        responseId: 'resp_1',
        turnId: 'turn_1',
        activities: [{ id: 'search_1', label: 'Searched forum', state: 'done', detail: 'drivers' }],
        attachments: [{ id: 'file_1', name: 'report.txt', mime: 'text/plain', size: 12 }],
      }],
    });
    saveStore('42', { ...emptyStore(), conversations: { conv_1: detailed } }, 'conv_1');

    const reloaded = loadStore('42').store.conversations.conv_1;
    expect(reloaded.draft).toBe('unfinished question');
    expect(reloaded.draftUpdatedAt).toBe(1_500);
    expect(reloaded).toMatchObject({
      cloudRevision: 7,
      cloudUpdatedAt: 1_400,
      cloudSyncedLocalUpdatedAt: 1_000,
      pinnedAt: 1_600,
      archivedAt: 1_700,
      metadataRevision: 3,
      metadataUpdatedAt: 1_800,
    });
    expect(reloaded.messages[0]).toMatchObject({
      responseId: 'resp_1',
      turnId: 'turn_1',
      activities: [{ id: 'search_1', label: 'Searched forum', state: 'done', detail: 'drivers' }],
      attachments: [{ id: 'file_1', name: 'report.txt', mime: 'text/plain', size: 12 }],
    });
  });

  it('frees the legacy blob before writing v4 so a quota failure cannot strand or mass-evict it', () => {
    const keys = storageKeys('42');
    const legacy = {
      conv_1: conversation('conv_1', 1_000),
      conv_2: conversation('conv_2', 2_000),
    };
    storage.setItem(keys.legacyConversations, JSON.stringify(legacy));
    storage.setItem(keys.legacyCurrent, 'conv_2');
    // The v4 envelope write fails once (quota) during migration.
    storage.failWrites(keys.store, 1);

    const loaded = loadStore('42');
    // Legacy keys are removed regardless of the failed write — not orphaned.
    expect(storage.getItem(keys.legacyConversations)).toBeNull();
    expect(storage.getItem(keys.legacyCurrent)).toBeNull();
    // The parsed history is still in memory, fully intact (nothing evicted).
    expect(Object.keys(loaded.store.conversations).sort()).toEqual(['conv_1', 'conv_2']);

    // The next save now fits without evicting, since the legacy blob is gone.
    const result = saveStore('42', loaded.store, 'conv_2');
    expect(result.persisted).toBe(true);
    expect(result.evictedIds).toEqual([]);
  });

  it('ignores a poisoned current id from localStorage', () => {
    const keys = storageKeys('42');
    saveStore('42', {
      ...emptyStore(),
      conversations: { conv_1: conversation('conv_1', 1_000) },
    }, 'conv_1');
    storage.setItem(keys.current, '__proto__');
    const loaded = loadStore('42');
    expect(loaded.currentId).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('drops unscoped pre-v2 keys that cannot be assigned to a user', () => {
    storage.setItem('chat_conversations', '{"leaked": {}}');
    storage.setItem('current_conversation_id', 'leaked');
    loadStore('42');
    expect(storage.getItem('chat_conversations')).toBeNull();
    expect(storage.getItem('current_conversation_id')).toBeNull();
  });

  it('rejects dangerous and malformed store content', () => {
    expect(parseStore('{"version":4,"conversations":{"__proto__":{}}}')?.conversations).toEqual({});
    expect(parseStore('{"version":3,"conversations":{}}')).toBeNull();
    expect(parseStore('{"version":2,"conversations":{}}')).toBeNull();
    expect(parseStore('not json')).toBeNull();
    expect(parseStore(null)).toBeNull();
  });

  it('drops malformed library metadata without rejecting the conversation', () => {
    const malformed: Record<string, unknown> = {
      ...conversation('conv_1', 1_000),
      pinnedAt: -1,
      archivedAt: 'yesterday',
      metadataRevision: 1.5,
      metadataUpdatedAt: Number.POSITIVE_INFINITY,
    };

    const parsed = parseStore(JSON.stringify({
      ...emptyStore(),
      conversations: { conv_1: malformed },
    }));

    expect(parsed?.conversations.conv_1).not.toHaveProperty('pinnedAt');
    expect(parsed?.conversations.conv_1).not.toHaveProperty('archivedAt');
    expect(parsed?.conversations.conv_1).not.toHaveProperty('metadataRevision');
    expect(parsed?.conversations.conv_1).not.toHaveProperty('metadataUpdatedAt');
  });
});

describe('canonical serialization (cross-tab ping-pong guard)', () => {
  it('serializes identical content identically regardless of current conversation', () => {
    const conversations = {
      conv_a: conversation('conv_a', 2_000),
      conv_b: conversation('conv_b', 1_000),
      conv_c: conversation('conv_c', 3_000),
    };
    // Two tabs, different current conversations → cap orders them differently,
    // but the persisted bytes must match so writes converge to a fixpoint.
    const tabA = applyTombstones({ ...emptyStore(), conversations: enforceConversationCap(conversations, 'conv_a') });
    const tabB = applyTombstones({ ...emptyStore(), conversations: enforceConversationCap(conversations, 'conv_c') });
    expect(serializeStore(tabA)).toBe(serializeStore(tabB));
  });

  it('does not rewrite localStorage when the content is unchanged', () => {
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_1: conversation('conv_1', 1_000) },
    };
    saveStore('42', store, 'conv_1');
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem');
    // A second save with the same content (different current id) must be a no-op.
    saveStore('42', store, 'conv_1');
    const storeWrites = setItemSpy.mock.calls.filter(([key]) => key === storageKeys('42').store);
    expect(storeWrites).toHaveLength(0);
  });
});

describe('tombstones', () => {
  it('allows an authoritative reread to retire only older trims, never a deletion', () => {
    const incoming = { ...emptyStore(), trimmed: { conv_1: 3000 } };
    const local = emptyStore();
    local.conversations.conv_1 = conversation('conv_1', 8000, {
      cloudRevision: 5, cloudReadAt: 3000, draft: 'Current', draftUpdatedAt: 9000,
    });
    expect(mergeStores(local, incoming).conversations).toEqual({});
    local.conversations.conv_1.cloudReadAt = 3001;
    const restored = mergeStores(local, incoming);
    expect(restored.trimmed).toEqual({});
    expect(restored.conversations.conv_1.draft).toBe('Current');
    expect(incoming.trimmed).toEqual({ conv_1: 3000 });
    expect(mergeStores(restored, { ...incoming, trimmed: { conv_1: 4000 } }).conversations).toEqual({});
    expect(mergeStores(restored, { ...incoming, tombstones: { conv_1: 2500 } }).conversations).toEqual({});
  });

  it('always removes tombstoned conversations, regardless of timestamps', () => {
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_1: conversation('conv_1', 5_000), conv_2: conversation('conv_2', 1_000) },
      tombstones: { conv_1: 2_000 },
    };
    expect(Object.keys(applyTombstones(store).conversations)).toEqual(['conv_2']);
  });

  it('merges cross-tab stores: tombstones union, newest conversation wins', () => {
    const local: ChatStoreV5 = {
      ...emptyStore(),
      conversations: {
        conv_a: conversation('conv_a', 2_000, { title: 'local newer' }),
        conv_b: conversation('conv_b', 1_000),
      },
      tombstones: { conv_x: 500 },
    };
    const remote: ChatStoreV5 = {
      ...emptyStore(),
      conversations: {
        conv_a: conversation('conv_a', 1_500, { title: 'remote older' }),
        conv_c: conversation('conv_c', 3_000),
      },
      tombstones: { conv_b: 4_000, conv_x: 900 },
    };

    const merged = mergeStores(local, remote);
    expect(merged.conversations.conv_a.title).toBe('local newer');
    expect(merged.conversations.conv_c).toBeDefined();
    // conv_b was deleted in the other tab: the deletion propagates.
    expect(merged.conversations.conv_b).toBeUndefined();
    expect(merged.tombstones).toEqual({ conv_x: 900, conv_b: 4_000 });
  });

  it('re-reads on-disk deletion state before a stale tab writes', () => {
    const keys = storageKeys('42');
    const deletedAt = Date.now();
    saveStore('42', {
      ...emptyStore(),
      tombstones: { conv_deleted: deletedAt },
      explicitDeletions: { conv_deleted: deletedAt },
      pendingServerDeletions: { conv_deleted: deletedAt },
    }, 'conv_other');

    // This simulates a tab that was suspended before the delete and wakes up
    // with an old full transcript and no deletion maps in memory.
    saveStore('42', {
      ...emptyStore(),
      conversations: { conv_deleted: conversation('conv_deleted', deletedAt - 1_000) },
    }, 'conv_deleted');

    const persisted = parseStore(storage.getItem(keys.store));
    expect(persisted?.conversations.conv_deleted).toBeUndefined();
    expect(persisted?.tombstones.conv_deleted).toBe(deletedAt);
    expect(persisted?.pendingServerDeletions.conv_deleted).toBe(deletedAt);
  });

  it('never applies another tab’s acknowledgement to different content at the same clock', () => {
    const edited = conversation('c', 1000, { title: 'New title', cloudRevision: 2 });
    const saved = conversation('c', 1000, { title: 'Previous', cloudRevision: 3, cloudSyncedLocalUpdatedAt: 1000 });
    const merged = mergeStores(
      { ...emptyStore(), conversations: { c: edited } },
      { ...emptyStore(), conversations: { c: saved } },
    ).conversations.c;
    expect(merged.title).toBe('New title');
    expect(merged.cloudRevision).toBe(2);
    expect(merged.cloudSyncedLocalUpdatedAt).toBeUndefined();
  });

  it('takes a newer revision only for the same transcript', () => {
    // Revision 3 also holds a question from the reader's phone. With that number on
    // this copy, the account would accept a save that lacks the question.
    const message = (id: string, timestamp: number) => ({ id, role: 'user' as const, rawContent: id, timestamp, status: 'complete' as const });
    const answered = conversation('c', 3000, { messages: [message('a', 1), message('desktop', 3)], cloudRevision: 2 });
    const refreshed = conversation('c', 2000, { messages: [message('a', 1), message('phone', 2)], cloudRevision: 3, cloudSyncedLocalUpdatedAt: 2000 });
    const merge = (local: typeof answered, remote: typeof answered) => mergeStores(
      { ...emptyStore(), conversations: { c: local } }, { ...emptyStore(), conversations: { c: remote } },
    ).conversations.c;
    for (const merged of [merge(answered, refreshed), merge(refreshed, answered)]) {
      expect(merged.messages.map(({ id }) => id)).toEqual(['a', 'desktop']);
      expect(merged.cloudRevision).toBe(2);
    }
    expect(merge(answered, { ...answered, cloudRevision: 3, cloudSyncedLocalUpdatedAt: 3000 }))
      .toMatchObject({ cloudRevision: 3, cloudSyncedLocalUpdatedAt: 3000 });
  });

  it('merges the draft independently, and keeps the revision with its transcript', () => {
    const localConversation = conversation('conv_a', 1_000, {
      title: 'older transcript',
      draft: 'newer local draft',
      draftUpdatedAt: 4_000,
      cloudRevision: 8,
      cloudUpdatedAt: 3_500,
      cloudSyncedLocalUpdatedAt: 1_000,
    });
    const remoteConversation = conversation('conv_a', 3_000, {
      title: 'newer transcript',
      draft: 'older remote draft',
      draftUpdatedAt: 2_000,
      cloudRevision: 4,
      cloudUpdatedAt: 3_000,
      cloudSyncedLocalUpdatedAt: 3_000,
    });

    const merged = mergeStores(
      { ...emptyStore(), conversations: { conv_a: localConversation } },
      { ...emptyStore(), conversations: { conv_a: remoteConversation } },
    );

    expect(merged.conversations.conv_a.title).toBe('newer transcript');
    expect(merged.conversations.conv_a.draft).toBe('newer local draft');
    expect(merged.conversations.conv_a.draftUpdatedAt).toBe(4_000);
    expect(merged.conversations.conv_a).toMatchObject({
      cloudRevision: 4,
      cloudUpdatedAt: 3_000,
      cloudSyncedLocalUpdatedAt: 3_000,
    });
  });

  it('merges library metadata independently, preferring revision before its local clock', () => {
    const merged = mergeStores(
      {
        ...emptyStore(),
        conversations: {
          conv_a: conversation('conv_a', 4_000, {
            title: 'newer transcript',
            pinnedAt: 3_000,
            metadataRevision: 4,
            metadataUpdatedAt: 9_000,
          }),
          conv_b: conversation('conv_b', 1_000, {
            archivedAt: 2_000,
            metadataRevision: 7,
            metadataUpdatedAt: 2_000,
          }),
        },
      },
      {
        ...emptyStore(),
        conversations: {
          conv_a: conversation('conv_a', 2_000, {
            title: 'older transcript',
            archivedAt: 3_500,
            metadataRevision: 5,
            metadataUpdatedAt: 3_500,
          }),
          conv_b: conversation('conv_b', 3_000, {
            pinnedAt: 4_000,
            metadataRevision: 7,
            metadataUpdatedAt: 4_000,
          }),
        },
      },
    );

    expect(merged.conversations.conv_a).toMatchObject({
      title: 'newer transcript',
      archivedAt: 3_500,
      metadataRevision: 5,
      metadataUpdatedAt: 3_500,
    });
    expect(merged.conversations.conv_a.pinnedAt).toBeUndefined();
    expect(merged.conversations.conv_b).toMatchObject({
      title: 'Conversation conv_b',
      pinnedAt: 4_000,
      metadataRevision: 7,
      metadataUpdatedAt: 4_000,
    });
    expect(merged.conversations.conv_b.archivedAt).toBeUndefined();
  });
});

describe('conversation cap', () => {
  it('keeps an unsent draft before ordinary history at the cap and on quota retry', () => {
    const conversations: Record<string, Conversation> = {};
    for (let index = 0; index <= 50; index++) {
      conversations[`conv_${index}`] = conversation(`conv_${index}`, index + 1);
    }
    conversations.conv_0.draft = 'Keep this unfinished answer';
    const keys = storageKeys('42');
    storage.failWrites(keys.store, 1);
    const result = saveStore('42', { ...emptyStore(), conversations }, 'conv_50');
    expect(result.store.conversations.conv_0?.draft).toBe('Keep this unfinished answer');
    expect(result.trimmedIds).toEqual(['conv_1']);
    expect(result.evictedIds).toEqual(['conv_2']);
    expect(result.store.pendingServerDeletions).toEqual({});
  });

  it('does not make another tab discard an unsent draft when every other chat is pinned', () => {
    const chats = Object.fromEntries(Array.from({ length: 49 }, (_, i) => [
      'conv_' + i, conversation('conv_' + i, 100 + i, { pinnedAt: 100 + i }),
    ]));
    chats.conv_draft = conversation('conv_draft', 1, { draft: 'Pending' });
    chats.conv_new = conversation('conv_new', 300);
    const capped = enforceConversationCap(chats, 'conv_new');
    expect(capped.conv_draft.draft).toBe('Pending');
    expect(capped.conv_new).toBeDefined();
    expect(capped.conv_0).toBeUndefined();
  });

  it('enforces the configured cap exactly and always keeps the current conversation', () => {
    const map: Record<string, Conversation> = {};
    for (let index = 0; index < 55; index += 1) {
      map[`conv_${index}`] = conversation(`conv_${index}`, index);
    }
    // conv_0 is the oldest; make it current — it must survive anyway.
    const capped = enforceConversationCap(map, 'conv_0');
    expect(Object.keys(capped)).toHaveLength(50);
    expect(capped.conv_0).toBeDefined();
    // The newest 49 others survive; conv_1 .. conv_5 (oldest) do not.
    expect(capped.conv_5).toBeUndefined();
    expect(capped.conv_54).toBeDefined();
  });

  it('keeps pinned conversations ahead of newer unpinned history', () => {
    const map: Record<string, Conversation> = {};
    for (let index = 0; index < 55; index += 1) {
      map[`conv_${index}`] = conversation(`conv_${index}`, index);
    }
    map.conv_1 = { ...map.conv_1, pinnedAt: 10_000 };
    map.conv_2 = { ...map.conv_2, pinnedAt: 11_000 };

    const capped = enforceConversationCap(map, 'conv_0');

    expect(Object.keys(capped)).toHaveLength(50);
    expect(capped.conv_0).toBeDefined();
    expect(capped.conv_1).toBeDefined();
    expect(capped.conv_2).toBeDefined();
    expect(capped.conv_7).toBeUndefined();
    expect(capped.conv_8).toBeDefined();
  });
});

describe('quota pressure', () => {
  it('does not reinsert an evicted cloud record after the wall clock moves backwards', () => {
    const keys = storageKeys('clock-change');
    const store = emptyStore();
    store.conversations.old = conversation('old', 100, {
      cloudRevision: 2, cloudReadAt: Date.now() + 60_000,
    });
    store.conversations.current = conversation('current', 200);
    storage.setItem(keys.store, serializeStore(store));
    store.conversations.current.draft = 'More text';
    store.conversations.current.draftUpdatedAt = 300;
    storage.failWrites(keys.store, 1);
    const saved = saveStore('clock-change', store, 'current');
    expect(saved.evictedIds).toEqual(['old']);
    expect(saved.store.conversations.old).toBeUndefined();
    expect(mergeStores(store, saved.store).conversations.old).toBeUndefined();
  });

  it('retains a local-only export across quota pressure even after starting a new chat', () => {
    const keys = storageKeys('42');
    const store = emptyStore();
    store.conversations.blocked = conversation('blocked', 1, { saveIssue: { code: 'message_too_large', updatedAt: 1 } });
    store.conversations.saved = conversation('saved', 2, { cloudRevision: 2, cloudSyncedLocalUpdatedAt: 2 });
    store.conversations.current = conversation('current', 3);
    storage.failWrites(keys.store, 1);
    const result = saveStore('42', store, 'current');
    expect(result.evictedIds).toEqual(['saved']);
    expect(parseStore(storage.getItem(keys.store))?.conversations.blocked.saveIssue?.updatedAt).toBe(1);
  });

  it('evicts the oldest non-current conversations until the write fits', () => {
    const keys = storageKeys('42');
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: {
        conv_old: conversation('conv_old', 1_000),
        conv_mid: conversation('conv_mid', 2_000),
        conv_new: conversation('conv_new', 3_000),
        conv_current: conversation('conv_current', 500),
      },
    };
    storage.failWrites(keys.store, 2);

    const result = saveStore('42', store, 'conv_current');
    expect(result.persisted).toBe(true);
    // Oldest non-current first; the current conversation is never evicted
    // even though it is the oldest overall.
    expect(result.evictedIds).toEqual(['conv_old', 'conv_mid']);
    const persisted = parseStore(storage.getItem(keys.store));
    expect(Object.keys(persisted?.conversations ?? {}).sort()).toEqual(['conv_current', 'conv_new']);
  });

  it('evicts unpinned history before older pinned conversations under quota pressure', () => {
    const keys = storageKeys('42');
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: {
        conv_pinned: conversation('conv_pinned', 1_000, { pinnedAt: 4_000 }),
        conv_unpinned: conversation('conv_unpinned', 2_000),
        conv_current: conversation('conv_current', 3_000),
      },
    };
    storage.failWrites(keys.store, 1);

    const result = saveStore('42', store, 'conv_current');

    expect(result.persisted).toBe(true);
    expect(result.evictedIds).toEqual(['conv_unpinned']);
    expect(parseStore(storage.getItem(keys.store))?.conversations.conv_pinned).toBeDefined();
  });

  it('folds quota evictions into trimmed markers so another tab cannot resurrect them', () => {
    const keys = storageKeys('42');
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: {
        conv_old: conversation('conv_old', 1_000),
        conv_current: conversation('conv_current', 3_000),
      },
    };
    storage.failWrites(keys.store, 1);

    const result = saveStore('42', store, 'conv_current');
    expect(result.persisted).toBe(true);
    expect(result.evictedIds).toEqual(['conv_old']);

    // The marker lives in the written envelope itself (like cap trims), so a
    // caller that discards the SaveResult — e.g. the unmount save — still
    // leaves a resurrection guard behind.
    const written = parseStore(storage.getItem(keys.store));
    expect(written?.trimmed.conv_old).toEqual(expect.any(Number));
    expect(written?.conversations.conv_old).toBeUndefined();
    expect(result.store.trimmed.conv_old).toEqual(expect.any(Number));

    // A stale tab still holding the evicted conversation cannot merge it back.
    const stale: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_old: conversation('conv_old', 1_000) },
    };
    expect(mergeStores(stale, written!).conversations.conv_old).toBeUndefined();
    const resaved = saveStore('42', stale, 'conv_current');
    expect(resaved.store.conversations.conv_old).toBeUndefined();
    expect(parseStore(storage.getItem(keys.store))?.conversations.conv_old).toBeUndefined();
  });

  it('reports failure when nothing evictable remains', () => {
    const keys = storageKeys('42');
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_current: conversation('conv_current', 500) },
    };
    storage.failWrites(keys.store, 99);

    const result = saveStore('42', store, 'conv_current');
    expect(result.persisted).toBe(false);
    expect(result.evictedIds).toEqual([]);
  });

  it('continues without persistence when localStorage is unavailable', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new Error('denied'); },
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('denied'); },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const loaded = loadStore('42');
    expect(loaded.unavailable).toBe(true);
    expect(loaded.store.conversations).toEqual({});
  });
});

describe('pending server deletions', () => {
  it('round-trips pending deletions through the envelope', () => {
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_current: conversation('conv_current', 1_000) },
      tombstones: { conv_gone: Date.now() },
      explicitDeletions: { conv_gone: Date.now() },
      pendingServerDeletions: { conv_gone: Date.now() },
    };
    saveStore('42', store, 'conv_current');

    const reloaded = loadStore('42');
    expect(Object.keys(reloaded.store.pendingServerDeletions)).toEqual(['conv_gone']);
    expect(Object.keys(reloaded.store.tombstones)).toEqual(['conv_gone']);
  });

  it('retains old tombstones so a long-suspended stale tab cannot resurrect history', () => {
    const keys = storageKeys('42');
    const expired = Date.now() - 31 * 24 * 60 * 60 * 1000;
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_current: conversation('conv_current', 1_000) },
      tombstones: { conv_ancient: expired, conv_recent: Date.now() },
    };
    saveStore('42', store, 'conv_current');

    const persisted = parseStore(storage.getItem(keys.store));
    expect(Object.keys(persisted?.tombstones ?? {}).sort()).toEqual(['conv_ancient', 'conv_recent']);
  });

  it('never ages out an unconfirmed pending deletion after 30 days', () => {
    const keys = storageKeys('42');
    const queuedAt = Date.now() - 45 * 24 * 60 * 60 * 1000;
    saveStore('42', {
      ...emptyStore(),
      conversations: { conv_current: conversation('conv_current', Date.now()) },
      tombstones: { conv_pending: queuedAt },
      explicitDeletions: { conv_pending: queuedAt },
      pendingServerDeletions: { conv_pending: queuedAt },
    }, 'conv_current');

    const persisted = parseStore(storage.getItem(keys.store));
    expect(persisted?.tombstones.conv_pending).toBe(queuedAt);
    expect(persisted?.pendingServerDeletions.conv_pending).toBe(queuedAt);
  });

  it('lets a newer confirmation tombstone clear a stale pending marker', () => {
    const queuedAt = Date.now() - 10_000;
    const confirmedAt = queuedAt + 1;
    const merged = mergeStores({
      ...emptyStore(),
      tombstones: { conv_gone: confirmedAt },
    }, {
      ...emptyStore(),
      tombstones: { conv_gone: queuedAt },
      pendingServerDeletions: { conv_gone: queuedAt },
    });

    expect(merged.tombstones.conv_gone).toBe(confirmedAt);
    expect(merged.pendingServerDeletions.conv_gone).toBeUndefined();
  });
});

describe('storage data-loss guards', () => {
  it('keeps a conversation when only some of its messages are unreadable', () => {
    // One message written by a hypothetical newer build (unknown role) must
    // cost that message, never the whole thread.
    const keys = storageKeys('42');
    const poisoned = {
      version: 5,
      conversations: {
        conv_mixed: {
          id: 'conv_mixed',
          title: 'Mixed',
          createdAt: 1_000,
          updatedAt: 2_000,
          messages: [
            { id: 'm1', role: 'user', rawContent: 'kept', timestamp: 1_000 },
            { id: 'm2', role: 'tool', rawContent: 'from the future', timestamp: 1_500 },
          ],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    };
    storage.setItem(keys.store, JSON.stringify(poisoned));

    const loaded = loadStore('42');
    const kept = loaded.store.conversations.conv_mixed;
    expect(kept).toBeDefined();
    expect(kept.messages).toHaveLength(1);
    expect(kept.messages[0].id).toBe('m1');
  });

  it('keeps legacy blobs in place when the migration write hits quota', () => {
    const keys = storageKeys('42');
    const v3 = {
      version: 3,
      conversations: { conv_old: JSON.parse(JSON.stringify(conversation('conv_old', 500))) },
      tombstones: {},
      pendingServerDeletions: {},
    };
    storage.setItem(keys.legacyStoreV3, JSON.stringify(v3));
    storage.setItem(keys.legacyCurrentV3, 'conv_old');
    storage.failWrites(keys.store, 2);

    const first = loadStore('42');
    // The session still sees the migrated store…
    expect(first.store.conversations.conv_old).toBeDefined();
    // …but the legacy sources survive for a retry.
    expect(storage.getItem(keys.legacyStoreV3)).not.toBeNull();
    expect(storage.getItem(keys.store)).toBeNull();

    storage.failWrites(keys.store, 0);
    const second = loadStore('42');
    expect(second.store.conversations.conv_old).toBeDefined();
    expect(storage.getItem(keys.store)).not.toBeNull();
    expect(storage.getItem(keys.legacyStoreV3)).toBeNull();
  });

  it('quarantines an unreadable envelope instead of silently overwriting it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const keys = storageKeys('42');
    const damaged = '{"version":4,"conversations":{"conv_x":';
    storage.setItem(keys.store, damaged);

    const loaded = loadStore('42');
    expect(loaded.store.conversations).toEqual({});
    expect(storage.getItem(keys.corrupt)).toBe(damaged);
    expect(warn).toHaveBeenCalled();
  });

  it('reports cap-trimmed ids from saveStore and persists their trimmed markers', () => {
    const keys = storageKeys('42');
    const conversations: Record<string, Conversation> = {};
    for (let index = 0; index < 52; index += 1) {
      const id = `conv_${String(index).padStart(2, '0')}`;
      conversations[id] = conversation(id, 1_000 + index);
    }
    const savedAt = Date.now();
    const result = saveStore('42', { ...emptyStore(), conversations }, 'conv_51');

    expect(result.persisted).toBe(true);
    expect(result.trimmedIds.length).toBe(2);
    expect(Object.keys(result.store.conversations)).toHaveLength(50);

    // The written envelope itself must carry the trim markers: the excess can
    // come from the on-disk merge or from this tab's own stale map, so no
    // later in-memory save is guaranteed to persist them. They land in
    // `trimmed` — a trimmed conversation still exists in the account, so the
    // tombstone map (deletion intent) must stay empty.
    const written = parseStore(storage.getItem(keys.store));
    expect(Object.keys(written?.trimmed ?? {}).sort()).toEqual(['conv_00', 'conv_01']);
    expect(written?.tombstones).toEqual({});
    for (const id of result.trimmedIds) {
      expect(written?.trimmed[id]).toBeGreaterThanOrEqual(savedAt);
      expect(written?.conversations[id]).toBeUndefined();
    }

    // The trimmed markers must survive a merge against a disk state — or
    // another tab — that still holds the excess conversations.
    const trimmed = {
      ...emptyStore(),
      conversations: { conv_current: conversation('conv_current', Date.now()) },
      trimmed: Object.fromEntries(result.trimmedIds.map(id => [id, Date.now()])),
    };
    const resurrected = {
      ...emptyStore(),
      conversations: Object.fromEntries(result.trimmedIds.map(id => [id, conversation(id, 999)])),
    };
    const merged = mergeStores(trimmed, resurrected);
    for (const id of result.trimmedIds) {
      expect(merged.conversations[id]).toBeUndefined();
    }
  });

  it('persists trim markers so a tab that never trimmed cannot merge the excess back', () => {
    const keys = storageKeys('42');
    const conversations: Record<string, Conversation> = {};
    for (let index = 0; index < 52; index += 1) {
      const id = `conv_${String(index).padStart(2, '0')}`;
      conversations[id] = conversation(id, 1_000 + index);
    }
    const result = saveStore('42', { ...emptyStore(), conversations }, 'conv_51');
    expect(result.trimmedIds).toEqual(['conv_00', 'conv_01']);

    // A second tab holding the same untrimmed map re-reads disk before its own
    // write, so the persisted tombstones — not its stale excess — decide.
    const stale = saveStore('42', { ...emptyStore(), conversations }, 'conv_51');
    expect(stale.trimmedIds).toEqual([]);

    const persisted = parseStore(storage.getItem(keys.store));
    expect(Object.keys(persisted?.conversations ?? {})).toHaveLength(50);
    expect(persisted?.conversations.conv_00).toBeUndefined();
    expect(persisted?.conversations.conv_01).toBeUndefined();
  });

  it('reuses cached on-disk snapshot when unchanged and merges when another tab writes', () => {
    const keys = storageKeys('42');
    const store: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_a: conversation('conv_a', 1_000) },
    };
    saveStore('42', store, 'conv_a');

    const parseSpy = vi.spyOn(JSON, 'parse');
    // Disk is unchanged since our last save: saveStore should reuse its cached
    // parsed snapshot instead of re-parsing the entire JSON envelope.
    const nextStore: ChatStoreV5 = {
      ...store,
      conversations: {
        ...store.conversations,
        conv_a: { ...store.conversations.conv_a, draft: 'hello', draftUpdatedAt: 2_000 },
      },
    };
    saveStore('42', nextStore, 'conv_a');
    expect(parseSpy).not.toHaveBeenCalled();

    // Simulate another tab modifying localStorage directly: cache must miss and merge.
    const peerStore: ChatStoreV5 = {
      ...emptyStore(),
      conversations: { conv_b: conversation('conv_b', 3_000) },
    };
    storage.setItem(keys.store, serializeStore(peerStore));
    const merged = saveStore('42', nextStore, 'conv_a');
    expect(parseSpy).toHaveBeenCalledTimes(1);
    expect(merged.store.conversations.conv_a?.draft).toBe('hello');
    expect(merged.store.conversations.conv_b?.id).toBe('conv_b');
    parseSpy.mockRestore();
  });

  it('a tab with no active row can clear a deleted ID but preserves a valid selection in a peer', () => {
    const keys = storageKeys('42');
    storage.setItem(keys.current, 'conv_deleted');
    saveStore('42', emptyStore(), 'conv_composer');
    expect(storage.getItem(keys.current)).toBeNull();
    saveStore('42', { ...emptyStore(), conversations: { conv_real: conversation('conv_real', 100) } }, 'conv_real');
    saveStore('42', emptyStore(), 'conv_composer');
    expect(storage.getItem(keys.current)).toBe('conv_real');
  });

  it('saveCurrentConversationId updates only the current pointer key', () => {
    const keys = storageKeys('42');
    const setItemSpy = vi.spyOn(storage, 'setItem');
    expect(saveCurrentConversationId('42', 'conv_next')).toBe(true);
    expect(storage.getItem(keys.current)).toBe('conv_next');
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(setItemSpy).toHaveBeenCalledWith(keys.current, 'conv_next');

    // No-op when already equal.
    expect(saveCurrentConversationId('42', 'conv_next')).toBe(true);
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    setItemSpy.mockRestore();
  });
});
