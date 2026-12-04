import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import pkg from '../package.json';

let dir: string;
function git(...args: string[]) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}
function build() {
  execFileSync(
    process.execPath,
    [resolve('node_modules/vite/bin/vite.js'), 'build'],
    { cwd: dir, stdio: 'pipe' }
  );
}
function cli(...args: string[]) {
  return execFileSync(
    process.execPath,
    [join(dir, 'dist/bin/forgemap.mjs'), ...args],
    { cwd: dir, encoding: 'utf8' }
  ).trim();
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forgemap-build-'));
  for (const file of ['package.json', 'vite.config.ts'])
    await copyFile(file, join(dir, file));
  for (const path of ['src', 'node_modules'])
    await symlink(resolve(path), join(dir, path), 'junction');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it('stamps only a commit tagged for this release as the manifest version', () => {
  git('init', '-q');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'first',
    '--allow-empty'
  );
  git('tag', 'v0.0.1');
  build();
  const version = cli('--version');
  expect(version).toBe(
    `${pkg.version}-dev.1+${git('rev-parse', '--short', 'HEAD')}`
  );
  expect(JSON.parse(cli('info', '--json')).version).toBe(version);
  const check = spawnSync(
    process.execPath,
    [join(dir, 'dist/bin/forgemap.mjs'), 'self-update', '--check', '--json'],
    { cwd: dir, encoding: 'utf8' }
  );
  expect(check.status).toBe(1);
  expect(JSON.parse(check.stdout)).toMatchObject({
    current: version,
    latest: null,
    outdated: null,
    command: null,
    error: null,
    blocked: expect.stringMatching(/dev build.*git/i)
  });
  git('tag', 'v' + pkg.version);
  build();
  expect(cli('--version')).toBe(pkg.version);
}, 20_000);
it('falls back to the manifest in a source archive', () => {
  build();
  expect(cli('--version')).toBe(pkg.version);
});
