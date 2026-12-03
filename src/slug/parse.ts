import { displaySlugInput } from './redact.ts';

export interface ParsedSlug {
  /** Forge alias if explicitly specified via `<forge>:<namespace>/<repo>` */
  forgeName?: string;
  /** Host if extracted from URL/SSH form */
  host?: string;
  /**
   * Set when {@link host} came from an SSH spelling (`git@host:…` or
   * `ssh://…`). The host is then a bare hostname — any port in an `ssh://`
   * URI is an SSH port, says nothing about the forge, and is dropped — and it
   * matches a forge by hostname only.
   */
  sshHost?: true;
  /**
   * The scheme of an `http://` or `https://` URL. {@link host} is then the
   * URL's authority with that scheme's default port already dropped, and the
   * resolver drops the same default port from a forge's `host` before
   * comparing the two.
   */
  webScheme?: 'http' | 'https';
  /**
   * Everything before the repo segment, joined with `/`: one segment on a flat
   * forge (`kirchDev`), several on one whose namespaces nest (`group/sub`).
   * How deep it may go depends on the forge, which this parser deliberately
   * knows nothing about — {@link ../slug/resolve.ts} binds the two and checks.
   */
  owner: string;
  repo: string;
}

const SEGMENT = String.raw`[\w.-]+`;
const SHORT_RE = new RegExp(`^(${SEGMENT}(?:/${SEGMENT})*)/(${SEGMENT})$`);
const NAMED_RE = new RegExp(
  `^(${SEGMENT}):(${SEGMENT}(?:/${SEGMENT})*)/(${SEGMENT})$`
);
const SSH_RE = new RegExp(
  `^git@(${SEGMENT}):(${SEGMENT}(?:/${SEGMENT})*)/(${SEGMENT}?)(?:\\.git)?$`
);

function stripGitSuffix(repo: string): string {
  return repo.endsWith('.git') ? repo.slice(0, -4) : repo;
}

/**
 * Split `<namespace…>/<repo>` into its two halves: the **last** segment is the
 * repo, everything before it the namespace. Collapses to today's result
 * whenever there are exactly two segments.
 */
function splitPath(segments: string[]): { owner: string; repo: string } {
  return {
    owner: segments.slice(0, -1).join('/'),
    repo: stripGitSuffix(segments.at(-1)!)
  };
}

/**
 * Whether the input is *shaped* like a strict slug. Every form
 * {@link parseSlug} accepts — `namespace/repo`, `forge:namespace/repo`, SSH
 * and URL — contains a `/`, so a bare term like `gild` can never be one and is
 * free to be treated as a fuzzy query instead.
 */
export function looksLikeSlug(input: string): boolean {
  return input.trim().includes('/');
}

export function parseSlug(input: string): ParsedSlug {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Slug is empty');
  }

  // git@host:namespace…/repo(.git)
  const ssh = SSH_RE.exec(trimmed);
  if (ssh) {
    return {
      host: ssh[1],
      sshHost: true,
      ...splitPath([...ssh[2]!.split('/'), ssh[3]!])
    };
  }

  // https://host/namespace…/repo(.git), http://… or ssh://[user@]host[:port]/…
  const scheme = /^(https?|ssh):\/\//.exec(trimmed);
  if (scheme) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      // Unparsable, so there is no safe form of it to show.
      throw new Error('Invalid URL');
    }
    // `ssh:///group/repo` parses with an empty hostname; without a host the
    // resolver would fall through to the default forge and clone the wrong
    // repository.
    if (!url.hostname) {
      throw new Error(`URL must contain a host: ${displaySlugInput(trimmed)}`);
    }
    const isSsh = scheme[1] === 'ssh';
    let segments = url.pathname.split('/').filter(Boolean);
    // GitLab hangs everything the web UI offers off a `/-/` separator
    // (`…/repo/-/merge_requests/1`). Pasting from the browser is why the URL
    // form exists at all, so cut there rather than parsing the tail. An SSH
    // URI is a clone target, never a browser link: like the scp spelling, it
    // keeps every segment.
    if (!isSsh) {
      const separator = segments.indexOf('-');
      if (separator !== -1) segments = segments.slice(0, separator);
    }
    if (segments.length < 2) {
      throw new Error(
        `URL must contain a namespace and repo: ${displaySlugInput(trimmed)}`
      );
    }
    if (isSsh) {
      return { host: url.hostname, sshHost: true, ...splitPath(segments) };
    }
    return {
      host: url.host,
      webScheme: scheme[1] as 'http' | 'https',
      ...splitPath(segments)
    };
  }

  // forge:namespace…/repo
  const named = NAMED_RE.exec(trimmed);
  if (named) {
    return {
      forgeName: named[1],
      ...splitPath([...named[2]!.split('/'), named[3]!])
    };
  }

  // namespace…/repo
  const short = SHORT_RE.exec(trimmed);
  if (short) {
    return splitPath([...short[1]!.split('/'), short[2]!]);
  }

  // Errors are printed — never echo a pasted credential back (#136).
  const shown = displaySlugInput(trimmed);
  throw new Error(
    shown ? `Unrecognized slug format: ${shown}` : 'Unrecognized slug format'
  );
}
