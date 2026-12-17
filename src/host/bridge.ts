import type { IncomingMessage, ServerResponse } from 'node:http';
import { ConfigError } from '../schema.js';
import type { ConfigStore } from './store.js';

export interface BrowserPeerLike {
  principal?: { kind?: string };
  signal?: AbortSignal;
}

export interface HostWebServerLike {
  register(route: {
    kind: 'exact' | 'prefix';
    path: string;
    auth?: 'required' | 'anonymous' | 'deny';
    handler: (
      request: IncomingMessage,
      response: ServerResponse,
      peer?: BrowserPeerLike,
    ) => void | Promise<void>;
  }): () => void;
}

export interface HostConnectionLike {
  admit?(
    request: IncomingMessage,
  ): { peer: BrowserPeerLike } | { rejection: 401 | 403 };
  authorizeIndex?(request: IncomingMessage, response: ServerResponse): boolean;
}

export interface BridgeWebRegistrar {
  register(
    prefix: string,
    handler: (request: IncomingMessage, response: ServerResponse) => void,
  ): () => void;
}

export interface InstallConfigBridgeOptions {
  prefix?: string;
  authorize?: (request: IncomingMessage, response: ServerResponse) => boolean;
}

function normalizePrefix(prefix: string): string {
  const trimmed = prefix.trim();
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
}

export function installConfigBridge(
  web: BridgeWebRegistrar,
  store: ConfigStore,
  options: InstallConfigBridgeOptions = {},
): () => void {
  const prefix = normalizePrefix(options.prefix ?? '/api/dsh-config');
  const authorize = options.authorize;
  const streams = new Set<ServerResponse>();
  const calls = new Set<AbortController>();
  const offEvents = store.subscribe(() => {
    for (const response of streams) {
      if (!response.destroyed && !response.writableEnded) {
        response.write('event: change\ndata: {}\n\n');
      }
    }
  });

  let offRoute: () => void;
  try {
    offRoute = web.register(prefix, (request: IncomingMessage, response: ServerResponse) => {
      const json = (status: number, value: unknown) => {
        if (response.destroyed || response.writableEnded) return;
        response.statusCode = status;
        response.setHeader('content-type', 'application/json');
        response.setHeader('cache-control', 'no-store');
        response.end(JSON.stringify(value));
      };

      return (async () => {
        if (authorize && !authorize(request, response)) return;

        const origin = request.headers.origin;
        if (
          request.headers['sec-fetch-site'] === 'cross-site' ||
          (origin && new URL(origin).host !== request.headers.host)
        ) {
          json(403, { ok: false, code: 'forbidden', message: 'Cross-origin config access denied' });
          return;
        }

        const path = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (request.method === 'GET' && path === `${prefix}/events`) {
          response.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
          });
          response.write('event: change\ndata: {}\n\n');
          streams.add(response);
          response.on('close', () => streams.delete(response));
          return;
        }

        if (request.method === 'GET' && path === prefix) {
          json(200, { ok: true, value: store.list() });
          return;
        }

        if (!path.startsWith(`${prefix}/`)) {
          json(404, { ok: false, code: 'not-found' });
          return;
        }

        const subPath = path.slice(prefix.length);
        const match =
          /^\/([a-z0-9][a-z0-9._-]*)(?:\/(reset)|\/operations\/([a-zA-Z0-9][a-zA-Z0-9._-]*))?$/.exec(
            subPath,
          );
        if (!match) {
          json(404, { ok: false, code: 'not-found' });
          return;
        }

        if (request.method === 'GET' && !match[2] && !match[3]) {
          json(200, { ok: true, value: store.read(match[1]) });
          return;
        }

        if (request.method !== 'POST') {
          json(405, { ok: false, code: 'method-not-allowed' });
          return;
        }

        if (!request.headers['content-type']?.startsWith('application/json')) {
          throw new ConfigError('invalid', 'JSON content type required');
        }

        let size = 0;
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
          const buffer = Buffer.from(chunk);
          size += buffer.length;
          if (size > 1024 * 1024) {
            throw new ConfigError('invalid', 'Configuration exceeds 1 MiB');
          }
          chunks.push(buffer);
        }

        let body: any;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          throw new ConfigError('invalid', 'Invalid JSON');
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new ConfigError('invalid', 'Expected JSON object');
        }

        if (match[3]) {
          const controller = new AbortController();
          calls.add(controller);
          const abort = () => {
            if (!response.writableEnded) controller.abort();
          };
          response.on('close', abort);
          try {
            json(200, {
              ok: true,
              value: await store.invoke(match[1], match[3], body, controller.signal),
            });
          } finally {
            calls.delete(controller);
            response.removeListener('close', abort);
          }
          return;
        }

        const value = match[2]
          ? await store.reset(match[1], body.expectedRevision)
          : await store.write(match[1], body.value, body.expectedRevision);
        json(200, { ok: true, value });
      })().catch((error: any) =>
        json(
          error?.code === 'conflict'
            ? 409
            : error?.code === 'not-found'
              ? 404
              : error instanceof ConfigError
                ? 400
                : 500,
          {
            ok: false,
            code: error?.code ?? 'internal',
            message: error?.message ?? 'Internal configuration error',
            fields: error?.fields,
          },
        ),
      );
    });
  } catch (error) {
    offEvents();
    throw error;
  }

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    offRoute();
    offEvents();
    for (const call of calls) call.abort();
    calls.clear();
    for (const stream of streams) stream.end();
    streams.clear();
  };
}

