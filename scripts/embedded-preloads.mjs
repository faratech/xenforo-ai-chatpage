import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Only mirror hints from the generated standalone build. The stable entry
// names every startup dependency in its Vite preload map. An older or mixed
// release without that graph can still start through main.js alone.
export function embeddedPreloads(root) {
  const index = readFileSync(join(root, 'index.html'), 'utf8');
  const main = readFileSync(join(root, 'static/js/main.js'), 'utf8');
  const graph = new Set(Array.from(main.matchAll(/"static\/js\/([\w-]+\.chunk\.js)"/g), match => match[1]));
  const files = new Set();
  for (const tag of index.match(/<link\b[^>]*\bmodulepreload\b[^>]*>/gi) ?? []) {
    const match = tag.match(/^<link rel="modulepreload" crossorigin href="\/chatpage\/static\/js\/([\w-]+-[\w-]{8,}\.chunk\.js)"\s*\/?>$/);
    if (!match) return [];
    const file = match[1];
    if (!graph.has(file)
      || !lstatSync(join(root, 'static/js', file), { throwIfNoEntry: false })?.isFile()) return [];
    files.add(file);
  }
  if (files.size !== graph.size) return [];
  const names = [...files];
  if (!names.some(file => file.startsWith('ChatWindow-')) || !names.some(file => file.startsWith('app-'))) return [];
  return names.map(file => '/chatpage/static/js/' + file);
}
