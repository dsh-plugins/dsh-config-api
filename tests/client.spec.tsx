import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  ConfigError,
  defineConfig,
  type ConfigView,
} from '../src/index.js';
import {
  createConfigModelSource,
  MarkdownView,
  mountPluginConfig,
} from '../src/client.js';

describe('dsh-config-api client UI & lazy mount', () => {
  it('mounts slot with zero startup network calls, renders & saves lazily, and closes SSE on unmount', async () => {
    const template = defineConfig({
      id: 'demo-plugin',
      packageName: '@dsh-plugin/demo-plugin',
      title: 'Demo Config',
      fields: [
        { type: 'text', key: 'endpoint', label: 'Endpoint', default: 'https://example.com' },
        { type: 'boolean', key: 'enabled', label: 'Enabled', default: true },
      ],
      panels: [
        {
          id: 'diag',
          title: 'Diagnostics',
          fields: [{ type: 'text', key: 'target', label: 'Target', default: 'test' }],
          operations: [
            {
              id: 'check',
              readOnly: true,
              button: { label: 'Run Check', success: 'Checked' },
              result: [{ type: 'markdown', path: ['md'] }],
            },
          ],
        },
      ],
    });

    let currentView: ConfigView = {
      template,
      value: { endpoint: 'https://example.com', enabled: true },
      defaults: { endpoint: 'https://example.com', enabled: true },
      revision: 0,
      availableOperations: ['check'],
    };

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/dsh-config/demo-plugin' && !init?.method) {
        return {
          status: 200,
          json: async () => ({ ok: true, value: [currentView] }),
        };
      }
      if (url === '/api/dsh-config/demo-plugin/demo-plugin' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        currentView = {
          ...currentView,
          value: body.value,
          revision: body.expectedRevision + 1,
        };
        return {
          status: 200,
          json: async () => ({ ok: true, value: currentView }),
        };
      }
      if (url === '/api/dsh-config/demo-plugin/demo-plugin/operations/check') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            value: {
              value: {
                md: '### Result\n\n- **Status**: `OK`\n- [Docs](https://example.com) and [Bad](javascript:alert(1))',
              },
            },
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const eventSources: Array<{ url: string; closed: boolean; close: () => void; addEventListener: () => void }> = [];
    class FakeEventSource {
      closed = false;
      url: string;
      constructor(url: string) {
        this.url = url;
        eventSources.push(this);
      }
      addEventListener() {}
      close() {
        this.closed = true;
      }
    }

    (globalThis as any).window.fetch = fetchMock;
    (globalThis as any).EventSource = FakeEventSource;

    let registeredComp: ((props?: { view?: string }) => React.ReactElement | null) | undefined;
    const cleanups: Array<() => void> = [];
    const ctx: any = {
      slots: {
        inject(_slot: string, cb: () => () => void) {
          const off = cb();
          return off;
        },
        register(_meta: any, comp: any) {
          registeredComp = comp;
          return () => {
            registeredComp = undefined;
          };
        },
      },
      effect(fn: () => (() => void) | void) {
        const off = fn();
        if (typeof off === 'function') cleanups.push(off);
      },
    };

    const mounted = mountPluginConfig(ctx, {
      id: 'demo-plugin',
      packageName: '@dsh-plugin/demo-plugin',
    });

    // Startup MUST perform 0 fetch and 0 EventSource calls!
    expect(fetchMock).not.toHaveBeenCalled();
    expect(eventSources).toHaveLength(0);
    expect(registeredComp).toBeTypeOf('function');

    // Summary view returns null
    expect(registeredComp!({ view: 'summary' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    // Mounting the config page lazily loads config and opens SSE
    const Comp = registeredComp!;
    const rendered = render(<Comp view="page" />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('https://example.com')).toBeTruthy();
    });
    expect(eventSources).toHaveLength(1);
    expect(eventSources[0].url).toBe('/api/dsh-config/demo-plugin/events');
    expect(eventSources[0].closed).toBe(false);

    // Edit & save
    const input = screen.getByLabelText('Endpoint') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://updated.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(currentView.revision).toBe(1);
      expect(currentView.value.endpoint).toBe('https://updated.example.com');
    });

    // Invoke operation & verify safe markdown rendering
    fireEvent.click(screen.getByRole('button', { name: 'Run Check' }));
    await waitFor(() => {
      expect(screen.getByText('Result')).toBeTruthy();
    });
    const docsLink = screen.getByRole('link', { name: 'Docs' });
    expect(docsLink.getAttribute('href')).toBe('https://example.com');
    expect(screen.queryByRole('link', { name: 'Bad' })).toBeNull();

    // Unmount closes EventSource immediately
    rendered.unmount();
    expect(eventSources[0].closed).toBe(true);

    mounted.dispose();
  });

  it('MarkdownView blocks unsafe protocols', () => {
    render(<MarkdownView text={'[ok](https://example.com) [xss](javascript:alert(1))'} />);
    expect(screen.getByRole('link', { name: 'ok' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'xss' })).toBeNull();
  });

  it('createConfigModelSource reads DSH 0.3 remote.models.catalog() and propagates errors', async () => {
    const sampleCatalog = {
      groups: [
        {
          id: 'openai',
          name: 'OpenAI',
          models: [
            {
              id: 'gpt-5',
              name: 'GPT-5',
              reasoning: {
                efforts: [{ id: 'high', name: 'High' }],
                defaultEffort: 'high',
              },
            },
          ],
        },
      ],
      failures: [],
    };
    const catalogMock = vi.fn(async () => ({ ok: true as const, value: sampleCatalog }));
    const ctx: any = {
      inject(names: string[], cb: (scope: any) => void) {
        if (names.includes('remote.models')) {
          cb({
            get(name: string) {
              return name === 'remote.models' ? { catalog: catalogMock } : undefined;
            },
            effect() {},
          });
        }
      },
      effect() {},
    };

    const loadModels = createConfigModelSource(ctx);
    const result = await loadModels(new AbortController().signal);
    expect(catalogMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual(sampleCatalog);

    const errCtx: any = {
      get(name: string) {
        if (name === 'remote') {
          return {
            models: {
              catalog: async () => ({
                ok: false as const,
                error: { code: 'unavailable', message: 'Backend down' },
              }),
            },
          };
        }
        return undefined;
      },
    };
    const loadErr = createConfigModelSource(errCtx);
    await expect(loadErr(new AbortController().signal)).rejects.toThrow(ConfigError);
    await expect(loadErr(new AbortController().signal)).rejects.toThrow('Backend down');
  });
});
