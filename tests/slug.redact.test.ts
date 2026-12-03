import { describe, expect, it } from 'vitest';
import { displaySlug, displaySlugInput } from '../src/slug/redact.ts';

describe('displaySlug', () => {
  it('names a URL or SSH entry by its host and repository path', () => {
    expect(displaySlug({ host: 'github.com', owner: 'owner', repo: 'b' })).toBe(
      'github.com/owner/b'
    );
    expect(
      displaySlug({ host: 'gitlab.com', owner: 'group/sub', repo: 'c' })
    ).toBe('gitlab.com/group/sub/c');
  });

  it('names a forge-qualified slug by its forge, and a bare slug by its path', () => {
    expect(displaySlug({ forgeName: 'work', owner: 'team', repo: 'b' })).toBe(
      'work:team/b'
    );
    expect(displaySlug({ owner: 'owner', repo: 'a' })).toBe('owner/a');
  });
});

describe('displaySlugInput', () => {
  it('leaves a slug, a named slug and an SSH remote untouched', () => {
    expect(displaySlugInput('owner/repo')).toBe('owner/repo');
    expect(displaySlugInput('work:group/sub/repo')).toBe('work:group/sub/repo');
    expect(displaySlugInput('git@gitlab.com:group/c.git')).toBe(
      'git@gitlab.com:group/c.git'
    );
    expect(displaySlugInput('  owner/repo \n')).toBe('owner/repo');
  });

  it('rebuilds a URL from its scheme, host and path, dropping userinfo, query and fragment', () => {
    expect(
      displaySlugInput(
        'https://user:ghp_DUMMYTOKEN@github.com/owner/b.git?t=ghp_DUMMYTOKEN#x'
      )
    ).toBe('https://github.com/owner/b.git');
    expect(displaySlugInput('https://user:p@ss@github.com/owner/b')).toBe(
      'https://github.com/owner/b'
    );
    expect(
      displaySlugInput('ssh://user:ghp_DUMMYTOKEN@host.example:2222/o/r')
    ).toBe('ssh://host.example:2222/o/r');
  });

  it('drops a credential wrapped across a line break', () => {
    const shown = displaySlugInput(
      'https://user:ghp_WRAPPED\r\nHALF@github.com/only-one'
    );
    expect(shown).toBe('https://github.com/only-one');
  });

  it('keeps the host and repository of a GitLab browser path with an @ after /-/', () => {
    expect(
      displaySlugInput(
        'https://user:ghp_DUMMYTOKEN@gitlab.com/group/c/-/blob/main/a@b.txt'
      )
    ).toBe('https://gitlab.com/group/c/-/blob/main/a@b.txt');
  });

  it('shows nothing of a malformed input that could carry a credential', () => {
    for (const input of [
      'user:ghp_DUMMYTOKEN@github.com/o/r',
      'https://user:ghp_DUMMYTOKEN',
      'https://user:ghp_DUMMYTOKEN@',
      'https://user:ghp_WRAPPED\nHALF@exa mple.com/o/r',
      'owner/repo?token=ghp_DUMMYTOKEN',
      'not a slug'
    ]) {
      expect(displaySlugInput(input), input).toBeUndefined();
    }
  });
});
