import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { configCommand } from '../src/commands/config/index.ts';
import { loadForgeMapConfig } from '../src/config/load.ts';
import { runCli } from './helpers/citty.ts';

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
  process.exitCode = undefined;
  await rm(dir, { recursive: true, force: true });
});

it.each(['yaml', 'json'])(
  'migrates evaluated values to %s and keeps the original module',
  async (format) => {
    const before = await loadForgeMapConfig({ cwd: dir });
    const result = await runCli(configCommand, [
      'migrate',
      '--config',
      original,
      ...(format === 'yaml' ? [] : ['--format', format])
    ]);
    expect(result.exit).toBeUndefined();
    expect(await readFile(original + '.bak', 'utf8')).toBe(source);
    const loaded = await loadForgeMapConfig({ cwd: dir });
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
