import { join } from 'pathe';
import type { ForgeConfig, ForgeMapConfig } from '../config/schema.ts';
import { hostnameOf, withoutDefaultPort } from '../forges/protocol.ts';
import { checkNamespaceDepth } from '../repos/layout.ts';
import { resolveRoot } from '../utils/path.ts';
import type { ParsedSlug } from './parse.ts';

export interface ResolvedSlug {
  forgeName: string;
  forge: ForgeConfig;
  /** Namespace path — one segment on a flat forge, several where they nest. */
  owner: string;
  repo: string;
  localPath: string;
}

export interface ResolveOptions {
  config: ForgeMapConfig;
  configDir: string;
}

/**
 * Whether a forge whose `host` is `forgeHost` serves `host`. A forge's `host`
 * may carry its web port; an SSH host never names that port, so with
 * `sshHost` only the hostnames are compared — `git@host:…` and
 * `ssh://git@host:2222/…` both match a forge whose `host` is `host` or
 * `host:8443`. A web URL's host has its scheme's default port dropped
 * already, so the forge's `host` drops the same one: `host:443` and `host`
 * are one HTTPS endpoint, `host:8443` another.
 */
export function forgeServesHost(
  forgeHost: string,
  host: string,
  { sshHost, webScheme }: Pick<ParsedSlug, 'sshHost' | 'webScheme'>
): boolean {
  const endpoint = (value: string): string => {
    if (sshHost) return hostnameOf(value);
    if (webScheme) return withoutDefaultPort(value, webScheme);
    return value;
  };
  return endpoint(forgeHost).toLowerCase() === endpoint(host).toLowerCase();
}

/** The forge that serves `host`, by {@link forgeServesHost}. */
function findForgeByHost(
  forges: ForgeMapConfig['forges'],
  host: string,
  origin: Pick<ParsedSlug, 'sshHost' | 'webScheme'>
): { name: string; forge: ForgeConfig } | undefined {
  for (const [name, forge] of Object.entries(forges)) {
    if (forgeServesHost(forge.host, host, origin)) return { name, forge };
  }
  return undefined;
}

export function resolveSlug(
  parsed: ParsedSlug,
  options: ResolveOptions
): ResolvedSlug {
  const { config, configDir } = options;

  let forgeName: string;
  let forge: ForgeConfig;

  if (parsed.forgeName) {
    const candidate = config.forges[parsed.forgeName];
    if (!candidate) {
      throw new Error(
        `Forge "${parsed.forgeName}" is not defined in forgemap.config`
      );
    }
    forgeName = parsed.forgeName;
    forge = candidate;
  } else if (parsed.host) {
    const match = findForgeByHost(config.forges, parsed.host, parsed);
    if (!match) {
      throw new Error(
        `No forge configured for host "${parsed.host}". Add it to forgemap.config.ts.`
      );
    }
    forgeName = match.name;
    forge = match.forge;
  } else {
    const candidate = config.forges[config.defaultForge];
    if (!candidate) {
      throw new Error(
        `Default forge "${config.defaultForge}" is not defined in forgemap.config`
      );
    }
    forgeName = config.defaultForge;
    forge = candidate;
  }

  // Depth is a property of the forge, so it can only be checked once the slug
  // has been bound to one — which is here, not in the parser.
  const depthError = checkNamespaceDepth(forgeName, forge.type, parsed.owner);
  if (depthError) {
    throw new Error(depthError);
  }

  const root = resolveRoot(config.root, configDir);
  const localPath = join(root, forge.dir, parsed.owner, parsed.repo);

  return {
    forgeName,
    forge,
    owner: parsed.owner,
    repo: parsed.repo,
    localPath
  };
}
