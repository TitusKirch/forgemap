import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { renderConfig } from '../src/config/write.ts';

describe('renderConfig', () => {
  it('renders a protocol on any forge type and at the top level', () => {
    const out = renderConfig({
      root: '.',
      defaultForge: 'github',
      protocol: 'https',
      forges: {
        github: {
          type: 'github',
          host: 'github.com',
          dir: 'gh',
          protocol: 'ssh'
        },
        lab: { type: 'gitlab', host: 'gitlab.com', dir: 'lab' }
      }
    });
    expect(parse(out)).toMatchObject({
      protocol: 'https',
      forges: { github: { protocol: 'ssh' } }
    });
    expect(parse(out).forges.lab).not.toHaveProperty('protocol');
  });

  it('omits the top-level protocol when unset', () => {
    const out = renderConfig({
      root: '.',
      defaultForge: 'github',
      forges: { github: { type: 'github', host: 'github.com', dir: 'gh' } }
    });
    expect(out).not.toContain('protocol');
  });
});
