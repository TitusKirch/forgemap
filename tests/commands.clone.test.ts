import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import consola from 'consola';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cloneMock = vi.fn();

vi.mock('../src/forges/registry.ts', () => ({
  getForgeAdapter: () => ({ clone: cloneMock })
}));

import { cloneCommand } from '../src/commands/clone.ts';
import { runCli } from './helpers/citty.ts';

const FIXTURE_CONFIG = `export default {
  root: '.',
  defaultForge: 'github',
  forges: {
    github: { type: 'github', host: 'github.com', dir: 'comGithub' },
    work: { type: 'git', host: 'gitlab.acme.com', dir: 'comGitlabAcme' }
  }
};
`;

async function setup(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'forgemap-clone-test-'));
  await writeFile(join(dir, 'forgemap.config.ts'), FIXTURE_CONFIG, 'utf8');
  return dir;
}

async function runClone(
  dir: string,
  slug: string,
  extra: Record<string, unknown> = {}
): Promise<void> {
  await cloneCommand.run!({
    args: {
      slug,
      config: join(dir, 'forgemap.config.ts'),
      ssh: false,
      https: false,
      ...extra,
      _: [slug]
    },
    rawArgs: [slug],
    cmd: cloneCommand,
    data: undefined
  } as never);
}

describe('cloneCommand', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await setup();
    cloneMock.mockReset();
    cloneMock.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('calls the forge adapter for an un-cloned repo', async () => {
    await runClone(dir, 'foo/bar');
    expect(cloneMock).toHaveBeenCalledOnce();
    const arg = cloneMock.mock.calls[0]![0];
    expect(arg.owner).toBe('foo');
    expect(arg.repo).toBe('bar');
    expect(arg.dest).toBe(join(dir, 'comGithub', 'foo', 'bar'));
  });

  it('skips when the destination already exists', async () => {
    await mkdir(join(dir, 'comGithub', 'foo', 'bar'), { recursive: true });
    await runClone(dir, 'foo/bar');
    expect(cloneMock).not.toHaveBeenCalled();
  });

  it('exits 1 when --ssh and --https are combined', async () => {
    process.exitCode = undefined;
    await runClone(dir, 'foo/bar', { ssh: true, https: true });
    expect(process.exitCode).toBe(1);
    expect(cloneMock).not.toHaveBeenCalled();
    process.exitCode = undefined;
  });

  it('passes --ssh through to the adapter for type:git forges', async () => {
    await runClone(dir, 'work:team/api', { ssh: true });
    expect(cloneMock).toHaveBeenCalledOnce();
    expect(cloneMock.mock.calls[0]![0].protocol).toBe('ssh');
  });

  it('passes --https through to the adapter for type:git forges', async () => {
    await runClone(dir, 'work:team/api', { https: true });
    expect(cloneMock).toHaveBeenCalledOnce();
    expect(cloneMock.mock.calls[0]![0].protocol).toBe('https');
  });

  it('passes --ssh through to the adapter for a github forge', async () => {
    await runClone(dir, 'foo/bar', { ssh: true });
    expect(cloneMock).toHaveBeenCalledOnce();
    expect(cloneMock.mock.calls[0]![0].protocol).toBe('ssh');
  });

  it('leaves the protocol unset when neither flag nor config sets it', async () => {
    await runClone(dir, 'foo/bar');
    await runClone(dir, 'work:team/api');
    expect(cloneMock.mock.calls[0]![0].protocol).toBeUndefined();
    expect(cloneMock.mock.calls[1]![0].protocol).toBeUndefined();
  });
});

