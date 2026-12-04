import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  classifyInstall,
  formatCommand,
  PACKAGE_NAME,
  resolveBinary,
  updateBlocker
} from './detect.ts';
import {
  fetchLatestVersion,
  versionSource,
  type VersionSource
} from './registry.ts';
import { appVersion, isDevVersion, isOutdated } from './version.ts';

const DAY = 86_400;
const CACHE = 'update-check.json';
const ATTEMPT = 'update-check.attempt';
export const REFRESH_COMMAND = '__refresh-update-check';

interface UpdateCache {
  source: VersionSource;
  latest: string;
  checkedAt: number;
  lastNotifiedAt: number;
}

function cacheDirectory(): string {
  const xdg = process.env.XDG_CACHE_HOME;
  return join(
    xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.cache'),
    'forgemap'
  );
}

function readSmallFile(path: string): string | undefined {
  // A FIFO must not block the foreground command while we open it for fstat.
  const fd = openSync(
    path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0)
  );
  try {
    const stat = fstatSync(fd);
    if (stat.isFile() && stat.size <= 4096) return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function readCache(
  dir: string,
  source: VersionSource
): UpdateCache | undefined {
  try {
    const raw = readSmallFile(join(dir, CACHE));
    if (!raw) return;
    const cache = JSON.parse(raw) as UpdateCache;
    if (
      cache?.source === source &&
      isReleaseVersion(cache.latest) &&
      Number.isSafeInteger(cache.checkedAt) &&
      cache.checkedAt >= 0 &&
      Number.isSafeInteger(cache.lastNotifiedAt) &&
      cache.lastNotifiedAt >= 0
    )
      return cache;
  } catch {
    // Invalid or unreadable cache entries count as misses.
  }
}

function isReleaseVersion(value: unknown): value is string {
  if (typeof value !== 'string' || value !== value.trim()) return false;
  const match =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9.-]+))?$/.exec(
      value
    );
  return Boolean(
    match &&
    (!match[4] ||
      match[4].split('.').every((id) => id.length > 0 && !/^0\d+$/.test(id)))
  );
}

function replaceFile(path: string, text: string): void {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
function recent(at: number, now: number): boolean {
  return at > 0 && at <= now && now - at < DAY;
}

// Day-specific locks expire after a crash. Check yesterday's too so a writer
// crossing midnight still excludes competing read-modify-write operations.
function withCacheLock<T>(dir: string, action: () => T): T | undefined {
  const day = Math.floor(nowSeconds() / DAY);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, `update-check.${day}.lock`);
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch {
    return;
  }
  try {
    const previous = lstatSync(join(dir, `update-check.${day - 1}.lock`), {
      throwIfNoEntry: false
    });
    if (previous && recent(Math.floor(previous.mtimeMs / 1000), nowSeconds()))
      return;
    if (day === Math.floor(nowSeconds() / DAY)) return action();
  } finally {
    rmdirSync(lock);
  }
}

export function noticePolicy(
  args: string[],
  env: NodeJS.ProcessEnv,
  stderrIsTty: boolean,
  version: string
): 'off' | 'refresh' | 'notify' {
  if (
    !stderrIsTty ||
    env.CI ||
    env.FORGEMAP_NO_UPDATE_CHECK === '1' ||
    env.NO_UPDATE_NOTIFIER === '1' ||
    isDevVersion(version)
  )
    return 'off';
  const command = args.find((arg) => !arg.startsWith('-'));
  if (
    command === 'self-update' ||
    args.some(
      (arg, index) =>
        arg === '--json' ||
        arg === '--version' ||
        arg === '-v' ||
        arg === '--format=json' ||
        (arg === '--format' && args[index + 1] === 'json')
    )
  )
    return 'off';
  return ['cd', 'path', 'pick', 'completion'].includes(command ?? '')
    ? 'refresh'
    : 'notify';
}

function attemptIsRecent(path: string, now: number): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return Boolean(
    stat?.isFile() && recent(Math.floor(stat.mtimeMs / 1000), now)
  );
}

function availableInstall() {
  const install = classifyInstall(resolveBinary(process.argv[1]));
  if (!install.command || updateBlocker(install)) return;
  return {
    source: versionSource(install.kind),
    command: formatCommand(install.command)
  };
}

export function afterCommand(args: string[]): void {
  try {
    const policy = noticePolicy(
      args,
      process.env,
      Boolean(process.stderr.isTTY),
      appVersion
    );
    if (policy === 'off') return;
    const install = availableInstall();
    const binary = process.argv[1];
    if (!install || !binary) return;
    const dir = cacheDirectory();
    const marker = join(dir, ATTEMPT);
    function due(cache: UpdateCache | undefined, now: number) {
      return {
        notify:
          policy === 'notify' &&
          cache &&
          isOutdated(appVersion, cache.latest) &&
          !recent(cache.lastNotifiedAt, now),
        refresh:
          !recent(cache?.checkedAt ?? 0, now) && !attemptIsRecent(marker, now)
      };
    }
    const pending = due(readCache(dir, install.source), nowSeconds());
    if (!pending.notify && !pending.refresh) return;
    const ticket = withCacheLock(dir, () => {
      const now = nowSeconds();
      const cache = readCache(dir, install.source);
      const pending = due(cache, now);
      if (pending.notify && cache) {
        replaceFile(
          join(dir, CACHE),
          JSON.stringify({ ...cache, lastNotifiedAt: now })
        );
        process.stderr.write(
          `ℹ forgemap ${cache.latest} is available (you have ${appVersion}). Run ${install.command}\n`
        );
      }
      if (!pending.refresh) return;
      const ticket = randomUUID();
      replaceFile(marker, ticket);
      return ticket;
    });
    if (ticket) {
      const child = spawn(process.execPath, [binary, REFRESH_COMMAND, ticket], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.on('error', () => {
        /* Keep the attempt even when spawning fails. */
      });
      child.unref();
    }
  } catch {
    // An optional update notice cannot change the foreground command's result.
  }
}

export async function refreshUpdateCheck(
  ticket: string | undefined
): Promise<void> {
  try {
    // The parent checked the user's TTY before detaching our stdio.
    if (!ticket || noticePolicy([], process.env, true, appVersion) === 'off')
      return;
    const install = availableInstall();
    if (!install) return;
    const dir = cacheDirectory();
    const marker = join(dir, ATTEMPT);
    const reserved = withCacheLock(dir, () => {
      if (
        !attemptIsRecent(marker, nowSeconds()) ||
        readSmallFile(marker) !== ticket
      )
        return false;
      replaceFile(marker, '');
      return true;
    });
    if (!reserved) return;
    const { version } = await fetchLatestVersion(PACKAGE_NAME, install.source);
    if (!isReleaseVersion(version)) return;
    withCacheLock(dir, () => {
      const previous = readCache(dir, install.source);
      const entry: UpdateCache = {
        source: install.source,
        latest: version,
        checkedAt: nowSeconds(),
        lastNotifiedAt: previous?.lastNotifiedAt ?? 0
      };
      replaceFile(join(dir, CACHE), JSON.stringify(entry));
    });
  } catch {
    // Preserve the last successful lookup and the attempt marker on failure.
  }
}
