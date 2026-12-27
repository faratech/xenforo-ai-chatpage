// Operates on a projection of the existing, deduplicated event table.
// Never select identity hashes, correlation keys, messages or feedback text.
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values: { release, days, sql } } = parseArgs({ options: {
  release: { type: 'string' },
  days: { type: 'string', default: '7' },
  sql: { type: 'boolean' },
} });
if (!/^chatpage-[a-f0-9]{20}$/.test(release ?? '') || !/^\d{1,3}$/.test(days) || +days < 1 || +days > 365) {
  throw new Error('Specify --release chatpage-<20 lowercase hex characters> and optionally --days 1..365.');
}

if (sql) {
  console.log(`SELECT event_name, COALESCE(outcome, ''), duration_ms, metric_value
FROM openai_chatpage_events
WHERE surface = 'chatpage' AND release_id = '${release}'
  AND created_at_ms >= (UNIX_TIMESTAMP() - ${days} * 86400) * 1000
  AND created_at_ms < UNIX_TIMESTAMP() * 1000
  AND (event_name IN ('chat_completed','chat_first_frame','chat_failed','chat_stopped')
    OR (event_name='chat_send_started' AND outcome IN ('quoted_send','described_send'))
    OR (event_name='message_feedback' AND outcome IN ('resolved','unresolved','prompt_shown','describe','branch')));`);
} else {
  const frames = [], completions = [];
  const followUps = { prompt_shown: 0, describe: 0, branch: 0, quoted_send: 0, described_send: 0 };
  const votes = { resolved: { count: 0, frames: [], completions: [] }, unresolved: { count: 0, frames: [], completions: [] } };
  let completed = 0, stopped = 0, failed = 0;
  const add = (samples, value, scale = 1) => {
    if (value === 'NULL' || value === '\\N' || value === '') return;
    const ms = Math.round(Number(value) * scale);
    if (!Number.isFinite(ms) || ms < 0 || ms > 600000) throw new Error('Invalid timing value.');
    samples.push(ms);
  };
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line) continue;
    const cells = line.split('\t');
    if (cells.length !== 4) throw new Error('Expected four tab-separated columns from --sql.');
    const [event, outcome, duration, value] = cells;
    if (event === 'chat_first_frame') add(frames, duration);
    else if (event === 'chat_completed') { completed++; add(completions, duration); }
    else if (event === 'chat_stopped') stopped++;
    else if (event === 'chat_failed') failed++;
    else if (event === 'chat_send_started' && (outcome === 'quoted_send' || outcome === 'described_send')) {
      followUps[outcome]++;
    }
    else if (event === 'message_feedback' && ['prompt_shown', 'describe', 'branch'].includes(outcome)) {
      followUps[outcome]++;
    }
    else if (event === 'message_feedback' && (outcome === 'resolved' || outcome === 'unresolved')) {
      const group = votes[outcome];
      group.count++;
      add(group.completions, duration);
      add(group.frames, value, 1000);
    }
  }
  const stats = samples => {
    samples.sort((a, b) => a - b);
    const p = percentile => samples[Math.ceil(samples.length * percentile) - 1] ?? null;
    return { n: samples.length, p50_ms: p(0.5), p95_ms: p(0.95) };
  };
  const group = ({ count, frames, completions }) => ({
    votes: count, first_visible: stats(frames), completion: stats(completions),
    missing_visible_timing: count - frames.length,
  });
  const responses = votes.resolved.count + votes.unresolved.count;
  console.log(JSON.stringify({
    release, days: +days, completed, stopped, failed,
    follow_ups: followUps,
    votes_per_shown_prompt: followUps.prompt_shown ? responses / followUps.prompt_shown : null,
    first_visible: stats(frames), completion: stats(completions),
    resolved: group(votes.resolved), unresolved: group(votes.unresolved),
    resolved_share_of_votes: responses ? votes.resolved.count / responses : null,
    completed_minus_votes: completed - responses,
    note: 'Voluntary votes only. Counts are independent and can cross the window boundary. Exposure can be missing. Missing votes are unknown.',
  }, null, 2));
}
