import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHAT_CAPABILITIES, normalizeCapabilities,
  normalizeEvidence, normalizeLineage, normalizeResponseDetails, normalizeTurnContext,
} from '../services/supportContracts';

describe('public support presentation contracts', () => {
  it.each(['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'https://user:secret@example.com/docs', 'file:///etc/passwd'])('omits unsafe evidence links: %s', url => {
    const evidence = normalizeEvidence([{ id: 'ev_1', kind: 'web', title: 'Source', url }]);
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).not.toHaveProperty('url');
  });

  it('copies only bounded public evidence fields and leaves unavailable metadata absent', () => {
    const evidence = normalizeEvidence([{ id: 'ev_1', kind: 'microsoft', title: 'Docs', url: 'https://learn.microsoft.com/windows', raw_result: 'private', arguments: 'private' }]);
    expect(evidence).toEqual([{ id: 'ev_1', kind: 'microsoft', title: 'Docs', url: 'https://learn.microsoft.com/windows' }]);
    expect(normalizeEvidence(Array.from({ length: 80 }, (_, index) => ({ id: `ev_${index}`, kind: 'web', title: 'Source' })))).toHaveLength(20);
  });

  it('validates diagnostic line bounds without inventing locations', () => {
    expect(normalizeEvidence([{ id: 'diag_1', kind: 'diagnostic', title: 'reviewed.log', line_start: 8, line_end: 12 }])[0]).toMatchObject({ line_start: 8, line_end: 12 });
    expect(normalizeEvidence([{ id: 'diag_1', kind: 'diagnostic', title: 'reviewed.log', line_start: -1, line_end: -5 }])[0]).not.toHaveProperty('line_start');
    expect(normalizeEvidence([{ id: 'diag_1', kind: 'diagnostic', title: 'reviewed.log', line_start: 8, line_end: 2 }])[0]).not.toHaveProperty('line_end');
  });

  it('fails closed on absent capabilities and cannot raise server limits beyond frontend rails', () => {
    expect(normalizeCapabilities(null)).toBe(DEFAULT_CHAT_CAPABILITIES);
    const result = normalizeCapabilities({ version: 1, features: { branches: true, diagnostics: 'true', guided_support: true }, limits: { max_attachments: 999, max_total_text_bytes: 64 } });
    expect(result.features).toEqual({ branches: true, diagnostics: false });
    expect(result.limits.max_attachments).toBe(4);
    expect(result.limits.max_total_text_bytes).toBe(64);
  });

  it('rejects incomplete branch lineage and the technical context of a reply', () => {
    expect(normalizeLineage({ parent_conversation_id: 'conv_1', fork_message_id: 'message_1' })).toBeUndefined();
    expect(normalizeLineage({ parent_conversation_id: 'conv_1', fork_message_id: 'message_1', family_id: 'conv_1', raw: 'private' })).toEqual({ parent_conversation_id: 'conv_1', fork_message_id: 'message_1', family_id: 'conv_1' });
    expect(normalizeResponseDetails({ raw: 'private', context: { mode: 'chat', history_items: 2 } })).toBeUndefined();
  });
});

describe('transient answer context', () => {
  const handle = 'att_' + 'a'.repeat(32);
  const context = { mode: 'chat', recovery_used: true, history_items: 1, included_attachment_ids: [handle] };
  it.each([
    null, [], {}, { ...context, mode: 'support_case' }, { ...context, history_items: 21 },
    { ...context, recovery_used: 'yes' }, { ...context, history_truncated: 'true' },
    { ...context, included_attachment_ids: ['wrong'] },
    { ...context, included_attachment_ids: Array(5).fill(handle) },
  ])('ignores malformed or unsupported context %j', bad => {
    expect(normalizeTurnContext(bad)).toBeUndefined();
  });
  it('does not claim history was recovered when the server included no history', () => {
    expect(normalizeTurnContext({ ...context, history_items: 0 })?.recovered).toBe(false);
    expect(normalizeTurnContext({ ...context, recovery_used: false })?.recovered).toBe(false);
  });
});
