import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cloneMock = vi.fn();

vi.mock('../src/forges/registry.ts', () => ({
  getForgeAdapter: () => ({ clone: cloneMock })
}));

import { cloneCommand } from '../src/commands/clone.ts';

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