describe('cloneCommand protocol precedence', () => {
  let dir: string;

  async function withConfig(body: string): Promise<void> {
    await writeFile(join(dir, 'forgemap.config.ts'), body, 'utf8');
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'forgemap-clone-protocol-'));
    cloneMock.mockReset();
    cloneMock.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('applies the top-level protocol to every forge type', async () => {
    await withConfig(`export default {
  root: '.',
  defaultForge: 'github',
  protocol: 'ssh',
  forges: {
    github: { type: 'github', host: 'github.com', dir: 'gh' },
    lab: { type: 'gitlab', host: 'gitlab.acme.com', dir: 'lab' },
    plain: { type: 'git', host: 'git.example.com', dir: 'plain' }
  }
};
`);
    await runClone(dir, 'foo/bar');
    await runClone(dir, 'lab:group/sub/api');
    await runClone(dir, 'plain:team/api');
    expect(cloneMock.mock.calls.map((c) => c[0].protocol)).toEqual([
      'ssh',
      'ssh',
      'ssh'
    ]);
  });

  it('clones a pasted HTTPS link over the configured SSH protocol', async () => {
    await withConfig(`export default {
  root: '.',
  defaultForge: 'github',
  protocol: 'ssh',
  forges: { github: { type: 'github', host: 'github.com', dir: 'gh' } }
};
`);
    await runClone(dir, 'https://github.com/foo/bar');
    expect(cloneMock).toHaveBeenCalledOnce();
    expect(cloneMock.mock.calls[0]![0]).toMatchObject({
      owner: 'foo',
      repo: 'bar',
      protocol: 'ssh'
    });
  });

  it('clones a pasted SSH link over the configured HTTPS protocol', async () => {
    await withConfig(`export default {
  root: '.',
  defaultForge: 'github',
  protocol: 'https',
  forges: { github: { type: 'github', host: 'github.com', dir: 'gh' } }
};
`);
    await runClone(dir, 'git@github.com:foo/bar.git');
    expect(cloneMock.mock.calls[0]![0].protocol).toBe('https');
  });

  it('lets a per-forge protocol override the top-level one', async () => {
    await withConfig(`export default {
  root: '.',
  defaultForge: 'github',
  protocol: 'https',
  forges: {
    github: { type: 'github', host: 'github.com', dir: 'gh', protocol: 'ssh' },
    lab: { type: 'gitlab', host: 'gitlab.acme.com', dir: 'lab' }
  }
};
`);
    await runClone(dir, 'foo/bar');
    await runClone(dir, 'lab:group/api');
    expect(cloneMock.mock.calls[0]![0].protocol).toBe('ssh');
    expect(cloneMock.mock.calls[1]![0].protocol).toBe('https');
  });

  it('lets a flag override both config levels', async () => {
    await withConfig(`export default {
  root: '.',
  defaultForge: 'lab',
  protocol: 'ssh',
  forges: {
    lab: { type: 'gitlab', host: 'gitlab.acme.com', dir: 'lab', protocol: 'ssh' }
  }
};
`);
    await runClone(dir, 'group/api', { https: true });
    expect(cloneMock.mock.calls[0]![0].protocol).toBe('https');
  });
});

