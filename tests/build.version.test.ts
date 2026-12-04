import { execFile, execFileSync, spawnSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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

it('prints the cached update on stderr once a day after an eligible command', async () => {
  build();
  const cacheDir = join(dir, 'cache', 'forgemap');
  await mkdir(cacheDir, { recursive: true });
  const cacheFile = join(cacheDir, 'update-check.json');
  const now = Math.floor(Date.now() / 1000);
  await writeFile(
    cacheFile,
    JSON.stringify({
      source: 'npm',
      latest: '99.0.0',
      checkedAt: now,
      lastNotifiedAt: 0
    })
  );
  const tty = join(dir, 'tty.cjs');
  await writeFile(
    tty,
    "Object.defineProperty(process.stderr,'isTTY',{value:true});"
  );
  function run(...args: string[]) {
    return spawnSync(
      process.execPath,
      ['--require', tty, join(dir, 'dist/bin/forgemap.mjs'), ...args],
      {
        cwd: dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          CI: '',
          FORGEMAP_NO_UPDATE_CHECK: '',
          NO_UPDATE_NOTIFIER: '',
          npm_config_prefix: dir,
          XDG_CACHE_HOME: join(dir, 'cache')
        }
      }
    );
  }
  expect(run('info', '--json').stderr).not.toContain('is available');
  expect(run('completion', 'bash').stderr).not.toContain('is available');
  const first = run('info');
  expect(first.status).toBe(0);
  expect(first.stderr).toContain(
    `ℹ forgemap 99.0.0 is available (you have ${pkg.version}). Run npm install -g forgemap@latest\n`
  );
  expect(first.stdout).not.toContain('is available');
  expect(
    JSON.parse(await readFile(cacheFile, 'utf8')).lastNotifiedAt
  ).toBeGreaterThanOrEqual(now);
  expect(run('info').stderr).not.toContain('is available');
}, 20000);

it.each([true, false])(
  'reserves one detached refresh across concurrent CLI runs (offline=%s)',
  async (offline) => {
    build();
    const home = join(dir, 'cache');
    const cacheDir = join(home, 'forgemap');
    await mkdir(cacheDir, { recursive: true });
    const cache = join(cacheDir, 'update-check.json');
    const original = JSON.stringify({
      source: 'github',
      latest: '98.0.0',
      checkedAt: Math.floor(Date.now() / 1000),
      lastNotifiedAt: 0
    });
    await writeFile(cache, original);
    const preload = join(dir, 'refresh.cjs');
    const log = join(dir, 'requests');
    await writeFile(
      preload,
      `
    Object.defineProperty(process.stderr,'isTTY',{value:true});
    global.fetch = async (url) => {
      require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.argv[2],url])+'\\n');
      if (${offline}) throw new Error('offline');
      return Response.json({version:'99.0.0'});
    };
  `
    );
    const run = (...args: string[]) =>
      promisify(execFile)(
        process.execPath,
        [join(dir, 'dist/bin/forgemap.mjs'), ...args],
        {
          cwd: dir,
          env: {
            ...process.env,
            CI: '',
            FORGEMAP_NO_UPDATE_CHECK: '',
            NO_UPDATE_NOTIFIER: '',
            FORGEMAP_REGISTRY: 'https://example.test',
            npm_config_prefix: dir,
            XDG_CACHE_HOME: home,
            NODE_OPTIONS: '--require=' + preload
          }
        }
      );
    const callers = await Promise.all([
      run('info'),
      run('completion', 'bash'),
      run('info')
    ]);
    for (const caller of callers)
      expect(caller.stderr).not.toContain('98.0.0 is available');
    await vi.waitFor(
      async () => {
        expect((await readFile(log, 'utf8')).trim()).toBe(
          JSON.stringify([
            '__refresh-update-check',
            'https://example.test/forgemap/latest'
          ])
        );
        if (!offline)
          expect(JSON.parse(await readFile(cache, 'utf8'))).toMatchObject({
            source: 'npm',
            latest: '99.0.0',
            checkedAt: expect.any(Number),
            lastNotifiedAt: expect.any(Number)
          });
      },
      { timeout: 5000 }
    );
    if (offline) expect(await readFile(cache, 'utf8')).toBe(original);
    const attempt = join(cacheDir, 'update-check.attempt');
    const marker = await readFile(attempt, 'utf8');
    await run('completion', 'bash');
    expect(await readFile(attempt, 'utf8')).toBe(marker);
    expect((await readFile(log, 'utf8')).trim().split('\n')).toHaveLength(1);
  },
  20000
);