export interface BridgeContextLike {
  get?(name: string): unknown;
}

function rejectAuth(response: ServerResponse, status: number, code: string, message: string): false {
  if (!response.destroyed && !response.writableEnded) {
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify({ ok: false, code, message }));
  }
  return false;
}

/**
 * Mount a protected HTTP/SSE config bridge onto DSH's `webServer` service.
 * Enforces owner-peer authorization on DSH 0.2.3/0.3.0+ and falls back to
 * `connection.admit` / `connection.authorizeIndex` on older hosts.
 */
export function mountProtectedConfigBridge(
  ctx: BridgeContextLike,
  store: ConfigStore,
  prefix = '/api/dsh-config',
): () => void {
  const webServer = ctx.get?.('webServer') as HostWebServerLike | undefined;
  if (typeof webServer?.register !== 'function') {
    throw new Error('[dsh-config-api] webServer service is unavailable');
  }

  const normalized = normalizePrefix(prefix);
  let activePeer: BrowserPeerLike | undefined;

  return installConfigBridge(
    {
      register(routePrefix, handler) {
        return webServer.register({
          kind: 'prefix',
          path: routePrefix,
          auth: 'required',
          handler(request, response, peer) {
            activePeer = peer;
            try {
              return handler(request, response);
            } finally {
              activePeer = undefined;
            }
          },
        });
      },
    },
    store,
    {
      prefix: normalized,
      authorize(request, response) {
        let peer = activePeer;
        if (!peer) {
          const connection = ctx.get?.('connection') as HostConnectionLike | undefined;
          if (typeof connection?.admit === 'function') {
            const admission = connection.admit(request);
            if (admission && 'rejection' in admission) {
              return rejectAuth(
                response,
                admission.rejection,
                'forbidden',
                'Host browser authentication rejected',
              );
            }
            peer = admission?.peer;
          } else if (typeof connection?.authorizeIndex === 'function') {
            return connection.authorizeIndex(request, response);
          } else {
            return rejectAuth(
              response,
              503,
              'auth-unavailable',
              'Host browser authentication is unavailable',
            );
          }
        }

        if (!peer) {
          return rejectAuth(
            response,
            503,
            'auth-unavailable',
            'Host browser authentication is unavailable',
          );
        }
        if (peer.signal?.aborted) {
          return rejectAuth(response, 401, 'unauthorized', 'Browser session expired');
        }
        if (peer.principal && peer.principal.kind && peer.principal.kind !== 'owner') {
          return rejectAuth(response, 403, 'forbidden', 'Owner permission required');
        }
        return true;
      },
    },
  );
}
