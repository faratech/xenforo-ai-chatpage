import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The forum owns a single external module. This deliberately accepts only
 * the narrow tag grammar produced by the source and compiled templates. */
export function chatModuleEntry(source, origin = 'https://windowsforum.com') {
  const tags = (source.replace(/<!--[\s\S]*?-->/g, '').match(/<script\b[^>]*>/gi) ?? [])
    .filter(tag => tag.includes('/chatpage/static/js/main.js'));
  if (tags.length !== 1) throw new Error('Expected one chat module entry');
  const attrs = new Map();
  const tag = tags[0].slice(7, -1).trimEnd();
  const attribute = /\s+([a-z][a-z0-9-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/iy;
  while (attribute.lastIndex < tag.length) {
    const part = attribute.exec(tag);
    const name = part?.[1].toLowerCase();
    if (!part || attrs.has(name) || !['src', 'type', 'async', 'crossorigin', 'data-cfasync'].includes(name)) {
      throw new Error('Unexpected attribute on the chat entry');
    }
    attrs.set(name, part[2] ?? part[3] ?? '');
  }
  if (attrs.get('type') !== 'module' || attrs.get('src') !== origin + '/chatpage/static/js/main.js?v=2'
    || !['', 'anonymous'].includes(attrs.get('crossorigin') ?? '')
    || !['', 'async'].includes(attrs.get('async') ?? '')
    || (attrs.has('data-cfasync') && attrs.get('data-cfasync') !== 'false')) {
    throw new Error('Invalid chat module URL, type or credentials');
  }
  return { async: attrs.has('async'), tag: tags[0] };
}

export function validateManagedPreloads(source, origin = 'https://windowsforum.com') {
  const blocks = source.match(/<xf:head option="wfChatModulePreloads">[\s\S]*?<\/xf:head>/g) ?? [];
  if (blocks.length > 1) throw new Error('Multiple preload blocks; expected one.');
  if (source.replace(blocks[0] ?? '', '').includes('wfChatModulePreloads')) throw new Error('Malformed preload block');
  if (!blocks.length) return undefined;
  const lines = blocks[0].split(/\r?\n/);
  if (lines.length < 3 || lines.shift() !== '<xf:head option="wfChatModulePreloads">' || lines.pop() !== '</xf:head>') {
    throw new Error('Unexpected chat preload delimiter');
  }
  for (const line of lines) {
    const link = line.match(/^<link rel="modulepreload" crossorigin href="([^"]+)\/chatpage\/static\/js\/[\w-]+-[\w-]{8,}\.chunk\.js" \/>$/);
    if (!link || link[1] !== origin) throw new Error('Unexpected content inside managed chat preloads');
  }
  return blocks[0];
}

// Only mirror the generated graph. The standalone head also describes the
// controls requested early only on the forum. The stable Vite entry must
// identify every script, including these optional host hints.
export function embeddedPreloads(root) {
  const index = readFileSync(join(root, 'index.html'), 'utf8');
  const main = readFileSync(join(root, 'static/js/main.js'), 'utf8');
  const graph = new Set(Array.from(main.matchAll(/"static\/js\/([\w-]+\.chunk\.js)"/g), match => match[1]));
  const files = new Set();
  for (const tag of index.match(/<(?:link\b[^>]*\bmodulepreload\b|meta\b[^>]*\bwf-chat-embedded-module\b)[^>]*>/gi) ?? []) {
    const match = tag.match(/^<link rel="modulepreload" crossorigin href="\/chatpage\/static\/js\/([\w-]+-[\w-]{8,}\.chunk\.js)"\s*\/?>$/)
      ?? tag.match(/^<meta name="wf-chat-embedded-module" content="\/chatpage\/static\/js\/((?:chatPanels|panels)-[\w-]{8,}\.chunk\.js)"\s*\/?>$/);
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
