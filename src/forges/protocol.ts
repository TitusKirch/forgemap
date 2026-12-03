import type {
  ForgeConfig,
  ForgeMapConfig,
  GitProtocol
} from '../config/schema.ts';

/**
 * The protocol a clone uses, highest precedence first: the per-call flag, the
 * forge's own `protocol`, then the config's top-level `protocol`. `undefined`
 * leaves the choice to the adapter — SSH for `git`, `gh` / `glab`'s own
 * setting for `github` / `gitlab`.
 */
export function resolveCloneProtocol(
  flag: GitProtocol | undefined,
  forge: ForgeConfig,
  config: Pick<ForgeMapConfig, 'protocol'>
): GitProtocol | undefined {
  return flag ?? forge.protocol ?? config.protocol;
}

/**
 * `host` without a trailing `:port` — `git.example.test:8443` becomes
 * `git.example.test`, `[2001:db8::1]:8443` becomes `[2001:db8::1]`. A forge's
 * `host` names its web endpoint, so any port on it is the HTTPS port.
 */
export function hostnameOf(host: string): string {
  return host.replace(/^(\[[^\]]*\]|[^:]*):\d+$/, '$1');
}

/**
 * The clone URL for `owner/repo` on `host` in the given protocol. The HTTPS
 * URL keeps the forge's port; the SSH target never carries it, since the
 * scp-style spelling has no port field (`host:8443:group/…` would make the
 * port part of the path) and the web port is not SSH's. A non-standard SSH
 * port belongs in `~/.ssh/config`.
 */
export function buildCloneUrl(
  host: string,
  owner: string,
  repo: string,
  protocol: GitProtocol
): string {
  if (protocol === 'https') return `https://${host}/${owner}/${repo}.git`;
  return `git@${hostnameOf(host)}:${owner}/${repo}.git`;
}
