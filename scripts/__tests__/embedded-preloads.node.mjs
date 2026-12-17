import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chatModuleEntry, embeddedPreloads, validateManagedPreloads } from '../embedded-preloads.mjs';

test('forum entry checks accept async and legacy markup but reject duplicates, wrong origins and unsafe attributes', () => {
  const src = 'https://windowsforum.com/chatpage/static/js/main.js?v=2';
  const legacy = '<script type="module" src="' + src + '"></script>';
  const modern = '<script src="' + src + '" async crossorigin="anonymous" type="module"></script>';
  assert.equal(chatModuleEntry(legacy).async, false);
  assert.equal(chatModuleEntry(modern).async, true);
  assert.equal(chatModuleEntry(modern.replace('async ', "async='async' ")).async, true);
  for (const invalid of [
    modern + legacy, '<!--' + modern + '-->', modern.replace('v=2', 'v=3'),
    modern.replace('windowsforum.com', 'other.invalid'), modern.replace('async', 'async async'),
    modern.replace('anonymous', 'use-credentials'), modern.replace('async', 'defer'),
    modern.replace('module', 'text/javascript'), modern.replace('async', 'onload="other()"'),
  ]) assert.throws(() => chatModuleEntry(invalid));
});

test('replace only generated links inside the managed head option', () => {
  const line = '<link rel="modulepreload" crossorigin href="https://windowsforum.com/chatpage/static/js/app-OLDBUILD.chunk.js" />';
  const group = '<xf:head option="wfChatModulePreloads">\n' + line + '\n</xf:head>';
  assert.equal(validateManagedPreloads(group), group);
  assert.equal(validateManagedPreloads('<!-- ordinary template -->'), undefined);
  for (const invalid of [group + group, group + '\n<xf:head option="wfChatModulePreloads">', group.replace('</xf:head>', ''),
    group.replace(line, line + '\n<!-- manual change -->'), group.replace('crossorigin', 'data-extra'),
    group.replace('windowsforum.com', 'another.invalid')]) assert.throws(() => validateManagedPreloads(invalid));
});

const files = ['app-Abcd12_-', 'ChatWindow-12345678', 'vendor-abcdefgh'].map(file => file + '.chunk.js');
const links = files.map(file => '<link rel="modulepreload" crossorigin href="/chatpage/static/js/' + file + '">');
const release = t => {
  const root = mkdtempSync(join(tmpdir(), 'chat-preloads-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const js = join(root, 'static/js');
  mkdirSync(js, { recursive: true });
  for (const file of files) writeFileSync(join(js, file), 'export {};');
  writeFileSync(join(js, 'main.js'), 'const files=' + JSON.stringify(files.map(file => 'static/js/' + file)) + ';');
  const render = tags => {
    writeFileSync(join(root, 'index.html'), '<head>' + tags.join('\n') + '</head>');
    return embeddedPreloads(root);
  };
  return { js, render };
};

test('mirror the complete graph in index order once, ignoring unrelated tags', t => {
  const { render } = release(t);
  assert.deepEqual(render(['<link rel="stylesheet" href="/chatpage/static/css/main.css?v=2">', ...links, links[0]]),
    files.map(file => '/chatpage/static/js/' + file));
});

test('forum-only controls must match the same complete, hashed graph and exist on disk', t => {
  const { render, js } = release(t);
  const controls = ['chatPanels-abcdefgh.chunk.js', 'panels-12345678.chunk.js'];
  const all = [...files, ...controls];
  const markers = controls.map(file => '<meta name="wf-chat-embedded-module" content="/chatpage/static/js/' + file + '">');
  for (const file of controls) writeFileSync(join(js, file), 'export {};');
  assert.deepEqual(render([...links, ...markers]), []);
  writeFileSync(join(js, 'main.js'), 'const graph=' + JSON.stringify(all.map(file => 'static/js/' + file)) + ';');
  assert.deepEqual(render([...links, ...markers]), all.map(file => '/chatpage/static/js/' + file));
  assert.deepEqual(render([...links, markers[0]]), []);
  for (const wrong of [markers[0].replace('chatPanels-', 'other-'),
    markers[0].replace('/chatpage/', 'https://other.invalid/chatpage/'),
    markers[0].replace('content=', 'nonce="x" content=')]) {
    assert.deepEqual(render([...links, ...markers, wrong]), []);
  }
  rmSync(join(js, controls[0]));
  assert.deepEqual(render([...links, ...markers]), []);
});

test('omit hints for old, incomplete, stale, foreign or non-anonymous HTML', t => {
  const { render, js } = release(t);
  assert.deepEqual(render([]), []);
  assert.deepEqual(render(links.slice(0, 2)), []);
  for (const tag of [
    links[1].replace('/chatpage/', 'https://other.invalid/chatpage/'),
    links[1].replace('crossorigin', 'crossorigin="use-credentials"'),
    links[1].replace('static/js/', 'static/js/../'),
    links[1].replace('chunk.js', 'chunk.js?other'),
  ]) assert.deepEqual(render([...links, tag]), []);
  writeFileSync(join(js, 'main.js'), 'const files=["static/js/app-old12345.chunk.js"];');
  assert.deepEqual(render(links), []);
});

test('reject a missing asset and a symlink even when its name matches the entry', t => {
  const { render, js } = release(t);
  const missing = join(js, files[2]);
  rmSync(missing);
  assert.deepEqual(render(links), []);
  symlinkSync(files[0], missing);
  assert.deepEqual(render(links), []);
});
