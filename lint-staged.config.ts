import { resolve } from 'node:path';
import type { Configuration } from 'lint-staged';

const config: Configuration = {
  '*.md': (filenames) => {
    const files = filenames.filter(
      (f) => !/(?:^|\/)(README|AGENTS)\.md$/.test(f)
    );
    return files.length > 0 ? `pnpm exec oxfmt ${files.join(' ')}` : [];
  },
  '*.{json,jsonc,yml,yaml}': (filenames) => {
    const files = filenames.filter((f) => !f.includes('pnpm-lock.yaml'));
    if (!files.length) return [];
    const format = `pnpm exec oxfmt ${files.join(' ')}`;
    return files.includes(resolve('package.json'))
      ? ['node scripts/order-root-package.mjs --write', format]
      : format;
  },
  '*.{js,ts,mjs,cjs}': (filenames) => [
    `pnpm exec oxlint --fix --deny-warnings ${filenames.join(' ')}`,
    `pnpm exec oxfmt ${filenames.join(' ')}`
  ]
};

export default config;
