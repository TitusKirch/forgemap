import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'pathe';
import { stringify } from 'yaml';
import { findConfigIn } from './load.ts';
import type { ForgeMapConfig } from './schema.ts';

const SCHEMA =
  'https://github.com/TitusKirch/forgemap/releases/latest/download/forgemap.schema.json';

export function renderConfig(
  config: ForgeMapConfig,
  format: 'yaml' | 'json' = 'yaml'
): string {
  if (format === 'json')
    return JSON.stringify({ $schema: SCHEMA, ...config }, null, 2) + '\n';
  return `# yaml-language-server: $schema=${SCHEMA}\n${stringify(config)}`;
}

export async function writeConfigFile(
  config: ForgeMapConfig,
  options: { outDir: string; path?: string; force?: boolean }
): Promise<{ path: string } | null> {
  const target = resolve(
    options.path ?? join(options.outDir, 'forgemap.config.yaml')
  );
  const existing = findConfigIn(dirname(target));
  if (existing && existing !== target)
    throw new Error(
      `Config already exists at ${existing}. Use that file or run forgemap config migrate.`
    );
  await mkdir(dirname(target), { recursive: true });
  try {
    await writeFile(target, renderConfig(config), {
      flag: options.force ? 'w' : 'wx'
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
    throw error;
  }
  return { path: target };
}
