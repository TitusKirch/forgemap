import { describe, expect, it } from 'vitest';
import { parseSlug } from '../src/slug/parse.ts';

describe('parseSlug', () => {
  it('parses owner/repo', () => {
    expect(parseSlug('kirchDev/laravel-pbac')).toEqual({
      owner: 'kirchDev',
      repo: 'laravel-pbac'
    });
  });

  it('parses forge:owner/repo', () => {
    expect(parseSlug('work:team/api')).toEqual({
      forgeName: 'work',
      owner: 'team',
      repo: 'api'
    });
  });

  it('parses https URL', () => {
    expect(parseSlug('https://github.com/foo/bar')).toEqual({
      host: 'github.com',
      webScheme: 'https',
      owner: 'foo',
      repo: 'bar'
    });
  });

  it('parses https URL with .git suffix', () => {
    expect(parseSlug('https://github.com/foo/bar.git')).toEqual({
      host: 'github.com',
      webScheme: 'https',
      owner: 'foo',
      repo: 'bar'
    });
  });

  it('parses SSH form', () => {
    expect(parseSlug('git@github.com:foo/bar.git')).toEqual({
      host: 'github.com',
      sshHost: true,
      owner: 'foo',
      repo: 'bar'
    });
  });

  it('parses SSH form without .git', () => {
    expect(parseSlug('git@gitlab.acme.com:team/api')).toEqual({
      host: 'gitlab.acme.com',
      sshHost: true,
      owner: 'team',
      repo: 'api'
    });
  });

  it('parses an ssh:// URI', () => {
    expect(parseSlug('ssh://git@github.com/foo/bar.git')).toEqual({
      host: 'github.com',
      sshHost: true,
      owner: 'foo',
      repo: 'bar'
    });
  });

  it('parses an ssh:// URI without a user or .git suffix', () => {
    expect(parseSlug('ssh://gitlab.acme.com/team/api')).toEqual({
      host: 'gitlab.acme.com',
      sshHost: true,
      owner: 'team',
      repo: 'api'
    });
  });

  it('drops the SSH port of an ssh:// URI from the host', () => {
    expect(
      parseSlug('ssh://git@git.example.test:2222/group/sub/repo.git')
    ).toEqual({
      host: 'git.example.test',
      sshHost: true,
      owner: 'group/sub',
      repo: 'repo'
    });
  });

  it('rejects an ssh:// URI without a namespace/repo path', () => {
    expect(() => parseSlug('ssh://git@github.com/foo')).toThrow(
      /must contain a namespace and repo/
    );
  });

  it('never echoes ssh:// URI credentials in its error', () => {
    expect(() => parseSlug('ssh://user:s3cret@github.com/foo')).toThrow(
      'URL must contain a namespace and repo: ssh://github.com/foo'
    );
  });

  it('rejects an ssh:// URI without a hostname', () => {
    expect(() => parseSlug('ssh:///group/repo')).toThrow(
      'URL must contain a host: ssh:///group/repo'
    );
  });

  it('never echoes credentials when an ssh:// URI lacks a hostname', () => {
    expect(() => parseSlug('ssh://user:s3cret@/group/repo')).toThrow(
      /^(?!.*s3cret)/
    );
  });

  it('keeps a literal /-/ segment in an ssh:// URI path', () => {
    expect(
      parseSlug('ssh://git@git.example.test:2222/group/sub/-/repo.git')
    ).toEqual({
      host: 'git.example.test',
      sshHost: true,
      owner: 'group/sub/-',
      repo: 'repo'
    });
  });

  it('reads an ssh:// URI path like its scp-style spelling', () => {
    expect(
      parseSlug('ssh://git@git.example.test/group/sub/-/repo.git')
    ).toEqual(parseSlug('git@git.example.test:group/sub/-/repo.git'));
  });

  it('leaves the port of an https URL on the host', () => {
    expect(parseSlug('https://git.example.test:8443/group/repo')).toEqual({
      host: 'git.example.test:8443',
      webScheme: 'https',
      owner: 'group',
      repo: 'repo'
    });
  });

  it.each([
    ['https://git.example.test:443/group/repo', 'https', 'git.example.test'],
    ['http://git.example.test:80/group/repo', 'http', 'git.example.test'],
    ['http://git.example.test:443/group/repo', 'http', 'git.example.test:443']
  ])(
    'drops only the default port of the scheme from %s',
    (input, webScheme, host) => {
      expect(parseSlug(input)).toEqual({
        host,
        webScheme,
        owner: 'group',
        repo: 'repo'
      });
    }
  );

  it('parses a nested namespace in the short form', () => {
    expect(parseSlug('group/sub/api')).toEqual({
      owner: 'group/sub',
      repo: 'api'
    });
  });

  it('parses a nested namespace in the named form', () => {
    expect(parseSlug('work:group/sub/deeper/api')).toEqual({
      forgeName: 'work',
      owner: 'group/sub/deeper',
      repo: 'api'
    });
  });

  it('parses a nested namespace in a URL', () => {
    expect(parseSlug('https://gitlab.com/group/sub/repo')).toEqual({
      host: 'gitlab.com',
      webScheme: 'https',
      owner: 'group/sub',
      repo: 'repo'
    });
  });

  it('parses a nested namespace over SSH', () => {
    expect(parseSlug('git@gitlab.com:group/sub/repo.git')).toEqual({
      host: 'gitlab.com',
      sshHost: true,
      owner: 'group/sub',
      repo: 'repo'
    });
  });

  it('truncates a URL at GitLab’s /-/ separator', () => {
    expect(
      parseSlug('https://gitlab.com/group/sub/repo/-/merge_requests/1')
    ).toEqual({
      host: 'gitlab.com',
      webScheme: 'https',
      owner: 'group/sub',
      repo: 'repo'
    });
  });

  it('rejects a URL whose path is only the /-/ separator', () => {
    expect(() => parseSlug('https://gitlab.com/group/-/foo')).toThrow(
      /must contain a namespace and repo/
    );
  });

  it('rejects empty input', () => {
    expect(() => parseSlug('')).toThrow(/empty/);
  });

  it('rejects garbage', () => {
    expect(() => parseSlug('not a slug')).toThrow(/Unrecognized/);
  });

  it('rejects URLs without a namespace/repo path', () => {
    expect(() => parseSlug('https://github.com/foo')).toThrow(
      /must contain a namespace and repo/
    );
  });

  it('rejects malformed http URLs', () => {
    expect(() => parseSlug('https://')).toThrow(/Invalid URL|must contain/);
  });

  it('keeps URL credentials, query strings and fragments out of its errors', () => {
    const inputs = [
      'https://user:ghp_DUMMYTOKEN@github.com/only-one',
      'https://github.com/only-one?token=ghp_DUMMYTOKEN',
      'https://user:ghp_DUMMYTOKEN@exa mple.com/o/r',
      'ftp://user:ghp_DUMMYTOKEN@github.com/o/r',
      'user:ghp_DUMMYTOKEN@github.com/o/r',
      'https://user:ghp_DUMMYTOKEN',
      'https://user:ghp_DUMMY\nTOKEN@github.com/only-one',
      'https://user:ghp_DUMMY\r\nTOKEN@exa mple.com/o/r',
      'ftp://user:ghp_DUMMY\nTOKEN@github.com/o/r'
    ];
    for (const input of inputs) {
      let message = '';
      try {
        parseSlug(input);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, input).not.toBe('');
      expect(message, input).not.toContain('ghp_DUMMY');
      expect(message, input).not.toContain('TOKEN');
    }
  });

  it('names a credential-free URL in its error by host and path', () => {
    expect(() =>
      parseSlug('https://user:ghp_DUMMY\nTOKEN@github.com/only-one')
    ).toThrow(
      'URL must contain a namespace and repo: https://github.com/only-one'
    );
  });

  it('parses a URL whose credential is wrapped across a line break', () => {
    expect(
      parseSlug('https://user:ghp_DUMMY\r\nTOKEN@github.com/owner/b')
    ).toEqual({
      host: 'github.com',
      webScheme: 'https',
      owner: 'owner',
      repo: 'b'
    });
  });
});
