import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    git(repo, 'commit', '-qm', 'init');
    git(root, 'init', '-q', '--bare', 'remote.git');
    git(repo, 'remote', 'add', 'origin', join(root, 'remote.git'));
    git(repo, 'push', '-qu', 'origin', 'main');
  });
  afterEach(async () => {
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
