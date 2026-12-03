import { describe, expect, it } from 'vitest';
import { redactSlugInput } from '../src/slug/redact.ts';

describe('redactSlugInput', () => {
  it('leaves a slug, a named slug and an SSH remote untouched', () => {
    expect(redactSlugInput('owner/repo')).toBe('owner/repo');
    expect(redactSlugInput('work:group/sub/repo')).toBe('work:group/sub/repo');
    expect(redactSlugInput('git@gitlab.com:group/c.git')).toBe(
      'git@gitlab.com:group/c.git'
    );
    expect(redactSlugInput('https://github.com/owner/b')).toBe(
      'https://github.com/owner/b'
    );
  });

  it('drops the userinfo of a URL, keeping scheme, host and path', () => {
    expect(
      redactSlugInput('https://user:ghp_DUMMYTOKEN@github.com/owner/b.git')
    ).toBe('https://github.com/owner/b.git');
    expect(redactSlugInput('https://ghp_DUMMYTOKEN@github.com/owner/b')).toBe(
      'https://github.com/owner/b'
    );
    expect(
      redactSlugInput('ssh://user:ghp_DUMMYTOKEN@host.example:2222/o/r')
    ).toBe('ssh://host.example:2222/o/r');
  });

  it('drops a password that itself contains an unencoded @', () => {
    expect(redactSlugInput('https://user:p@ss@github.com/owner/b')).toBe(
      'https://github.com/owner/b'
    );
  });

  it('drops query strings and fragments', () => {
    expect(
      redactSlugInput('https://github.com/owner/b?private_token=DUMMY#frag')
    ).toBe('https://github.com/owner/b');
    expect(redactSlugInput('https://github.com/owner/b#DUMMY')).toBe(
      'https://github.com/owner/b'
    );
  });

  it('drops a user:token@ prefix written without a scheme', () => {
    expect(redactSlugInput('user:ghp_DUMMYTOKEN@github.com/owner/b')).toBe(
      'github.com/owner/b'
    );
  });

  it('trims surrounding whitespace', () => {
    expect(redactSlugInput('  owner/repo \n')).toBe('owner/repo');
  });
});
