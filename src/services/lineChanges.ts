type Change = { kind: 'Added' | 'Removed' | 'Same'; number: number; text: string };

/** Compare literal lines, including whitespace, CRLF and the final newline.
 * Bound both the matrix and the number of DOM rows for large pastes. */
export function lineChanges(before: string, after: string): Change[] | undefined {
  if (before.length + after.length > 131072) return;
  const split = (s: string) => s.match(/[^\r\n]*(?:\r\n?|\n|$)/g)!.slice(0, -1);
  const a = split(before), b = split(after);
  if (a.length + b.length > 1600 || a.length * b.length > 300000) return;
  const width = b.length + 1;
  const common = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; --i) {
    for (let j = b.length - 1; j >= 0; --j) {
      const n = i * width + j;
      common[n] = a[i] === b[j] ? 1 + common[n + width + 1] : Math.max(common[n + width], common[n + 1]);
    }
  }
  const rows: Change[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const n = i * width + j;
    if (a[i] === b[j]) {
      rows.push({ kind: 'Same', text: a[i++], number: ++j });
    } else if (i < a.length && (j === b.length || common[n + width] >= common[n + 1])) {
      rows.push({ kind: 'Removed', text: a[i], number: ++i });
    } else {
      rows.push({ kind: 'Added', text: b[j], number: ++j });
    }
  }
  return rows;
}
