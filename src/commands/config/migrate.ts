import { link, mkdtemp, open, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { defineCommand } from 'citty';
import consola from 'consola';
import { isModuleConfig, loadForgeMapConfig } from '../../config/load.ts';
import { renderConfig } from '../../config/write.ts';

async function migrate(
  configFile: string | undefined,
  format: string
): Promise<void> {
  if (format !== 'json' && format !== 'yaml')
    throw new Error('Choose --format yaml or json.');
  const loaded = await loadForgeMapConfig({ configFile });
  const source = loaded.configFile;
  if (!source || !isModuleConfig(source))
    throw new Error('Migration requires an existing TS or JS config.');
  const target = source.slice(0, -extname(source).length) + '.' + format;
  const backup = source + '.bak';
  const scratch = await mkdtemp(join(dirname(source), '.forgemap-migrate-'));
  const staged = join(scratch, basename(target));
  let published = false;
  let backedUp = false;
  try {
    await using originalFile = await open(source, 'r');
    const originalStat = await originalFile.stat({ bigint: true });
    const original = await originalFile.readFile();
    await writeFile(staged, renderConfig(loaded.config, format), {
      mode: Number(originalStat.mode & 0o777n)
    });
    const checked = await loadForgeMapConfig({ configFile: staged });
    if (!isDeepStrictEqual(checked.config, loaded.config))
      throw new Error('Converted config loads with different values.');
    // link fails if another writer already owns either destination.
    await link(source, backup);
    backedUp = true;
    await using backupFile = await open(backup, 'r');
    const backupStat = await backupFile.stat({ bigint: true });
    if (
      backupStat.dev !== originalStat.dev ||
      backupStat.ino !== originalStat.ino ||
      !original.equals(await backupFile.readFile())
    )
      throw new Error('The original config changed during migration.');
    await link(staged, target);
    published = true;
    await unlink(source);
  } catch (error) {
    if (published) await unlink(target);
    if (backedUp) await unlink(backup);
    throw error;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  consola.success(
    `Wrote ${target}. Original source and comments are preserved in ${backup}.`
  );
}

export const configMigrateCommand = defineCommand({
  meta: {
    name: 'migrate',
    description:
      'Convert an existing TS or JS config and keep the original as a .bak file'
  },
  args: {
    config: { type: 'string', description: 'Path to the config to migrate' },
    format: {
      type: 'string',
      description: 'Output format (yaml or json)',
      default: 'yaml'
    }
  },
  async run({ args }) {
    try {
      await migrate(args.config, args.format);
    } catch (error) {
      consola.error((error as Error).message);
      process.exitCode = 1;
    }
  }
});
