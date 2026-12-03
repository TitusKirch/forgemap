import type { ForgeConfig } from '../config/schema.ts';
import { mapLimit } from '../utils/concurrency.ts';
import { execCapture, execInherit, hasCommand } from '../utils/exec.ts';
import { buildCloneUrl } from './protocol.ts';
import type {
  CloneOptions,
  ForgeAdapter,
  RemoteCheckInput,
  RemoteCheckResult
} from './types.ts';

const GRAPHQL_CHUNK = 100;
const FALLBACK_CONCURRENCY = 8;
const GLAB_TIMEOUT_MS = 20_000;

const MISSING_GLAB =
  'GitLab CLI (`glab`) is not installed. Install it from https://gitlab.com/gitlab-org/cli and run `glab auth login`.';

/**
 * Pin every invocation to the forge's own host. `glab repo clone` has no
 * `--hostname` flag, and leaning on the user's global `glab config set host`
 * would make behaviour depend on state forgemap never set.
 */
function glabEnv(forge: ForgeConfig): NodeJS.ProcessEnv {
  return { GITLAB_HOST: forge.host };
}

/** Split GitLab's `full path` into namespace and project. */
function splitFullPath(
  fullPath: string
): { owner: string; repo: string } | null {
  const segments = fullPath.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  return {
    owner: segments.slice(0, -1).join('/'),
    repo: segments.at(-1)!
  };
}

/**
 * Single-project REST check. `projects/<url-encoded path>` answers with
 * `path_with_namespace`, GitLab's counterpart to GitHub's `full_name`, so a
 * differing answer is a move and a 404 is a deletion.
 */
async function checkOne(
  forge: ForgeConfig,
  owner: string,
  repo: string
): Promise<RemoteCheckResult> {
  const path = encodeURIComponent(`${owner}/${repo}`);
  const result = await execCapture('glab', ['api', `projects/${path}`], {
    timeoutMs: GLAB_TIMEOUT_MS,
    env: glabEnv(forge)
  });
  if (result.timedOut) {
    return { state: 'unknown', reason: 'glab api timed out' };
  }
  if (result.code !== 0) {
    if (/404|not found/i.test(result.stderr)) return { state: 'gone' };
    return {
      state: 'unknown',
      reason: result.stderr.trim() || `glab api exited with code ${result.code}`
    };
  }

  let fullPath: string | undefined;
  try {
    fullPath = (JSON.parse(result.stdout) as { path_with_namespace?: string })
      .path_with_namespace;
  } catch {
    fullPath = undefined;
  }
  const canonical = fullPath ? splitFullPath(fullPath) : null;
  if (!canonical) {
    return {
      state: 'unknown',
      reason: 'could not parse glab api path_with_namespace'
    };
  }
  if (canonical.owner === owner && canonical.repo === repo) {
    return { state: 'exists', canonical };
  }
  return {
    state: 'moved',
    canonical,
    canonicalUrl: `https://${forge.host}/${canonical.owner}/${canonical.repo}.git`
  };
}

function buildQuery(chunk: RemoteCheckInput[]): string {
  const fields = chunk
    .map(
      (input, i) =>
        `  r${i}: project(fullPath: ${JSON.stringify(`${input.owner}/${input.repo}`)}) { fullPath }`
    )
    .join('\n');
  return `query {\n${fields}\n}`;
}

export const gitlabAdapter: ForgeAdapter = {
  async clone({ forge, owner, repo, dest, protocol }: CloneOptions) {
    if (!(await hasCommand('glab'))) {
      throw new Error(MISSING_GLAB);
    }
    // A subgroup path goes over as one argument, exactly as `gh repo clone`
    // takes `owner/repo`. With a protocol, `glab` gets a full URL instead: it
    // clones a URL as given, bypassing its own `git_protocol`.
    const target = protocol
      ? buildCloneUrl(forge.host, owner, repo, protocol)
      : `${owner}/${repo}`;
    const { code } = await execInherit(
      'glab',
      ['repo', 'clone', target, dest],
      { env: glabEnv(forge) }
    );
    if (code !== 0) {
      throw new Error(`glab repo clone exited with code ${code}`);
    }
  },

  async checkRemote({
    forge,
    owner,
    repo
  }: RemoteCheckInput): Promise<RemoteCheckResult> {
    if (!(await hasCommand('glab'))) {
      return { state: 'unknown', reason: 'glab not installed' };
    }
    return checkOne(forge, owner, repo);
  },

  /**
   * Mirrors the GitHub adapter: one aliased GraphQL request resolves up to
   * GRAPHQL_CHUNK projects, and each miss — `null` could mean gone *or*
   * renamed — costs a single REST call to tell the two apart.
   *
   * A batch may span several configured GitLab forges, so the inputs are
   * grouped by host before they are chunked: one server must never be asked
   * about another's projects. Where the same full path exists on both — a
   * public mirror of an internal project — the wrong server would otherwise
   * answer `exists` for a project this one does not have.
   */
  async checkRemotes(inputs: RemoteCheckInput[]): Promise<RemoteCheckResult[]> {
    if (inputs.length === 0) return [];
    if (!(await hasCommand('glab'))) {
      return inputs.map(() => ({
        state: 'unknown',
        reason: 'glab not installed'
      }));
    }

    const results: (RemoteCheckResult | null)[] = Array.from(
      { length: inputs.length },
      () => null
    );

    const byHost = new Map<string, number[]>();
    inputs.forEach((input, index) => {
      const indices = byHost.get(input.forge.host);
      if (indices) indices.push(index);
      else byHost.set(input.forge.host, [index]);
    });

    for (const indices of byHost.values()) {
      for (let start = 0; start < indices.length; start += GRAPHQL_CHUNK) {
        const slice = indices.slice(start, start + GRAPHQL_CHUNK);
        const chunk = slice.map((index) => inputs[index]!);
        const res = await execCapture(
          'glab',
          ['api', 'graphql', '-f', `query=${buildQuery(chunk)}`],
          { timeoutMs: GLAB_TIMEOUT_MS, env: glabEnv(chunk[0]!.forge) }
        );
        type GraphqlData = Record<string, { fullPath?: string } | null>;
        let data: GraphqlData | null = null;
        try {
          const parsed = JSON.parse(res.stdout) as {
            data?: GraphqlData;
          } & GraphqlData;
          data = parsed.data ?? parsed;
        } catch {
          data = null;
        }
        for (let i = 0; i < chunk.length; i++) {
          const node = data?.[`r${i}`];
          const canonical = node?.fullPath
            ? splitFullPath(node.fullPath)
            : null;
          if (canonical) {
            results[slice[i]!] = { state: 'exists', canonical };
          }
          // Left null → resolved via REST fallback below.
        }
      }
    }

    const pending = results.flatMap((r, i) => (r === null ? [i] : []));
    await mapLimit(pending, FALLBACK_CONCURRENCY, async (index) => {
      const input = inputs[index]!;
      results[index] = await checkOne(input.forge, input.owner, input.repo);
    });

    return results as RemoteCheckResult[];
  }
};
