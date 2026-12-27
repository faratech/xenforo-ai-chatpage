import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTrials, loadCorpus } from '../evaluate-chat-retrieval.mjs';

const corpus = await loadCorpus();
const setup = {
  requestedModel: 'test-model', servedModel: 'test-version',
  promptSha256: 'c'.repeat(64), toolsSha256: 'd'.repeat(64),
  settingsSha256: 'e'.repeat(64), cacheSha256: 'f'.repeat(64),
};
const trial = (profile, repeats = 1) => ({
  version: 1, profile, build: 'synthetic', corpusSha256: corpus.sha256, setup,
  fileResults: profile === 'file6' ? 6 : 12,
  webContext: profile === 'web-medium' ? 'medium' : 'high',
  observations: Array.from({ length: repeats }, (_, round) => corpus.cases.map(c => ({
    id: c.id, round, status: 'complete', reviewed: true, resolved: true,
    evidence: c.requiredEvidence, sources: c.minSources, accurateSources: c.minSources,
    requestedSearchPerformed: c.searchRequired, duplicateActions: 0, unapprovedActions: 0,
    costMicros: 100, inputTokens: 200, cachedTokens: 100,
    firstTextMs: profile === 'control' ? 4100 : 3000, firstFrameMs: profile === 'control' ? 4120 : 3020,
  }))).flat(),
});

test('retrieval trials include supplemental tasks and keep thin cohorts visible', () => {
  assert.equal(corpus.cases.length, 45);
  assert.equal(new Set(corpus.cases.map(c => c.id)).size, 45);
  assert.equal(corpus.cases.filter(c => c.group === 'comparison').length, 5);
  for (const profile of ['file6', 'web-medium']) {
    const small = compareTrials(corpus, trial('control'), trial(profile));
    assert.ok(small.blockers.includes('sample'));
    assert.equal(small.groups['direct'].candidate.sources, 0);
    assert.equal(small.groups['multisource'].thin, true);
    const full = compareTrials(corpus, trial('control', 5), trial(profile, 5));
    assert.deepEqual(full.blockers, []);
    assert.equal(full.pairs, 225);
    assert.equal(full.candidate.costPerSuccessMicros, 100);
    assert.equal(full.candidate.cachedShare, .5);
    assert.equal(full.candidate.firstFrame.p95, 3020);
    assert.equal(full.deploymentAuthorized, false);
  }
});

test('reject incomparable configurations, missing reviews and unpaired observations', () => {
  for (const mutate of [
    t => { t.setup = { ...setup, servedModel: 'different' }; },
    t => { t.setup = { ...setup, cacheSha256: 'a'.repeat(64) }; },
    t => { t.webContext = 'medium'; },
    t => { t.observations.pop(); },
    t => { t.observations[0].reviewed = false; },
    t => { t.observations[0].costMicros = -1; },
    t => { t.observations.push(t.observations[0]); },
    t => { t.observations[0].firstFrameMs = 54; },
    t => { t.corpusSha256 = 'unused'; },
  ]) {
    const t = trial('file6');
    mutate(t);
    assert.throws(() => compareTrials(corpus, trial('control'), t));
  }
});

test('a faster but less useful answer cannot hide misses, interruptions, actions or costs', () => {
  const t = trial('file6', 5);
  Object.assign(t.observations[0], { resolved: false, status: 'interrupted', firstTextMs: null, firstFrameMs: null });
  Object.assign(t.observations[1], { evidence: [], duplicateActions: 1, accurateSources: 0, unapprovedActions: 1 });
  t.observations.find(c => c.id.startsWith('repeat-')).requestedSearchPerformed = false;
  const report = compareTrials(corpus, trial('control', 5), t);
  for (const reason of ['resolution', 'evidence', 'sources', 'interruptions', 'actions', 'cost', 'required_search']) {
    assert.ok(report.blockers.includes(reason), reason);
  }
  assert.equal(report.candidate.totalCostMicros, 22500);
  assert.ok(report.candidate.costPerSuccessMicros > 100);
  assert.equal(report.candidate.firstText.n, 222);
  assert.equal(report.candidate.successes, 222);
});

test('slower tails and subgroups cannot be concealed by a faster overall median', () => {
  const t = trial('web-medium', 5);
  for (const c of t.observations.filter(c => c.id.startsWith('direct-'))) {
    c.firstTextMs = 9700;
    c.firstFrameMs = 10100;
  }
  const report = compareTrials(corpus, trial('control', 5), t);
  assert.ok(report.blockers.includes('latency'));
  assert.ok(report.groups.direct.candidate.firstFrame.median > report.groups.direct.control.firstFrame.median);
});