describe('cloneCommand — several arguments (#136)', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await setup();
    cloneMock.mockReset();
    cloneMock.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  function cli(args: string[]): ReturnType<typeof runCli> {
    return runCli(cloneCommand, [
      ...args,
      '--config',
      join(dir, 'forgemap.config.ts')
    ]);
  }

  interface Spy {
    mock: { calls: unknown[][] };
  }

  function silence(): Record<
    'info' | 'success' | 'error' | 'warn' | 'log',
    Spy
  > {
    return {
      info: vi.spyOn(consola, 'info').mockImplementation(() => {}),
      success: vi.spyOn(consola, 'success').mockImplementation(() => {}),
      error: vi.spyOn(consola, 'error').mockImplementation(() => {}),
      warn: vi.spyOn(consola, 'warn').mockImplementation(() => {}),
      log: vi.spyOn(consola, 'log').mockImplementation(() => {})
    };
  }

  function printed(spy: Spy): string {
    return spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
  }

  it('clones every argument — slug, HTTPS URL and SSH URL mixed — in argument order', async () => {
    silence();
    const run = await cli([
      'owner/a',
      'https://github.com/owner/b',
      'git@gitlab.acme.com:group/c.git'
    ]);
    expect(run.exit).toBeUndefined();
    expect(cloneMock).toHaveBeenCalledTimes(3);
    expect(cloneMock.mock.calls.map((c) => c[0].dest)).toEqual([
      join(dir, 'comGithub', 'owner', 'a'),
      join(dir, 'comGithub', 'owner', 'b'),
      join(dir, 'comGitlabAcme', 'group', 'c')
    ]);
  });

  it('clones sequentially — the next clone starts only after the previous one finished', async () => {
    silence();
    const events: string[] = [];
    cloneMock.mockImplementation(async ({ repo }: { repo: string }) => {
      events.push(`start ${repo}`);
      await new Promise((r) => setTimeout(r, 5));
      events.push(`end ${repo}`);
    });
    await cli(['owner/a', 'owner/b', 'owner/c']);
    expect(events).toEqual([
      'start a',
      'end a',
      'start b',
      'end b',
      'start c',
      'end c'
    ]);
  });

  it('reports and skips entries whose destination already exists, cloning the rest', async () => {
    const spies = silence();
    await mkdir(join(dir, 'comGithub', 'owner', 'b'), { recursive: true });
    const run = await cli(['owner/a', 'owner/b', 'owner/c']);
    expect(run.exit).toBeUndefined();
    expect(cloneMock.mock.calls.map((c) => c[0].repo)).toEqual(['a', 'c']);
    expect(printed(spies.info)).toContain(
      `Already cloned at ${join(dir, 'comGithub', 'owner', 'b')}`
    );
  });

  it('a failure stops only its own entry: every argument is attempted and the run exits 1', async () => {
    const spies = silence();
    cloneMock.mockImplementation(async ({ repo }: { repo: string }) => {
      if (repo === 'b') throw new Error('network down');
    });
    const run = await cli([
      'owner/a',
      'owner/b',
      'not a slug',
      'https://unknown.example.com/x/y',
      'owner/c'
    ]);
    expect(run.exit).toBe(1);
    expect(cloneMock.mock.calls.map((c) => c[0].repo)).toEqual(['a', 'b', 'c']);
    const errors = printed(spies.error);
    expect(errors).toContain('owner/b');
    expect(errors).toContain('network down');
    // A malformed entry is named by its position: its text is never echoed.
    expect(errors).toContain('argument 3');
    expect(errors).toContain('unknown.example.com/x/y');
  });

  it('prints a summary listing cloned, skipped and failed entries', async () => {
    const spies = silence();
    await mkdir(join(dir, 'comGithub', 'owner', 'b'), { recursive: true });
    cloneMock.mockImplementation(async ({ repo }: { repo: string }) => {
      if (repo === 'c') throw new Error('boom');
    });
    await cli(['owner/a', 'owner/b', 'owner/c']);
    const out = [spies.log, spies.info, spies.error, spies.success]
      .map(printed)
      .join('\n');
    expect(out).toMatch(/1 cloned, 1 skipped, 1 failed/);
    expect(out).toMatch(/Cloned:\s+owner\/a/);
    expect(out).toMatch(/Skipped:\s+owner\/b/);
    expect(out).toMatch(/Failed:\s+owner\/c/);
  });

  it('exits 0 when every entry was cloned or skipped', async () => {
    silence();
    await mkdir(join(dir, 'comGithub', 'owner', 'a'), { recursive: true });
    const run = await cli(['owner/a', 'owner/b']);
    expect(run.exit).toBeUndefined();
  });

  it('applies --ssh to every entry', async () => {
    silence();
    await cli(['work:team/one', 'work:team/two', '--ssh']);
    expect(cloneMock.mock.calls.map((c) => c[0].protocol)).toEqual([
      'ssh',
      'ssh'
    ]);
  });

  it("resolves the configured protocol per entry, by each entry's own forge", async () => {
    silence();
    await writeFile(
      join(dir, 'forgemap.config.ts'),
      `export default {
  root: '.',
  defaultForge: 'github',
  protocol: 'https',
  forges: {
    github: { type: 'github', host: 'github.com', dir: 'comGithub', protocol: 'ssh' },
    work: { type: 'git', host: 'gitlab.acme.com', dir: 'comGitlabAcme' }
  }
};
`,
      'utf8'
    );
    await cli(['owner/a', 'work:team/b']);
    expect(cloneMock.mock.calls.map((c) => c[0].protocol)).toEqual([
      'ssh',
      'https'
    ]);
  });

  it('keeps URL credentials out of the summary and every diagnostic, on both output streams', async () => {
    const SECRET = 'ghp_DUMMYTOKEN';
    await mkdir(join(dir, 'comGithub', 'owner', 'b'), { recursive: true });
    cloneMock.mockImplementation(async ({ repo }: { repo: string }) => {
      // A nested message echoing the raw argument must be scrubbed too.
      if (repo === 'c') {
        throw new Error(
          `network down: https://user:${SECRET}@github.com/owner/c`
        );
      }
    });
    const level = consola.level;
    consola.level = 5;
    const stderr: string[] = [];
    const writeErr = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      stderr.push(typeof chunk === 'string' ? chunk : chunk.toString());
      return true;
    }) as typeof process.stderr.write;
    let run: Awaited<ReturnType<typeof cli>>;
    try {
      run = await cli([
        `https://user:${SECRET}@github.com/owner/a.git?t=${SECRET}#${SECRET}`,
        `https://${SECRET}@github.com/owner/b`,
        `https://user:${SECRET}@github.com/owner/c`,
        `https://user:${SECRET}@github.com/only-one`,
        `https://user:${SECRET}@unknown.example.com/x/y`
      ]);
    } finally {
      process.stderr.write = writeErr;
      consola.level = level;
    }
    const out = `${run.out}\n${stderr.join('')}`;
    expect(run.exit).toBe(1);
    expect(cloneMock.mock.calls.map((c) => c[0].repo)).toEqual(['a', 'c']);
    expect(out).toMatch(/1 cloned, 1 skipped, 3 failed/);
    expect(out).toContain('github.com/owner/a');
    expect(out).toContain('github.com/owner/b');
    expect(out).toContain('github.com/owner/c');
    expect(out).toContain('github.com/only-one');
    expect(out).toContain('unknown.example.com/x/y');
    expect(out).toContain('network down');
    expect(out).not.toContain(SECRET);
  });

  /** Run `cli` with consola at full verbosity, capturing stdout and stderr. */
  async function cliBothStreams(args: string[]): Promise<{
    exit: number | undefined;
    out: string;
  }> {
    const level = consola.level;
    consola.level = 5;
    const stderr: string[] = [];
    const writeErr = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      stderr.push(typeof chunk === 'string' ? chunk : chunk.toString());
      return true;
    }) as typeof process.stderr.write;
    try {
      const run = await cli(args);
      return { exit: run.exit, out: `${run.out}\n${stderr.join('')}` };
    } finally {
      process.stderr.write = writeErr;
      consola.level = level;
    }
  }

  it('keeps a credential wrapped across a line break out of the output for an existing destination', async () => {
    await mkdir(join(dir, 'comGithub', 'owner', 'b'), { recursive: true });
    const run = await cliBothStreams([
      'owner/a',
      'https://user:ghp_WRAPPED\r\nSECRETHALF@github.com/owner/b'
    ]);
    expect(run.exit).toBeUndefined();
    expect(cloneMock.mock.calls.map((c) => c[0].repo)).toEqual(['a']);
    expect(run.out).toMatch(/1 cloned, 1 skipped, 0 failed/);
    expect(run.out.replace(/\s+/g, ' ')).toContain(
      'Skipped: github.com/owner/b'
    );
    expect(run.out).not.toContain('ghp_WRAPPED');
    expect(run.out).not.toContain('SECRETHALF');
  });

  it('names a GitLab browser URL with an @ after /-/ by its host and repository', async () => {
    const run = await cliBothStreams([
      'owner/a',
      'https://user:ghp_DUMMYTOKEN@gitlab.acme.com/team/b/-/blob/main/a@b.txt'
    ]);
    expect(run.exit).toBeUndefined();
    expect(cloneMock.mock.calls.map((c) => c[0].dest)).toEqual([
      join(dir, 'comGithub', 'owner', 'a'),
      join(dir, 'comGitlabAcme', 'team', 'b')
    ]);
    expect(run.out).toMatch(
      /Cloned:\s+owner\/a gitlab\.acme\.com\/team\/b(\s|$)/m
    );
    expect(run.out).not.toContain('ghp_DUMMYTOKEN');
  });

  it('scrubs the userinfo token from a nested message, leaving short user names alone', async () => {
    cloneMock.mockImplementation(async ({ repo }: { repo: string }) => {
      if (repo === 'c')
        throw new Error('auth failed for ghp_WRAPPEDSECRETHALF');
      if (repo === 'd') throw new Error('bad credential ghp_USERNAME%zzTOKEN');
      if (repo === 'e') throw new Error('refused by github.com');
    });
    const run = await cliBothStreams([
      'https://user:ghp_WRAPPED\nSECRETHALF@github.com/owner/c',
      'https://ghp_USERNAME%zzTOKEN@github.com/owner/d',
      'https://git@github.com/owner/e'
    ]);
    expect(run.exit).toBe(1);
    expect(run.out).toMatch(/0 cloned, 0 skipped, 3 failed/);
    expect(run.out).toContain('github.com/owner/c: auth failed for ***');
    expect(run.out).toContain('github.com/owner/d: bad credential ***');
    expect(run.out).toContain('github.com/owner/e: refused by github.com');
    expect(run.out).not.toContain('SECRETHALF');
    expect(run.out).not.toContain('USERNAME');
  });

  it('names an ssh:// entry by its hostname and repository, without its userinfo', async () => {
    const run = await cliBothStreams([
      'owner/a',
      'ssh://user:ghp_DUMMYTOKEN@gitlab.acme.com:2222/team/b.git'
    ]);
    expect(run.exit).toBeUndefined();
    expect(run.out).toMatch(
      /Cloned:\s+owner\/a gitlab\.acme\.com\/team\/b(\s|$)/m
    );
    expect(run.out).not.toContain('ghp_DUMMYTOKEN');
  });

  it('names a malformed credential-bearing entry by its argument position', async () => {
    const run = await cliBothStreams([
      'owner/a',
      'user:ghp_DUMMYTOKEN@github.com/owner/b',
      'https://user:ghp_DUMMYTOKEN'
    ]);
    expect(run.exit).toBe(1);
    expect(run.out).toMatch(/1 cloned, 0 skipped, 2 failed/);
    expect(run.out).toMatch(/Failed:\s+argument 2 argument 3/);
    expect(run.out).not.toContain('ghp_DUMMYTOKEN');
  });

  it('reports a blank argument with the parser message intact', async () => {
    await mkdir(join(dir, 'comGithub', 'owner', 'b'), { recursive: true });
    const run = await cliBothStreams([' ', 'owner/b']);
    expect(run.exit).toBe(1);
    expect(cloneMock).not.toHaveBeenCalled();
    expect(run.out).toMatch(/0 cloned, 1 skipped, 1 failed/);
    expect(run.out.split('\n')).toContain('[error] argument 1: Slug is empty');
  });

  it('refuses --ssh with --https before cloning anything', async () => {
    silence();
    const run = await cli(['owner/a', 'owner/b', '--ssh', '--https']);
    expect(run.exit).toBe(1);
    expect(cloneMock).not.toHaveBeenCalled();
  });
});
