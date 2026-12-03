import { describe, expect, it } from 'vitest';
import type { ForgeConfig } from '../src/config/schema.ts';
import { buildCloneUrl, resolveCloneProtocol } from '../src/forges/protocol.ts';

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

  it('builds the HTTPS URL', () => {
    expect(buildCloneUrl('github.com', 'foo', 'bar', 'https')).toBe(
      'https://github.com/foo/bar.git'
    );
  });
});
