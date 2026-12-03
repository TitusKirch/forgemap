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

/** The clone URL for `owner/repo` on `host` in the given protocol. */
export function buildCloneUrl(
  host: string,
  owner: string,
  repo: string,
  protocol: GitProtocol
): string {
  if (protocol === 'https') return `https://${host}/${owner}/${repo}.git`;
  return `git@${host}:${owner}/${repo}.git`;
}
