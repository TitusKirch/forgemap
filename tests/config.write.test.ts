import { describe, expect, it } from 'vitest';
import { renderConfigModule } from '../src/config/write.ts';

describe('renderConfigModule', () => {
  it('renders a protocol on any forge type and at the top level', () => {
    const out = renderConfigModule({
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
    expect(out).toContain("  protocol: 'https',");
    expect(out).toMatch(/github: \{[^}]*protocol: 'ssh'/);
    expect(out).toMatch(/lab: \{(?![^}]*protocol)[^}]*\}/);
  });

  it('omits the top-level protocol when unset', () => {
    const out = renderConfigModule({
      root: '.',
      defaultForge: 'github',
      forges: { github: { type: 'github', host: 'github.com', dir: 'gh' } }
    });
    expect(out).not.toContain('protocol');
  });
});
