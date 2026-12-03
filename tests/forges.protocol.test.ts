import { describe, expect, it } from 'vitest';
import type { ForgeConfig } from '../src/config/schema.ts';
import {
  buildCloneUrl,
  resolveCloneProtocol,
  withoutDefaultPort
} from '../src/forges/protocol.ts';

const forge: ForgeConfig = { type: 'github', host: 'github.com', dir: 'gh' };

describe('resolveCloneProtocol', () => {
  it('is unset when neither flag nor config sets one', () => {
    expect(resolveCloneProtocol(undefined, forge, {})).toBeUndefined();
  });

  it('falls back to the top-level protocol', () => {
    expect(resolveCloneProtocol(undefined, forge, { protocol: 'ssh' })).toBe(
      'ssh'
    );
  });

  it('prefers the forge protocol over the top-level one', () => {
    expect(
      resolveCloneProtocol(
        undefined,
        { ...forge, protocol: 'https' },
        { protocol: 'ssh' }
      )
    ).toBe('https');
  });

  it('prefers the flag over both config levels', () => {
    expect(
      resolveCloneProtocol(
        'ssh',
        { ...forge, protocol: 'https' },
        { protocol: 'https' }
      )
    ).toBe('ssh');
  });
});

describe('buildCloneUrl', () => {
  it('builds the scp-style SSH URL', () => {
    expect(buildCloneUrl('gitlab.acme.com', 'group/sub', 'api', 'ssh')).toBe(
      'git@gitlab.acme.com:group/sub/api.git'
    );
  });

  it('never puts the forge port into the SSH target', () => {
    expect(
      buildCloneUrl('git.example.test:8443', 'group/sub', 'repo', 'ssh')
    ).toBe('git@git.example.test:group/sub/repo.git');
  });

  it('keeps the bracketed IPv6 host of an SSH target', () => {
    expect(buildCloneUrl('[2001:db8::1]:8443', 'team', 'api', 'ssh')).toBe(
      'git@[2001:db8::1]:team/api.git'
    );
  });

  it('keeps the forge port in the HTTPS URL', () => {
    expect(
      buildCloneUrl('git.example.test:8443', 'group/sub', 'repo', 'https')
    ).toBe('https://git.example.test:8443/group/sub/repo.git');
  });

  it('builds the HTTPS URL', () => {
    expect(buildCloneUrl('github.com', 'foo', 'bar', 'https')).toBe(
      'https://github.com/foo/bar.git'
    );
  });
});

describe('withoutDefaultPort', () => {
  it.each([
    ['git.example.test:443', 'https', 'git.example.test'],
    ['git.example.test:80', 'http', 'git.example.test'],
    ['[2001:db8::1]:443', 'https', '[2001:db8::1]'],
    ['git.example.test:8443', 'https', 'git.example.test:8443'],
    ['git.example.test:443', 'http', 'git.example.test:443'],
    ['git.example.test:80', 'https', 'git.example.test:80'],
    ['git.example.test', 'https', 'git.example.test'],
    ['[2001:db8::1]', 'https', '[2001:db8::1]']
  ] as const)('turns %s over %s into %s', (host, scheme, expected) => {
    expect(withoutDefaultPort(host, scheme)).toBe(expected);
  });
});
