import { describe, expect, it } from 'vitest';
import type { ForgeMapConfig } from '../src/config/schema.ts';
import { parseSlug } from '../src/slug/parse.ts';
import { resolveSlug } from '../src/slug/resolve.ts';

const config: ForgeMapConfig = {
  root: '/tmp/projects',
  defaultForge: 'github',
  forges: {
    github: { type: 'github', host: 'github.com', dir: 'comGithub' },
    work: { type: 'gitlab', host: 'gitlab.acme.com', dir: 'comGitlabAcme' }
  }
};

describe('resolveSlug', () => {
  it('uses default forge for short slug', () => {
    const r = resolveSlug(parseSlug('foo/bar'), { config, configDir: '/cfg' });
    expect(r.forgeName).toBe('github');
    expect(r.localPath).toBe('/tmp/projects/comGithub/foo/bar');
  });

  it('uses named forge', () => {
    const r = resolveSlug(parseSlug('work:team/api'), {
      config,
      configDir: '/cfg'
    });
    expect(r.forgeName).toBe('work');
    expect(r.localPath).toBe('/tmp/projects/comGitlabAcme/team/api');
  });

  it('matches forge by host from URL', () => {
    const r = resolveSlug(parseSlug('https://gitlab.acme.com/team/api'), {
      config,
      configDir: '/cfg'
    });
    expect(r.forgeName).toBe('work');
    expect(r.localPath).toBe('/tmp/projects/comGitlabAcme/team/api');
  });

  describe('with a forge host that carries a port', () => {
    const ported: ForgeMapConfig = {
      root: '/tmp/projects',
      defaultForge: 'lab',
      forges: {
        lab: { type: 'gitlab', host: 'git.example.test:8443', dir: 'lab' }
      }
    };

    it.each([
      'ssh://git@git.example.test:2222/group/sub/repo.git',
      'ssh://git@git.example.test/group/sub/repo.git',
      'git@git.example.test:group/sub/repo.git'
    ])('matches the SSH URL %s by hostname only', (input) => {
      const r = resolveSlug(parseSlug(input), {
        config: ported,
        configDir: '/cfg'
      });
      expect(r.forgeName).toBe('lab');
      expect(r.owner).toBe('group/sub');
      expect(r.repo).toBe('repo');
    });

    it('matches an https URL on host and port', () => {
      const r = resolveSlug(
        parseSlug('https://git.example.test:8443/group/sub/repo'),
        { config: ported, configDir: '/cfg' }
      );
      expect(r.forgeName).toBe('lab');
    });

    it('does not match an https URL on another port', () => {
      expect(() =>
        resolveSlug(parseSlug('https://git.example.test:9000/group/repo'), {
          config: ported,
          configDir: '/cfg'
        })
      ).toThrow(/No forge configured/);
    });
  });

  describe('with a forge host on a default web port', () => {
    function configWith(host: string): ForgeMapConfig {
      return {
        root: '/tmp/projects',
        defaultForge: 'lab',
        forges: { lab: { type: 'gitlab', host, dir: 'lab' } }
      };
    }

    function resolveWith(host: string, input: string) {
      return resolveSlug(parseSlug(input), {
        config: configWith(host),
        configDir: '/cfg'
      });
    }

    it.each([
      ['git.example.test:443', 'https://git.example.test:443/group/sub/repo'],
      ['git.example.test:443', 'https://git.example.test/group/sub/repo'],
      ['git.example.test', 'https://git.example.test:443/group/sub/repo'],
      ['GIT.example.test:443', 'https://git.example.test/group/sub/repo'],
      ['[2001:db8::1]:443', 'https://[2001:db8::1]/group/sub/repo'],
      ['git.example.test:80', 'http://git.example.test/group/sub/repo'],
      ['git.example.test:80', 'http://git.example.test:80/group/sub/repo'],
      ['git.example.test:443', 'http://git.example.test:443/group/sub/repo'],
      ['git.example.test', 'http://git.example.test/group/sub/repo']
    ])('matches forge host %s from %s', (host, input) => {
      const r = resolveWith(host, input);
      expect(r.forgeName).toBe('lab');
      expect(r.owner).toBe('group/sub');
      expect(r.repo).toBe('repo');
    });

    it.each([
      ['git.example.test', 'https://git.example.test:8443/group/repo'],
      ['git.example.test:8443', 'https://git.example.test/group/repo'],
      ['git.example.test:8443', 'https://git.example.test:443/group/repo'],
      ['git.example.test:443', 'https://git.example.test:80/group/repo'],
      ['git.example.test:443', 'http://git.example.test/group/repo']
    ])('keeps forge host %s apart from %s', (host, input) => {
      expect(() => resolveWith(host, input)).toThrow(/No forge configured/);
    });
  });

  it('errors on unknown forge name', () => {
    expect(() =>
      resolveSlug(parseSlug('nope:team/api'), { config, configDir: '/cfg' })
    ).toThrow(/not defined/);
  });

  it('errors on unknown host', () => {
    expect(() =>
      resolveSlug(parseSlug('https://example.com/foo/bar'), {
        config,
        configDir: '/cfg'
      })
    ).toThrow(/No forge configured/);
  });

  it('resolves a nested namespace on a gitlab forge', () => {
    const r = resolveSlug(parseSlug('work:group/sub/api'), {
      config,
      configDir: '/cfg'
    });
    expect(r.owner).toBe('group/sub');
    expect(r.repo).toBe('api');
    expect(r.localPath).toBe('/tmp/projects/comGitlabAcme/group/sub/api');
  });

  it('rejects a nested namespace on a forge that does not nest', () => {
    expect(() =>
      resolveSlug(parseSlug('foo/bar/baz'), { config, configDir: '/cfg' })
    ).toThrow(/github.*does not support nested namespaces/);
  });

  it('rejects a namespace deeper than the layout cap', () => {
    const deep = Array.from({ length: 12 }, (_, i) => `n${i}`).join('/');
    expect(() =>
      resolveSlug(parseSlug(`work:${deep}/api`), { config, configDir: '/cfg' })
    ).toThrow(/at most/);
  });

  it('resolves relative root against configDir', () => {
    const local: ForgeMapConfig = { ...config, root: './nested' };
    const r = resolveSlug(parseSlug('foo/bar'), {
      config: local,
      configDir: '/home/me/projects'
    });
    expect(r.localPath).toBe('/home/me/projects/nested/comGithub/foo/bar');
  });
});
