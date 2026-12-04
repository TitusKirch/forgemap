import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as detect from '../src/install/detect.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noticePolicy, refreshUpdateCheck } from '../src/install/notice.ts';

vi.mock('../src/install/version.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/install/version.ts')>()),
  appVersion: '1.0.0'
}));

describe('update notice eligibility', () => {
  it.each([
    ['--json'],
    ['--format', 'json'],
    ['--format=json'],
    ['--version'],
    ['-v'],
    ['self-update', '--check'],
    ['--help', 'self-update']
  ])('disables both paths for %s', (...args) => {
    expect(noticePolicy(args, {}, true, '1.2.3')).toBe('off');
  });
  it.each(['CI', 'FORGEMAP_NO_UPDATE_CHECK', 'NO_UPDATE_NOTIFIER'])(
    'disables both paths with %s',
    (flag) => {
      expect(noticePolicy(['list'], { [flag]: '1' }, true, '1.2.3')).toBe(
        'off'
      );
    }
  );
  it('disables both paths for dev stamps and noninteractive stderr', () => {
    expect(noticePolicy(['list'], {}, false, '1.2.3')).toBe('off');
    expect(noticePolicy(['list'], {}, true, '1.2.3-dev.2+abcd')).toBe('off');
  });
  it.each(['cd', 'path', 'pick', 'completion'])(
    'allows only background refresh for %s',
    (command) => {
      expect(noticePolicy([command], {}, true, '1.2.3')).toBe('refresh');
      expect(noticePolicy(['--help', command], {}, true, '1.2.3')).toBe(
        'refresh'
      );
    }
  );
  it('allows the notice on an interactive normal command', () => {
    expect(noticePolicy(['list'], {}, true, '1.2.3')).toBe('notify');
  });
});

describe('on-disk update cache', () => {
  let home: string;
  let cacheDir: string;
  let cache: string;
  let marker: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'forgemap-notice-'));
    cacheDir = join(home, 'forgemap');
    cache = join(cacheDir, 'update-check.json');
    marker = join(cacheDir, 'update-check.attempt');
    mkdirSync(cacheDir);
    writeFileSync(marker, 'reserved');
    vi.stubEnv('XDG_CACHE_HOME', home);
    vi.stubEnv('CI', '');
    vi.stubEnv('FORGEMAP_NO_UPDATE_CHECK', '');
    vi.stubEnv('NO_UPDATE_NOTIFIER', '');
    vi.spyOn(detect, 'classifyInstall').mockReturnValue({
      kind: 'volta',
      writable: true,
      reason: 'Volta install',
      packageRoot: home,
      command: { bin: 'volta', args: ['install', 'forgemap@latest'] }
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(home, { recursive: true, force: true });
  });
  it('refreshes only a matching reservation, using the installed source and retaining the last notice time', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ tag_name: 'v2.0.0-rc.1' }));
    vi.stubGlobal('fetch', fetch);
    writeFileSync(
      cache,
      JSON.stringify({
        source: 'github',
        latest: '1.0.0',
        checkedAt: 1,
        lastNotifiedAt: 42
      })
    );
    await refreshUpdateCheck('unreserved');
    expect(fetch).not.toHaveBeenCalled();
    const now = Math.floor(Date.now() / 1000);
    await refreshUpdateCheck('reserved');
    expect(
      JSON.parse(readFileSync(cache, 'utf8')).checkedAt
    ).toBeGreaterThanOrEqual(now);
    expect(
      JSON.parse(readFileSync(cache, 'utf8')).checkedAt
    ).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(JSON.parse(readFileSync(cache, 'utf8'))).toEqual({
      source: 'github',
      latest: '2.0.0-rc.1',
      checkedAt: expect.any(Number),
      lastNotifiedAt: 42
    });
    await refreshUpdateCheck('reserved');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    'v2.0.0',
    '2.0.0+build',
    '02.0.0',
    '2.0.0-alpha..1',
    '2.0.0-01',
    'broken JSON'
  ])('discards a malformed cache entry (%s)', async (latest) => {
    writeFileSync(
      cache,
      latest === 'broken JSON'
        ? '{'
        : JSON.stringify({
            source: 'github',
            latest,
            checkedAt: 1,
            lastNotifiedAt: 42
          })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ tag_name: 'v3.0.0' }))
    );
    await refreshUpdateCheck('reserved');
    expect(JSON.parse(readFileSync(cache, 'utf8'))).toMatchObject({
      latest: '3.0.0',
      lastNotifiedAt: 0
    });
  });
  it('ignores a reservation over 24 hours old', async () => {
    const then = new Date(Date.now() - 86_401_000);
    utimesSync(marker, then, then);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await refreshUpdateCheck('reserved');
    expect(fetch).not.toHaveBeenCalled();
  });
});
