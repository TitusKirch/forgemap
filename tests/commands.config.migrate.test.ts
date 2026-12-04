import {
  mkdtemp,
  writeFile,
  readFile,
  readdir,
  rename,
  rm,
  unlink
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import consola from 'consola';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { configCommand } from '../src/commands/config/index.ts';
import * as config from '../src/config/load.ts';
import { runCli } from './helpers/citty.ts';

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const fs = await importOriginal();
  return { ...fs, unlink: vi.fn(fs.unlink) };
});

let dir: string;
let original: string;
const source =
  "const name = 'team'; // preserve this note\nexport default () => ({root:'../projects',defaultForge:name,forges:{[name]:{type:'git',host:'host',dir:'git'}}});";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forgemap-migrate-'));
  original = join(dir, 'forgemap.config.ts');
  await writeFile(original, source);
});
afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  await rm(dir, { recursive: true, force: true });
});

it.each(['yaml', 'json'])(
  'migrates evaluated values to %s and keeps the original module',
  async (format) => {
    const before = await config.loadForgeMapConfig({ cwd: dir });
    const result = await runCli(configCommand, [
      'migrate',
      '--config',
      original,
      ...(format === 'yaml' ? [] : ['--format', format])
    ]);
    expect(result.exit).toBeUndefined();
    expect(await readFile(original + '.bak', 'utf8')).toBe(source);
    const loaded = await config.loadForgeMapConfig({ cwd: dir });
    expect(loaded.configFile).toBe(join(dir, 'forgemap.config.' + format));
    expect(loaded.config).toEqual(before.config);
    expect(await readFile(loaded.configFile!, 'utf8')).toContain(
      'https://github.com/TitusKirch/forgemap/releases/latest/download/forgemap.schema.json'
    );
  }
);

it('leaves the source and an existing backup intact on failure', async () => {
  await writeFile(original + '.bak', 'previous backup');
  const result = await runCli(configCommand, ['migrate', '--config', original]);
  expect(result.exit).toBe(1);
  expect(await readFile(original, 'utf8')).toBe(source);
  expect(await readFile(original + '.bak', 'utf8')).toBe('previous backup');
  expect((await readdir(dir)).sort()).toEqual([
    'forgemap.config.ts',
    'forgemap.config.ts.bak'
  ]);
});

it('rolls back when serialized values do not match the evaluated module', async () => {
  const dynamic = "export default {root: new Date('2026-01-01')};";
  await writeFile(original, dynamic);
  const result = await runCli(configCommand, [
    'migrate',
    '--config',
    original,
    '--format',
    'json'
  ]);
  expect(result.exit).toBe(1);
  expect(await readFile(original, 'utf8')).toBe(dynamic);
  expect(await readdir(dir)).toEqual(['forgemap.config.ts']);
});

function duringStagedValidation(change: () => Promise<void>) {
  const load = config.loadForgeMapConfig;
  vi.spyOn(config, 'loadForgeMapConfig')
    .mockImplementationOnce(load)
    .mockImplementationOnce(async (options) => {
      await change();
      return load(options);
    });
}

it.each(['in-place edit', 'rename with identical bytes'])(
  'preserves the changed source after a concurrent %s',
  async (change) => {
    const edited = source + '\n// edited';
    duringStagedValidation(async () => {
      if (change === 'in-place edit') {
        await writeFile(original, edited);
      } else {
        const replacement = join(dir, 'replacement.ts');
        await writeFile(replacement, source);
        await rename(replacement, original);
      }
    });
    const error = vi.spyOn(consola, 'error');
    const result = await runCli(configCommand, [
      'migrate',
      '--config',
      original
    ]);
    expect(result.exit).toBe(1);
    expect(error).toHaveBeenCalledWith(
      'The original config changed during migration.'
    );
    expect(await readFile(original, 'utf8')).toBe(
      change === 'in-place edit' ? edited : source
    );
    expect(await readdir(dir)).toEqual(['forgemap.config.ts']);
  }
);

it('removes its backup when the target already exists', async () => {
  const target = join(dir, 'forgemap.config.yaml');
  duringStagedValidation(() => writeFile(target, 'existing target'));
  const error = vi.spyOn(consola, 'error');
  const result = await runCli(configCommand, ['migrate', '--config', original]);
  expect(result.exit).toBe(1);
  expect(error).toHaveBeenCalledWith(expect.stringContaining('EEXIST'));
  expect(await readFile(original, 'utf8')).toBe(source);
  expect(await readFile(target, 'utf8')).toBe('existing target');
  expect((await readdir(dir)).sort()).toEqual([
    'forgemap.config.ts',
    'forgemap.config.yaml'
  ]);
});

it('rolls back both links when removing the source fails', async () => {
  vi.mocked(unlink).mockRejectedValueOnce(new Error('source is busy'));
  const error = vi.spyOn(consola, 'error');
  const result = await runCli(configCommand, ['migrate', '--config', original]);
  expect(result.exit).toBe(1);
  expect(error).toHaveBeenCalledWith('source is busy');
  expect(await readFile(original, 'utf8')).toBe(source);
  expect(await readdir(dir)).toEqual(['forgemap.config.ts']);
});

it('preserves the published config and backup on a second migration attempt', async () => {
  const first = await runCli(configCommand, ['migrate', '--config', original]);
  expect(first.exit).toBeUndefined();
  const target = join(dir, 'forgemap.config.yaml');
  const published = await readFile(target);
  const second = await runCli(configCommand, ['migrate', '--config', target]);
  expect(second.exit).toBe(1);
  expect(await readFile(target)).toEqual(published);
  expect(await readFile(original + '.bak', 'utf8')).toBe(source);
});
