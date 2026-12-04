import { isDeepStrictEqual } from 'node:util';
import { parseDocument, type Document } from 'yaml';
import { readFile, writeFile } from 'node:fs/promises';
import { updateConfig } from 'c12/update';
import { basename, dirname, extname } from 'pathe';
import type { EditableConfig } from './forges.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Patch only changed nodes so sibling order, scalar style and comments survive.
function patchYaml(
  doc: Document,
  path: string[],
  before: unknown,
  after: unknown
): void {
  if (isDeepStrictEqual(before, after)) return;
  if (isRecord(before) && isRecord(after)) {
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) doc.deleteIn([...path, key]);
    }
    for (const [key, value] of Object.entries(after))
      patchYaml(doc, [...path, key], before[key], value);
  } else {
    doc.setIn(path, after);
  }
}

export async function mutateConfigFile(
  path: string,
  mutate: (config: EditableConfig) => void
): Promise<void> {
  if (/\.ya?ml$/.test(path)) {
    const doc = parseDocument(await readFile(path, 'utf8'));
    if (doc.errors.length) throw doc.errors[0];
    const before = doc.toJS() ?? {};
    const after = structuredClone(before);
    mutate(after);
    patchYaml(doc, [], before, after);
    if (!isDeepStrictEqual(doc.toJS(), after))
      throw new Error('Cannot safely update this YAML document.');
    await writeFile(path, doc.toString(), 'utf8');
    return;
  }
  if (extname(path) === '.json') {
    const current = JSON.parse(await readFile(path, 'utf8')) as EditableConfig;
    mutate(current);
    await writeFile(path, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
    return;
  }
  await updateConfig({
    cwd: dirname(path),
    configFile: basename(path),
    onCreate: () => false,
    onUpdate: (config: EditableConfig) => {
      mutate(config);
    }
  });
}
