import { defineCommand } from 'citty';
import consola from 'consola';
import { colors, formatTree } from 'consola/utils';
import { dirname } from 'pathe';
import { loadForgeMapConfig } from '../config/load.ts';
import { filterArg, filterRepos, resolveFilters } from '../repos/filter.ts';
import { matchRepos } from '../repos/match.ts';
import { type ScannedRepo, scanRepos } from '../repos/scan.ts';

type Format = 'auto' | 'pretty' | 'path' | 'slug';

// Three levels, like a path: forge → owner → repo.
function renderTree(repos: ScannedRepo[]): string {
  const byForge = new Map<string, Map<string, ScannedRepo[]>>();
  for (const r of repos) {
    let owners = byForge.get(r.forgeName);
    if (!owners) {
      owners = new Map();
      byForge.set(r.forgeName, owners);
    }
    const list = owners.get(r.owner);
    if (list) list.push(r);
    else owners.set(r.owner, [r]);
  }

  return formatTree(
    Array.from(byForge, ([forge, owners]) => ({
      text: colors.bold(forge),
      children: Array.from(owners, ([owner, items]) => ({
        text: owner,
        children: items.map((r) => ({
          text: `${colors.cyan(r.repo)}  ${colors.dim(r.localPath)}`
        }))
      }))
    }))
  );
}

export const listCommand = defineCommand({
  meta: {
    name: 'list',
    // `ls` is the short form every shell user already has muscle memory for,
    // so it is carried by citty's own subcommand alias (TitusKirch/forgemap#95)
    // rather than a second registry entry: citty resolves it on dispatch and
    // renders it inside the existing help row as `list, ls`. `list` stays the
    // canonical name.
    alias: 'ls',
    description:
      'List cloned repos; with a query, fuzzy-match by owner/repo and print matches'
  },
  args: {
    query: {
      type: 'positional',
      description:
        'Optional search term (matched fuzzily against <owner>/<repo>). Omit to list every repo.',
      required: false
    },
    format: {
      type: 'string',
      description:
        'Output format: auto (default), pretty, path, or slug. auto picks pretty in a TTY, path when piped.',
      default: 'auto'
    },
    filter: filterArg,
    limit: {
      type: 'string',
      description: 'Maximum number of matches to print (default: unlimited)'
    },
    config: {
      type: 'string',
      description: 'Path to the forgemap config (overrides walk-up discovery)'
    }
  },
  async run({ args, rawArgs }) {
    const loaded = await loadForgeMapConfig({ configFile: args.config });
    const configDir = loaded.configFile
      ? dirname(loaded.configFile)
      : loaded.cwd;
    const scanned = await scanRepos({ config: loaded.config, configDir });
    // Narrow before matching, so --limit counts matches within the filtered set.
    const repos = filterRepos(scanned, resolveFilters(rawArgs, args.filter));

    const limit = args.limit ? Number.parseInt(args.limit, 10) : undefined;
    // No query lists everything: Fuse treats an empty query as "match all".
    const query = args.query ?? '';
    const items = matchRepos(repos, query, limit);

    const allowed: Format[] = ['auto', 'pretty', 'path', 'slug'];
    if (!allowed.includes(args.format as Format)) {
      consola.error(
        `Invalid --format value "${args.format}". Allowed: ${allowed.join(', ')}.`
      );
      process.exitCode = 1;
      return;
    }
    const requested = args.format as Format;
    const format: Exclude<Format, 'auto'> =
      requested === 'auto'
        ? process.stdout.isTTY
          ? 'pretty'
          : 'path'
        : requested;

    if (items.length === 0) {
      if (format === 'pretty') {
        consola.info(query ? `No matches for "${query}".` : 'No repos found.');
      }
      return;
    }

    if (format === 'pretty') {
      process.stdout.write(`${renderTree(items)}\n`);
      return;
    }

    for (const item of items) {
      process.stdout.write(
        `${format === 'slug' ? item.slug : item.localPath}\n`
      );
    }
  }
});
