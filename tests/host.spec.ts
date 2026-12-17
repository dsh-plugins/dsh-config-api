import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ConfigError,
  ConfigStore,
  defaultConfigRoutePrefix,
  defineConfig,
  mountProtectedConfigBridge,
  registerPluginConfig,
} from '../src/host.js';

async function createTempProfile() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-config-api-test-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'test-profile', dsh: { profile: 'web' } }));
  return dir;
}

function createFakeContext(profileDir: string, services: Record<string, unknown> = {}) {
  const cleanups: Array<() => void> = [];
  const injectCallbacks: Array<{ names: string[]; cb: (ctx: any) => void }> = [];
  const ctx: any = {
    baseUrl: `file://${join(profileDir, 'index.js')}`,
    get(name: string) {
      return services[name];
    },
    effect(fn: () => (() => void) | void) {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
      return () => {};
    },
    inject(names: string[], cb: (scope: any) => void) {
      injectCallbacks.push({ names, cb });
      if (names.every((n) => services[n] !== undefined)) {
        cb(ctx);
      }
      return () => {};
    },
    dispose() {
      for (const fn of cleanups.reverse()) fn();
    },
  };
  return { ctx, cleanups };
}

describe('dsh-config-api host store & bridge', () => {
  it('registers, persists atomically, redacts passwords, handles conflicts, and runs without webServer (CLI mode)', async () => {
    const profileDir = await createTempProfile();
    const { ctx } = createFakeContext(profileDir); // NO webServer

    const template = defineConfig({
      id: 'cli-plugin',
      packageName: '@dsh-plugin/cli-plugin',
      title: 'CLI Plugin',
      fields: [
        { type: 'boolean', key: 'enabled', label: 'Enabled', default: true },
        { type: 'password', key: 'token', label: 'Token', default: 'secret-123' },
        {
          type: 'group',
          label: 'Advanced',
          collapsible: true,
          defaultCollapsed: true,
          fields: [{ type: 'number', key: 'retries', label: 'Retries', default: 2, min: 0, max: 10 }],
        },
      ],
    });

    const handle = await registerPluginConfig<{ enabled: boolean; token: string; retries: number }>(
      ctx,
      template,
    );
    expect(handle.get()).toEqual({
      value: { enabled: true, token: 'secret-123', retries: 2 },
      revision: 0,
    });

    const observed: number[] = [];
    handle.watch((snap) => observed.push(snap.revision));

    const updated = await handle.update({ retries: 5 }, 0);
    expect(updated.revision).toBe(1);
    expect(updated.value.retries).toBe(5);
    expect(observed).toEqual([1]);

    await expect(handle.update({ retries: 6 }, 0)).rejects.toMatchObject({ code: 'conflict' });

    const disk = JSON.parse(await readFile(join(profileDir, 'config', 'cli-plugin', 'config.json'), 'utf8'));
    expect(disk).toEqual({
      formatVersion: 1,
      revision: 1,
      value: { enabled: true, token: 'secret-123', retries: 5 },
    });

    ctx.dispose();
  });

  it('rejects symbolic links in config paths', async () => {
    const profileDir = await createTempProfile();
    const outside = await mkdtemp(join(tmpdir(), 'dsh-outside-'));
    await mkdir(join(profileDir, 'config'), { recursive: true });
    await symlink(outside, join(profileDir, 'config', 'symlinked'));

    const store = new ConfigStore(profileDir);
    await expect(
      store.register(
        {},
        defineConfig({
          id: 'symlinked',
          packageName: '@dsh-plugin/symlinked',
          title: 'Symlinked',
          fields: [{ type: 'text', key: 'x', label: 'X', default: '' }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'unsafe-path' });
  });

  it('mounts HTTP/SSE bridge enforcing peer principal, aborted signal, cross-origin, and operation cancellation', async () => {
    const profileDir = await createTempProfile();
    const store = new ConfigStore(profileDir);
    const { ctx } = createFakeContext(profileDir);

    const handle = await store.register<{ secret: string; count: number }>(
      ctx,
      defineConfig({
        id: 'bridge-plugin',
        packageName: '@dsh-plugin/bridge-plugin',
        title: 'Bridge Plugin',
        fields: [
          { type: 'password', key: 'secret', label: 'Secret', default: 'top-secret' },
          { type: 'number', key: 'count', label: 'Count', default: 1 },
        ],
        panels: [
          {
            id: 'tools',
            title: 'Tools',
            fields: [{ type: 'text', key: 'query', label: 'Query', default: 'ping' }],
            operations: [
              {
                id: 'ping',
                readOnly: true,
                button: { label: 'Ping' },
                result: [{ type: 'markdown', path: ['report'] }],
              },
              {
                id: 'mutate',
                requiresRevision: true,
                button: { label: 'Mutate' },
              },
            ],
          },
        ],
      }),
    );

    let abortedCalls = 0;
    handle.registerOperation('ping', async ({ input, signal }) => {
      if (signal.aborted) abortedCalls++;
      return {
        value: { report: `## Pong ${input.query}` },
        resource: { id: 'res-1', revision: 'rev-1' },
      };
    });
    handle.registerOperation('mutate', async ({ resource }) => ({
      value: { ok: true, id: resource?.id ?? null },
    }));

    let registeredHandler: ((req: any, res: any, peer?: any) => void) | undefined;
    const { ctx: webCtx } = createFakeContext(profileDir, {
      webServer: {
        register(route: any) {
          registeredHandler = route.handler;
          return () => {
            registeredHandler = undefined;
          };
        },
      },
    });

    let currentPeer: any = { principal: { kind: 'owner' }, signal: new AbortController().signal };
    const server = createServer((req, res) => {
      registeredHandler?.(req, res, currentPeer);
    });
    const disposeBridge = mountProtectedConfigBridge(
      webCtx,
      store,
      defaultConfigRoutePrefix('bridge-plugin'),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}${defaultConfigRoutePrefix('bridge-plugin')}`;

    try {
      // 1. Owner GET list redacts secret
      const listRes = await fetch(base);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as any;
      expect(listJson.ok).toBe(true);
      expect(listJson.value[0].value.secret).toMatchObject({ set: true });
      expect(listJson.value[0].value.secret.$secret).toBeTypeOf('string');
      expect(JSON.stringify(listJson)).not.toContain('top-secret');

      // 2. Non-owner rejected 403
      currentPeer = { principal: { kind: 'guest' }, signal: new AbortController().signal };
      const guestRes = await fetch(base);
      expect(guestRes.status).toBe(403);

      // 3. Aborted peer rejected 401
      const aborted = new AbortController();
      aborted.abort();
      currentPeer = { principal: { kind: 'owner' }, signal: aborted.signal };
      const abortedRes = await fetch(base);
      expect(abortedRes.status).toBe(401);

      // 4. Cross-site rejected 403
      currentPeer = { principal: { kind: 'owner' }, signal: new AbortController().signal };
      const crossRes = await fetch(base, { headers: { 'sec-fetch-site': 'cross-site' } });
      expect(crossRes.status).toBe(403);

      // 5. Write preserves redacted password token & updates count
      const token = listJson.value[0].value.secret;
      const writeRes = await fetch(`${base}/bridge-plugin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 0, value: { secret: token, count: 9 } }),
      });
      expect(writeRes.status).toBe(200);
      expect(handle.get().value).toEqual({ secret: 'top-secret', count: 9 });

      // 6. Operation requiresRevision check + valid invocation
      const missingRevRes = await fetch(`${base}/bridge-plugin/operations/mutate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: { query: 'hi' } }),
      });
      expect(missingRevRes.status).toBe(400);

      const pingRes = await fetch(`${base}/bridge-plugin/operations/ping`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: { query: 'hello' } }),
      });
      expect(pingRes.status).toBe(200);
      expect(await pingRes.json()).toEqual({
        ok: true,
        value: { value: { report: '## Pong hello' }, resource: { id: 'res-1', revision: 'rev-1' } },
      });
      expect(abortedCalls).toBe(0);
    } finally {
      disposeBridge();
      ctx.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
