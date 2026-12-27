import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const run = (input, args = []) => spawnSync(process.execPath, [
  fileURLToPath(new URL('../report-chat-outcomes.mjs', import.meta.url)),
  '--release', 'chatpage-0123456789abcdef0123', ...args,
], { input, encoding: 'utf8' });

test('the projection has no identity, turn key or text and is limited to one build', () => {
  const { status, stdout } = run('', ['--sql', '--days', '2']);
  assert.equal(status, 0);
  assert.match(stdout, /^SELECT event_name, COALESCE\(outcome, ''\), duration_ms, metric_value/);
  assert.match(stdout, /release_id = 'chatpage-0123456789abcdef0123'/);
  assert.match(stdout, /2 \* 86400/);
  assert.doesNotMatch(stdout, /actor|user_id|event_key|turn_id|reason|title|message_id/);
  assert.notEqual(run('', ['--sql', '--days', '-1']).status, 0);
  assert.notEqual(run('', ['--sql', '--release', 'bad']).status, 0);
});

test('explicit outcomes are distinct from ratings, timing samples and nonresponse', () => {
  const { status, stdout } = run([
    'chat_completed\tsend\t5000\t2.1000',
    'chat_completed\tsend\t1700\tNULL',
    'chat_completed\tsend\t4000\tNULL',
    'chat_first_frame\tsend\t2100\tNULL',
    'chat_failed\ttimeout\t1900\tNULL',
    'chat_stopped\tmanual\t1400\tNULL',
    'message_feedback\tresolved\t5000\t2.1000',
    'message_feedback\tunresolved\t1700\tNULL',
    'message_feedback\tup\tNULL\tNULL',
    'message_feedback\tdown\tNULL\tNULL',
  ].join('\n'));
  assert.equal(status, 0);
  const report = JSON.parse(stdout);
  assert.equal(report.completed, 3);
  assert.equal(report.stopped, 1);
  assert.equal(report.failed, 1);
  assert.equal(report.resolved_share_of_votes, 0.5);
  assert.equal(report.completed_minus_votes, 1);
  assert.equal(report.resolved.first_visible.p95_ms, 2100);
  assert.equal(report.unresolved.missing_visible_timing, 1);
  assert.equal(report.unresolved.first_visible.p50_ms, null);
  assert.equal(report.unresolved.completion.p50_ms, 1700);
  assert.equal(report.first_visible.n, 1);
  assert.equal(report.completion.p50_ms, 4000);
});

test('no votes yields no rate and malformed data is rejected without echoing it', () => {
  assert.equal(JSON.parse(run('chat_completed\tsend\t1500\tNULL').stdout).resolved_share_of_votes, null);
  const bad = run('chat_first_frame\tsend\tprivate-value\tNULL');
  assert.notEqual(bad.status, 0);
  assert.doesNotMatch(bad.stderr, /private-value/);
});

test('a displayed prompt, a choice and a subsequent send are distinct from votes', () => {
  const { stdout } = run([
    'message_feedback\tprompt_shown\tNULL\tNULL',
    'message_feedback\tprompt_shown\tNULL\tNULL',
    'message_feedback\tunresolved\t4100\t2.3000',
    'message_feedback\tdown\tNULL\tNULL',
    'message_feedback\tdescribe\tNULL\tNULL',
    'message_feedback\tbranch\tNULL\tNULL',
    'chat_send_started\tquoted_send\t5\t0',
    'chat_send_started\tdescribed_send\t10\t0',
  ].join('\n'));
  const result = JSON.parse(stdout);
  assert.deepEqual(result.follow_ups, { prompt_shown: 2, describe: 1, branch: 1, quoted_send: 1, described_send: 1 });
  assert.equal(result.votes_per_shown_prompt, 0.5);
  assert.equal(result.unresolved.votes, 1);
  assert.equal(result.resolved_share_of_votes, 0);
  assert.equal(JSON.parse(run('message_feedback\tresolved\t4000\tNULL').stdout).votes_per_shown_prompt, null);
});
