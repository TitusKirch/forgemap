import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real forge adapters run here; only the processes they would start are
// stubbed, so each test reads the exact argv a clone hands to gh / glab / git.
vi.mock('../src/utils/exec.ts', () => ({
  hasCommand: vi.fn(),
  execInherit: vi.fn(),
  execCapture: vi.fn()
}));

import { cloneCommand } from '../src/commands/clone.ts';
import { execInherit, hasCommand } from '../src/utils/exec.ts';

const mockedHasCommand = vi.mocked(hasCommand);
const mockedExec = vi.mocked(execInherit);

const CONFIG = `export default {
  root: '.',
  defaultForge: 'github',
  forges: {
    github: { type: 'github', host: 'github.com', dir: 'gh' },
    lab: { type: 'gitlab', host: 'git.example.test:8443', dir: 'lab' },
    plain: { type: 'git', host: 'plain.example.test:8443', dir: 'plain' }
  }
};
`;

describe('clone through the forge adapters', () => {
  let dir: string;

  async function clone(
    slug: string,
    flags: { ssh?: boolean; https?: boolean } = {}
  ): Promise<void> {
    await cloneCommand.run!({
      args: {
        slug,
        config: join(dir, 'forgemap.config.ts'),
        ssh: flags.ssh ?? false,
        https: flags.https ?? false,
        _: [slug]
      },
      rawArgs: [slug],
      cmd: cloneCommand,
      data: undefined
    } as never);
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'forgemap-clone-adapters-'));
    await writeFile(join(dir, 'forgemap.config.ts'), CONFIG, 'utf8');
    mockedHasCommand.mockResolvedValue(true);
    mockedExec.mockResolvedValue({ code: 0 });
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('converts a pasted ssh:// URI to HTTPS with --https', async () => {
    await clone('ssh://git@github.com/owner/repo.git', { https: true });
    expect(mockedExec).toHaveBeenCalledWith('gh', [
      'repo',
      'clone',
      'https://github.com/owner/repo.git',
      join(dir, 'gh', 'owner', 'repo')
    ]);
  });

  it('rejects an ssh:// URI without a hostname before any adapter runs', async () => {
    await expect(clone('ssh:///group/repo', { ssh: true })).rejects.toThrow(
      /must contain a host/
    );
    expect(mockedExec).not.toHaveBeenCalled();
  });

  it('keeps the full ssh:// repository path, /-/ included, when converting to HTTPS', async () => {
    await clone('ssh://git@plain.example.test:2222/group/sub/-/repo.git', {
      https: true
    });
    expect(mockedExec).toHaveBeenCalledWith('git', [
      'clone',
      'https://plain.example.test:8443/group/sub/-/repo.git',
      join(dir, 'plain', 'group', 'sub', '-', 'repo')
    ]);
  });

  it('finds a ported forge from an ssh:// URI with its own SSH port', async () => {
    await clone('ssh://git@git.example.test:2222/group/sub/repo.git', {
      https: true
    });
    expect(mockedExec).toHaveBeenCalledWith(
      'glab',
      [
        'repo',
        'clone',
        'https://git.example.test:8443/group/sub/repo.git',
        join(dir, 'lab', 'group', 'sub', 'repo')
      ],
      { env: { GITLAB_HOST: 'git.example.test:8443' } }
    );
  });

  it('keeps group/sub/repo.git as the SSH repository path on a ported gitlab forge', async () => {
    await clone('https://git.example.test:8443/group/sub/repo', { ssh: true });
    expect(mockedExec).toHaveBeenCalledWith(
      'glab',
      [
        'repo',
        'clone',
        'git@git.example.test:group/sub/repo.git',
        join(dir, 'lab', 'group', 'sub', 'repo')
      ],
      { env: { GITLAB_HOST: 'git.example.test:8443' } }
    );
  });

  it('finds a forge configured on the default HTTPS port from a URL naming that port', async () => {
    await writeFile(
      join(dir, 'forgemap.config.ts'),
      `export default {
  root: '.',
  defaultForge: 'lab',
  forges: {
    lab: { type: 'gitlab', host: 'git.example.test:443', dir: 'lab' }
  }
};
`,
      'utf8'
    );
    await clone('https://git.example.test:443/group/sub/repo', { ssh: true });
    expect(mockedExec).toHaveBeenCalledWith(
      'glab',
      [
        'repo',
        'clone',
        'git@git.example.test:group/sub/repo.git',
        join(dir, 'lab', 'group', 'sub', 'repo')
      ],
      { env: { GITLAB_HOST: 'git.example.test:443' } }
    );
  });

  it('leaves the forge port out of the SSH target on a git forge', async () => {
    await clone('plain:team/api');
    expect(mockedExec).toHaveBeenCalledWith('git', [
      'clone',
      'git@plain.example.test:team/api.git',
      join(dir, 'plain', 'team', 'api')
    ]);
  });
});
