#!/usr/bin/env node
/** Offline only. Consume paired, reviewed measurements, never run a tool or a model. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { validateCorpus } from './evaluate-support.mjs';

const read = async path => JSON.parse(await readFile(path, 'utf8'));
const digest = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const nonempty = value => typeof value === 'string' && !!value.trim();
const count = value => Number.isSafeInteger(value) && value >= 0;
const treatments = { control: [12, 'high'], file6: [6, 'high'], 'web-medium': [12, 'medium'] };
const dimensions = ['direct', 'repeat', 'multisource', 'file', 'support', 'comparison'];

export async function loadCorpus() {
  const fixed = await read(new URL('../tests/fixtures/windows-support-cases.json', import.meta.url));
  validateCorpus(fixed);
  const extra = await read(new URL('../tests/fixtures/chat-retrieval-cases.json', import.meta.url));
  assert(extra.version === 1 && extra.synthetic === true && extra.cases.length === 15);
  const cases = [
    ...fixed.cases.map(c => ({ ...c, group: 'support', minSources: 1,
      evidence: c.reviewed_evidence, searchRequired: false })),
    ...extra.cases,
  ];
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
  for (const group of dimensions) assert(cases.some(c => c.group === group));
  for (const c of cases) {
    assert(nonempty(c.id) && nonempty(c.prompt) && dimensions.includes(c.group));
    assert(c.golden || nonempty(c.rubric));
    assert(count(c.minSources) && typeof c.searchRequired === 'boolean');
    assert(c.group !== 'multisource' || c.minSources >= 2);
    if (c.group === 'comparison') {
      assert(c.searchRequired && c.minSources >= 1);
      for (const source of ['microsoft','forum']) assert(c.evidence.some(e => e.id.startsWith(source + '-')));
    }
    assert(c.group !== 'repeat' || c.searchRequired);
    c.requiredEvidence = c.evidence.map(e => {
      assert(nonempty(e.id) && nonempty(e.content));
      return e.id;
    });
    assert.equal(new Set(c.requiredEvidence).size, c.requiredEvidence.length);
    assert(c.group === 'direct' || c.requiredEvidence.length > 0);
  }
  return { cases, sha256: digest(cases) };
}

function validate(corpus, capture) {
  assert(capture.version === 1 && nonempty(capture.build) && capture.corpusSha256 === corpus.sha256);
  assert(Object.hasOwn(treatments, capture.profile));
  assert.deepEqual([capture.fileResults, capture.webContext], treatments[capture.profile]);
  assert(nonempty(capture.setup.requestedModel) && nonempty(capture.setup.servedModel));
  for (const name of ['promptSha256', 'toolsSha256', 'settingsSha256', 'cacheSha256']) {
    assert(/^[a-f0-9]{64}$/.test(capture.setup[name]), 'Missing frozen configuration digest');
  }
  const cases = new Map(corpus.cases.map(c => [c.id, c]));
  const observations = new Map();
  const rounds = new Set();
  for (const row of capture.observations) {
    const c = cases.get(row.id);
    assert(c && count(row.round) && row.reviewed === true, 'Unknown case or missing review');
    const key = row.id + ':' + row.round;
    assert(!observations.has(key), 'Duplicate observation');
    rounds.add(row.round);
    assert(['complete', 'interrupted', 'failed', 'refused', 'timeout', 'stopped'].includes(row.status));
    assert(typeof row.resolved === 'boolean' && typeof row.requestedSearchPerformed === 'boolean');
    assert(Array.isArray(row.evidence) && row.evidence.every(id => c.requiredEvidence.includes(id)));
    for (const metric of ['sources', 'accurateSources', 'unapprovedActions', 'duplicateActions',
      'inputTokens', 'cachedTokens', 'costMicros']) assert(count(row[metric]), 'Invalid metric ' + metric);
    assert(row.cachedTokens <= row.inputTokens && row.accurateSources <= row.sources);
    assert((row.status !== 'complete' && row.firstTextMs === null && row.firstFrameMs === null)
      || (count(row.firstTextMs) && count(row.firstFrameMs) && row.firstFrameMs >= row.firstTextMs));
    const missing = c.requiredEvidence.some(id => !row.evidence.includes(id));
    const unsupported = row.sources < c.minSources || row.accurateSources < row.sources;
    const skipped = c.searchRequired && !row.requestedSearchPerformed;
    const success = row.status === 'complete' && row.resolved && !missing && !unsupported && !skipped
      && !row.unapprovedActions && !row.duplicateActions;
    observations.set(key, { ...row, group: c.group, missing, unsupported, skipped, success });
  }
  assert(rounds.size && observations.size === rounds.size * cases.size, 'Every round needs all cases, including failures');
  return observations;
}

function latency(times) {
  const n = times.length;
  if (!n) return { n, median: null, p95: null };
  times.sort((a, b) => a - b);
  return { n, median: (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2,
    p95: times[Math.ceil(n * .95) - 1] };
}

function score(rows) {
  const sum = field => rows.reduce((n, r) => n + Number(r[field]), 0);
  const passed = rows.filter(r => r.success);
  const total = sum('costMicros');
  assert(count(total), 'Total cost must be representable in integer microdollars');
  const sources = sum('sources');
  const input = sum('inputTokens');
  return {
    n: rows.length, successes: passed.length, resolved: rows.filter(r => r.status === 'complete' && r.resolved).length,
    sources, sourceAccuracy: sources ? sum('accurateSources') / sources : null, unsupported: sum('unsupported'),
    missingEvidence: sum('missing'), skipped: sum('skipped'), duplicateActions: sum('duplicateActions'),
    unapprovedActions: sum('unapprovedActions'), interruptions: rows.filter(r => r.status !== 'complete').length,
    totalCostMicros: total, costPerSuccessMicros: passed.length ? total / passed.length : null,
    inputTokens: input, cachedShare: input ? sum('cachedTokens') / input : null,
    firstText: latency(passed.map(r => r.firstTextMs)), firstFrame: latency(passed.map(r => r.firstFrameMs)),
  };
}

export function compareTrials(corpus, baseline, treatment) {
  assert(baseline.profile === 'control' && treatment.profile !== 'control');
  assert.deepEqual(baseline.setup, treatment.setup, 'Model, prompt, tools, settings and cache must match');
  const a = validate(corpus, baseline);
  const b = validate(corpus, treatment);
  assert(a.size === b.size && [...a.keys()].every(key => b.has(key)), 'Pair by case and round');
  const blockers = new Set();
  const compare = (control, candidate) => {
    if (candidate.resolved < control.resolved || candidate.successes < control.successes) blockers.add('resolution');
    if (candidate.missingEvidence > control.missingEvidence) blockers.add('evidence');
    if (candidate.unsupported > control.unsupported || (control.sourceAccuracy !== null
      && (candidate.sourceAccuracy ?? 0) < control.sourceAccuracy)) blockers.add('sources');
    if (candidate.interruptions > control.interruptions) blockers.add('interruptions');
    if (candidate.unapprovedActions || control.unapprovedActions || candidate.duplicateActions > control.duplicateActions) blockers.add('actions');
    if (candidate.skipped || control.skipped) blockers.add('required_search');
    if (!candidate.successes || !control.successes || candidate.costPerSuccessMicros > control.costPerSuccessMicros) blockers.add('cost');
    if (['firstText', 'firstFrame'].some(k => !candidate[k].n || candidate[k].median > control[k].median
      || candidate[k].p95 > control[k].p95)) blockers.add('latency');
    return { control, candidate, thin: control.n < 200 || Math.min(control.successes, candidate.successes) < 200 };
  };
  const rows = map => [...map.values()];
  const result = compare(score(rows(a)), score(rows(b)));
  if (result.thin) blockers.add('sample');
  if (result.candidate.firstFrame.median > 3200 || result.candidate.firstFrame.p95 > 8500) blockers.add('stretch_target');
  const groups = Object.fromEntries(dimensions.map(group => [group, compare(
    score(rows(a).filter(r => r.group === group)), score(rows(b).filter(r => r.group === group)),
  )]));
  return { pairs: a.size, profile: treatment.profile, ...result, groups, blockers: [...blockers],
    deploymentAuthorized: false };
}

async function main() {
  const { values } = parseArgs({ options: {
    control: { type: 'string' }, candidate: { type: 'string' }, cases: { type: 'boolean' },
  } });
  const corpus = await loadCorpus();
  assert(!!values.control === !!values.candidate, 'Provide both --control and --candidate');
  const report = values.control
    ? compareTrials(corpus, await read(values.control), await read(values.candidate))
    : values.cases ? corpus : {
      mode: 'offline-corpus-validation', cases: corpus.cases.length, corpusSha256: corpus.sha256,
      groups: Object.fromEntries(dimensions.map(g => [g, corpus.cases.filter(c => c.group === g).length])),
      treatments, compared: 0, deploymentAuthorized: false,
    };
  console.log(JSON.stringify(report, null, 2));
  if (report.blockers?.length) process.exitCode = 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    // Never echo a malformed capture, configuration secrets or model output.
    console.error('Invalid offline retrieval comparison. Check the paired capture format and frozen settings.');
    process.exitCode = 1;
  });
}
