import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import consola from 'consola';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupCommand } from '../src/commands/cleanup.ts';
import { deleteCommand } from '../src/commands/delete.ts';
import { runCli } from './helpers/citty.ts';

describe('worktree deletion gates', () => {
  let root: string;
  let repo: string;
  let config: string;
  function git(cwd: string, ...args: string[]) {
    execFileSync('git', ['-C', cwd, ...args]);
  }
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'forgemap-worktrees-'));
    vi.stubEnv('XDG_CACHE_HOME', join(root, 'cache'));
    repo = join(root, 'forge', 'owner', 'repo');
    config = join(root, 'forgemap.config.ts');
    await writeFile(
      config,
      "export default {root:'.', defaultForge:'local', forges:{local:{type:'git',host:'example.com',dir:'forge'}}}"
    );
    await mkdir(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 'test@example.com');
    git(repo, 'config', 'user.name', 'Test');
    git(repo, 'config', 'commit.gpgsign', 'false');
    await writeFile(join(repo, 'file'), 'initial');
    git(repo, 'add', 'file');
    vi.stubEnv('GIT_COMMITTER_DATE', '2001-01-01T00:00:00Z');
    git(repo, 'commit', '-qm', 'init');
    git(root, 'init', '-q', '--bare', 'remote.git');
    git(repo, 'remote', 'add', 'origin', join(root, 'remote.git'));
    git(repo, 'push', '-qu', 'origin', 'main');
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = undefined;
    await rm(root, { recursive: true, force: true });
  });

  function remove(...flags: string[]) {
    return runCli(deleteCommand, [
      'owner/repo',
      '--config',
      config,
      '--yes',
      ...flags
    ]);
  }

  it('keeps dirty work in an ignored linked worktree', async () => {
    const linked = join(repo, '.trees', 'demo');
    await writeFile(join(repo, '.git/info/exclude'), '.trees/\n');
    git(repo, 'worktree', 'add', '-q', '--detach', linked);
    await writeFile(join(linked, 'file'), 'uncommitted');
    const result = await remove('--dry-run');
    expect(result.exit).toBe(1);
    expect(result.out).toContain(linked);
    await remove('--include-dirty');
    expect(existsSync(repo)).toBe(false);
  });

  it('requires separate permission to delete external worktrees and their changes', async () => {
    const linked = repo + '-external';
    git(repo, 'worktree', 'add', '-q', '--detach', linked);
    expect((await remove()).exit).toBe(1);
    expect(existsSync(linked)).toBe(true);
    await writeFile(join(linked, 'file'), 'dirty');
    expect((await remove('--include-worktrees')).exit).toBe(1);
    expect((await remove('--include-dirty')).exit).toBe(1);
    await remove('--dry-run', '--include-worktrees', '--include-dirty');
    expect(existsSync(linked)).toBe(true);
    await remove('--include-worktrees', '--include-dirty');
    expect(existsSync(linked)).toBe(false);
    expect(existsSync(repo)).toBe(false);
  });

  it.each(['main', 'linked'])(
    'protects an unpushed detached HEAD in the %s checkout',
    async (location) => {
      const path = location === 'main' ? repo : join(repo, '.trees/demo');
      if (location === 'main') git(repo, 'checkout', '-q', '--detach');
      else {
        await writeFile(join(repo, '.git/info/exclude'), '.trees/\n');
        git(repo, 'worktree', 'add', '-q', '--detach', path);
      }
      git(path, 'commit', '-qm', 'detached work', '--allow-empty');
      const result = await remove('--dry-run');
      expect(result.exit).toBe(1);
      expect(result.out).toContain(`detached HEAD in ${path}`);
      await remove('--include-unpushed');
      expect(existsSync(repo)).toBe(false);
    }
  );

  it('keeps an uninspectable worktree even with every override', async () => {
    const linked = join(root, 'missing');
    git(repo, 'worktree', 'add', '-q', '--detach', linked);
    await rm(linked, { recursive: true });
    const result = await remove(
      '--include-worktrees',
      '--include-dirty',
      '--include-unpushed',
      '--include-stashed'
    );
    expect(result.exit).toBe(1);
    expect(result.out).toContain(linked);
    expect(existsSync(repo)).toBe(true);
  });

  it.each([[], ['--reason', 'on a portable drive']])(
    'blocks locked external worktrees before confirmation',
    async (...reason) => {
      const first = join(root, 'a-clean');
      const locked = join(root, 'z-locked');
      for (const path of [first, locked])
        git(repo, 'worktree', 'add', '-q', '--detach', path);
      git(repo, 'worktree', 'lock', ...reason, locked);
      const prompt = vi.spyOn(consola, 'prompt').mockResolvedValue('no');
      const error = vi.spyOn(consola, 'error');
      const args = ['--config', config, '--include-worktrees'];
      const result = await runCli(deleteCommand, ['owner/repo', ...args]);
      expect(result.exit).toBe(1);
      expect(error.mock.calls.flat().join(' ')).toContain(
        'git worktree unlock'
      );
      expect(error.mock.calls.flat().join(' ')).toContain(locked);
      const cleanup = await runCli(cleanupCommand, ['--days', '0', ...args]);
      expect(cleanup.out).toContain('git worktree unlock');
      expect(cleanup.out).toContain(locked);
      expect(prompt).not.toHaveBeenCalled();
      expect([repo, first, locked].every((path) => existsSync(path))).toBe(
        true
      );
    }
  );

  it.each(['delete', 'cleanup'])(
    'keeps the repo when Git refuses removal during %s',
    async (command) => {
      const linked = join(root, 'external');
      git(repo, 'worktree', 'add', '-q', '--detach', linked);
      const other = join(root, 'forge', 'owner', 'other');
      // cleanup processes the oldest repo first. Give the second one a newer commit.
      if (command === 'cleanup') {
        git(root, 'clone', '-q', '-b', 'main', join(root, 'remote.git'), other);
        vi.stubEnv('GIT_COMMITTER_DATE', '2002-01-01T00:00:00Z');
        git(
          other,
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.com',
          '-c',
          'commit.gpgsign=false',
          'commit',
          '--allow-empty',
          '-qm',
          'next'
        );
        git(other, 'push', '-q', 'origin', 'main');
      }
      const empty = join(root, 'forge', 'empty');
      await mkdir(empty);
      vi.spyOn(consola, 'prompt').mockImplementationOnce(async () => {
        await writeFile(
          join(linked, 'file'),
          'edit made while waiting for confirmation'
        );
        return 'yes';
      });
      const error = vi.spyOn(consola, 'error');
      const args = ['--config', config, '--include-worktrees'];
      const result =
        command === 'delete'
          ? await runCli(deleteCommand, ['owner/repo', ...args])
          : await runCli(cleanupCommand, ['--days', '0', ...args]);
      expect(result.exit).toBe(1);
      expect(error.mock.calls.flat().join(' ')).toContain(linked);
      expect(existsSync(repo)).toBe(true);
      expect(existsSync(linked)).toBe(true);
      if (command === 'cleanup') {
        expect(existsSync(other)).toBe(false);
        expect(existsSync(empty)).toBe(false);
      }
    }
  );

  it('cleanup reports external worktrees and removes them only after opt-in', async () => {
    const linked = join(root, 'linked');
    git(repo, 'worktree', 'add', '-q', '--detach', linked);
    const args = ['--days', '0', '--yes', '--config', config];
    expect((await runCli(cleanupCommand, args)).out).toContain(linked);
    expect(existsSync(repo)).toBe(true);
    await runCli(cleanupCommand, [...args, '--include-worktrees']);
    expect(existsSync(repo)).toBe(false);
    expect(existsSync(linked)).toBe(false);
  });
});
