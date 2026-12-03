/**
 * A clone argument in a form that is safe to print: URL userinfo
 * (`user:token@`), query strings and fragments are removed, the rest — scheme,
 * host and path — kept, so the entry stays recognisable in terminal and CI
 * logs without leaking an access token pasted along with it.
 *
 * Every `@` before the path is treated as userinfo: no namespace or repo
 * segment can contain one, so an unencoded `@` inside a password cannot leave
 * part of it behind. A bare `git@host:path` remote keeps its `git@`, which
 * names no secret.
 */
export function redactSlugInput(input: string): string {
  return (
    input
      .trim()
      // A token can ride in either; neither names the repo.
      .replace(/[?#].*$/s, '')
      // scheme://user:token@host/… → scheme://host/…
      .replace(/^([a-z][a-z\d+.-]*:\/\/).*@/i, '$1')
      // user:token@host/… written without a scheme
      .replace(/^[^/@:]+:.*@/, '')
  );
}
