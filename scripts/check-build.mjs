// Independent checks on a successful build. Always collect browser and
// sandbox results, even when the bundle size or another check fails.
import { spawnSync } from 'node:child_process';

const checks = ['verify:dist', 'test:browser'];
if (process.argv.includes('--operator')) checks.push('test:release');
const failed = [];
for (const check of checks) {
  const result = spawnSync('npm', ['run', check], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(check + ' interrupted by ' + result.signal);
  if (result.status !== 0) failed.push(check);
}
if (failed.length) {
  console.error('Build checks failed in ' + failed.join(', '));
  process.exitCode = 1;
}
