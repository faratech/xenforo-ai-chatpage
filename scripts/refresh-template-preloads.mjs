// Point the staged forum templates' modulepreload hints at the chunks of the
// release they ship with. The hints carry content hashes, so a template left
// over from an earlier build preloads files that no longer exist.
//
// usage: refresh-template-preloads.mjs <release-dir> <template-bundle-dir> [origin]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { embeddedPreloads } from './embedded-preloads.mjs';

const BLOCK = /<xf:head option="wfChatModulePreloads">[\s\S]*?<\/xf:head>/g;

const [release, bundle, origin = 'https://windowsforum.com'] = process.argv.slice(2);
if (!release || !bundle) {
  console.error('usage: refresh-template-preloads.mjs <release-dir> <template-bundle-dir> [origin]');
  process.exit(2);
}

const files = readdirSync(bundle, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name));
let refreshed = 0;
let hints;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const blocks = source.match(BLOCK) ?? [];
  // A template may legitimately carry no hints; two blocks are a bad edit.
  if (blocks.length === 0) continue;
  if (blocks.length > 1) throw new Error(`${file} has ${blocks.length} preload blocks; expected one.`);
  hints ??= embeddedPreloads(release);
  if (hints.length === 0) {
    throw new Error('The release has no verifiable startup graph, so its preload hints cannot be refreshed.');
  }
  const block = [
    '<xf:head option="wfChatModulePreloads">',
    ...hints.map(href => `<link rel="modulepreload" crossorigin href="${origin}${href}" />`),
    '</xf:head>',
  ].join('\n');
  if (block !== blocks[0]) writeFileSync(file, source.replace(BLOCK, () => block));
  refreshed += 1;
}
console.log(`Matched preload hints to this release in ${refreshed} of ${files.length} staged templates.`);
