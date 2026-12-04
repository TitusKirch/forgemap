import { PACKAGE_NAME, type InstallKind } from './detect.ts';
import { parseVersion } from './version.ts';

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';
const DEFAULT_TIMEOUT_MS = 5_000;

export interface LatestLookup {
  version: string | null;
  /** Why the lookup failed, or null when `version` is set. */
  error: string | null;
}

/** Set `FORGEMAP_REGISTRY` to point at a mirror or a private registry. */
function registryBase(): string {
  const configured = process.env.FORGEMAP_REGISTRY?.trim();
  return (configured || DEFAULT_REGISTRY).replace(/\/+$/, '');
}

/** Set `FORGEMAP_REGISTRY_TIMEOUT_MS` to override the default 5 000 ms. */
function timeoutMs(): number {
  const raw = process.env.FORGEMAP_REGISTRY_TIMEOUT_MS;
  if (!raw) return DEFAULT_TIMEOUT_MS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

export type VersionSource = 'npm' | 'github';

export function versionSource(kind: InstallKind): VersionSource {
  return ['npm-global', 'pnpm-global', 'yarn-global', 'bun-global'].includes(
    kind
  )
    ? 'npm'
    : 'github';
}

export async function fetchLatestVersion(
  packageName: string = PACKAGE_NAME,
  source: VersionSource = 'npm'
): Promise<LatestLookup> {
  const npm = source === 'npm';
  const provider = npm ? 'the registry' : 'GitHub Releases';
  const url = npm
    ? `${registryBase()}/${packageName}/latest`
    : 'https://api.github.com/repos/TitusKirch/forgemap/releases/latest';
  const timeout = npm ? timeoutMs() : DEFAULT_TIMEOUT_MS;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeout),
      headers: { accept: 'application/json' }
    });
    if (!response.ok)
      return {
        version: null,
        error: `${provider} responded ${response.status}`
      };
    const body = (await response.json()) as {
      version?: unknown;
      tag_name?: unknown;
    };
    const value = npm ? body?.version : body?.tag_name;
    if (
      typeof value !== 'string' ||
      value !== value.trim() ||
      !parseVersion(value)
    )
      return { version: null, error: `${provider} answer carried no version` };
    return { version: value.replace(/^v/, ''), error: null };
  } catch (error) {
    const failure = error as Error;
    return {
      version: null,
      error:
        failure.name === 'TimeoutError'
          ? `${provider} did not answer within ${timeout} ms`
          : failure.message
    };
  }
}
