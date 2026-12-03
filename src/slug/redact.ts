import type { ParsedSlug } from './parse.ts';

/**
 * A clone argument the parser accepted, named by its parsed components — host
 * and repository path, or the forge alias it was written with. Built from the
 * parse rather than the raw text, so nothing the URL parser set aside (userinfo,
 * query, fragment, a line break inside a pasted token) can reach the output.
 */
export function displaySlug(parsed: ParsedSlug): string {
  const path = `${parsed.owner}/${parsed.repo}`;
  if (parsed.host) return `${parsed.host}/${path}`;
  if (parsed.forgeName) return `${parsed.forgeName}:${path}`;
  return path;
}

const SCHEME_RE = /^[a-z][a-z\d+.-]*:\/\//i;
// Slug-shaped text with nothing that can introduce a credential: no `@` (bar
// the `git@` of an SSH remote), no query or fragment, no whitespace.
const PLAIN_RE = /^(?:git@)?[\w.:/~-]+$/;

/**
 * A clone argument in a form that is safe to print, or `undefined` when none
 * can be built and the caller has to name the argument some other way.
 *
 * A URL is rebuilt from what the WHATWG parser makes of it — scheme, host and
 * path — so userinfo, query and fragment are gone whatever they contain; the
 * parser drops line breaks before it splits the authority, so a token wrapped
 * across lines goes with the rest. Other input is shown only while it is plain
 * slug-shaped text; anything else may hold a credential and is not echoed.
 */
export function displaySlugInput(input: string): string | undefined {
  const trimmed = input.trim();
  if (SCHEME_RE.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      return `${url.protocol}//${url.host}${url.pathname}`;
    } catch {
      return undefined;
    }
  }
  return PLAIN_RE.test(trimmed) ? trimmed : undefined;
}
