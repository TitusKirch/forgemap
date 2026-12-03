import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { defineCommand } from 'citty';
import consola from 'consola';
import { dirname } from 'pathe';
import { loadForgeMapConfig } from '../config/load.ts';
import type { GitProtocol } from '../config/schema.ts';
import { resolveCloneProtocol } from '../forges/protocol.ts';
import { getForgeAdapter } from '../forges/registry.ts';
import { appendCachedRepo } from '../repos/cache.ts';
import { parseSlug } from '../slug/parse.ts';
import { redactSlugInput } from '../slug/redact.ts';
import { resolveSlug } from '../slug/resolve.ts';

type CloneOutcome = 'cloned' | 'skipped';

interface CloneContext {
  loaded: Awaited<ReturnType<typeof loadForgeMapConfig>>;
  configDir: string;
  /** `--ssh` / `--https`, applied to every entry of the call. */
  flag: GitProtocol | undefined;
}

/**
 * Clone one argument. Throws on an invalid slug, an unconfigured host or a
 * failed clone; the caller decides what a failure means for the rest of the
 * call.
 */
async function cloneOne(
  input: string,
  ctx: CloneContext
): Promise<CloneOutcome> {
  const { loaded, configDir } = ctx;
  const parsed = parseSlug(input);
  const resolved = resolveSlug(parsed, {
    config: loaded.config,
    configDir
  });

  const protocol = resolveCloneProtocol(
    ctx.flag,
    resolved.forge,
    loaded.config
  );

  if (existsSync(resolved.localPath)) {
    consola.info(`Already cloned at ${resolved.localPath}`);
    return 'skipped';
  }

  await mkdir(dirname(resolved.localPath), { recursive: true });

  const adapter = getForgeAdapter(resolved.forge.type);
  await adapter.clone({
    forge: resolved.forge,
    owner: resolved.owner,
    repo: resolved.repo,
    dest: resolved.localPath,
    protocol
  });

  // Keep the scan cache hot so the next `list`/`cd`/`status` doesn't
  // pay for an invalidation walk just because we added one repo.
  await appendCachedRepo(
    { config: loaded.config, configDir },
    {
      forgeName: resolved.forgeName,
      forge: resolved.forge,
      owner: resolved.owner,
      repo: resolved.repo,
      localPath: resolved.localPath,
      slug: `${resolved.owner}/${resolved.repo}`
    }
  );

  consola.success(
    `Cloned ${resolved.owner}/${resolved.repo} → ${resolved.localPath}`
  );
  return 'cloned';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const cloneCommand = defineCommand({
  meta: {
    name: 'clone',
    description: 'Clone one or more repos into the configured local layout'
  },
  args: {
    slug: {
      type: 'positional',
      description:
        'owner/repo, forge:owner/repo, or full URL — several, space-separated, are cloned one after the other',
      required: true
    },
    ssh: {
      type: 'boolean',
      description:
        'Clone every repo over SSH, overriding the configured protocol',
      default: false
    },
    https: {
      type: 'boolean',
      description:
        'Clone every repo over HTTPS, overriding the configured protocol',
      default: false
    },
    config: {
      type: 'string',
      description: 'Path to forgemap.config.ts (overrides walk-up discovery)'
    }
  },
  async run({ args }) {
    if (args.ssh && args.https) {
      consola.error('--ssh and --https are mutually exclusive.');
      process.exitCode = 1;
      return;
    }

    // citty maps the first positional onto `slug` and keeps every positional
    // in `_`; fall back to `slug` for callers that hand in args directly.
    const inputs = args._.length > 0 ? args._.map(String) : [args.slug];

    const loaded = await loadForgeMapConfig({ configFile: args.config });
    const configDir = loaded.configFile
      ? dirname(loaded.configFile)
      : loaded.cwd;

    let flag: GitProtocol | undefined;
    if (args.ssh) flag = 'ssh';
    else if (args.https) flag = 'https';

    const ctx: CloneContext = { loaded, configDir, flag };

    // A single clone keeps its original contract: a failure propagates.
    if (inputs.length === 1) {
      await cloneOne(inputs[0]!, ctx);
      return;
    }

    // Several clones: sequential, in argument order, and a failure stops
    // only its own entry (TitusKirch/forgemap#136). Entries are reported by
    // their redacted form: a pasted URL may carry an access token, and the
    // summary lands in terminal and CI logs.
    const cloned: string[] = [];
    const skipped: string[] = [];
    const failed: string[] = [];
    for (const input of inputs) {
      const label = redactSlugInput(input);
      try {
        const outcome = await cloneOne(input, ctx);
        (outcome === 'cloned' ? cloned : skipped).push(label);
      } catch (error) {
        // A nested message may still echo the raw argument; print none of it.
        const message = errorMessage(error).replaceAll(input.trim(), label);
        consola.error(`${label}: ${message}`);
        failed.push(label);
      }
    }

    consola.log('');
    consola.log(
      `${cloned.length} cloned, ${skipped.length} skipped, ${failed.length} failed`
    );
    if (cloned.length > 0) consola.log(`Cloned:  ${cloned.join(' ')}`);
    if (skipped.length > 0) consola.log(`Skipped: ${skipped.join(' ')}`);
    if (failed.length > 0) consola.log(`Failed:  ${failed.join(' ')}`);

    if (failed.length > 0) process.exitCode = 1;
  }
});
