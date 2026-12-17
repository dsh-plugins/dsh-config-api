import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ProfileDetectContext {
  baseUrl?: string;
  get?(name: string): unknown;
}

export interface DetectProfileOptions {
  profileDir?: string;
  moduleUrl?: string;
}

function isProfileDir(dir: string): boolean {
  try {
    const manifest = JSON.parse(readFileSync(join(resolve(dir), 'package.json'), 'utf8')) as {
      dsh?: { profile?: unknown };
    };
    return manifest?.dsh?.profile !== undefined;
  } catch {
    return false;
  }
}

function urlToDir(url: unknown): string | undefined {
  if (typeof url !== 'string' || !url.startsWith('file:')) return undefined;
  try {
    return fileURLToPath(new URL('.', url));
  } catch {
    return undefined;
  }
}

/**
 * Locate the active DSH profile directory from explicit override, Cordis loader
 * runtime context, plugin `import.meta.url` ancestor `node_modules`, or cwd.
 */
export function detectProfileDir(
  ctx?: ProfileDetectContext,
  opts: DetectProfileOptions = {},
): string | undefined {
  if (opts.profileDir) {
    return resolve(opts.profileDir);
  }

  const loader = ctx?.get?.('loader') as
    | { ctx?: { baseUrl?: string }; config?: { baseUrl?: string } }
    | undefined;
  for (const candidateUrl of [ctx?.baseUrl, loader?.ctx?.baseUrl, loader?.config?.baseUrl]) {
    const dir = urlToDir(candidateUrl);
    if (dir && isProfileDir(dir)) {
      return dir;
    }
  }

  if (opts.moduleUrl) {
    try {
      let dir = dirname(realpathSync(fileURLToPath(opts.moduleUrl)));
      for (let depth = 0; depth < 16; depth++) {
        if (basename(dir) === 'node_modules') {
          const parent = dirname(dir);
          if (isProfileDir(parent)) return parent;
        }
        const next = dirname(dir);
        if (next === dir) break;
        dir = next;
      }
    } catch {
      /* ignore invalid moduleUrl */
    }
  }

  let dir = process.cwd();
  for (let depth = 0; depth < 8; depth++) {
    if (isProfileDir(dir)) return dir;
    const next = dirname(dir);
    if (next === dir) break;
    dir = next;
  }

  return undefined;
}
