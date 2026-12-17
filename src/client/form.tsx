import * as React from 'react';
import {
  ConfigError,
  type ConfigField,
  type ConfigValue,
  type ConfigView,
} from '../schema.js';
import type { ConfigClient } from './api-client.js';
import { Fields, at, setAt } from './fields.js';
import { OperationPanel } from './operations.js';
import type { ConfigDialogsAPI } from './dialogs.js';
import { ConfigModelsContext } from './model-select.js';
import type { ConfigModelSource } from './model-source.js';
import { ConfigToast } from './toast.js';
import { configListFor } from './list.js';

export type ConfigFormLayout = 'settings' | 'plugins';

class PanelBoundary extends React.Component<
  { component: React.ComponentType<any>; children: React.ReactNode },
  { error: string; component?: React.ComponentType<any> }
> {
  override state = { error: '', component: this.props.component };
  static getDerivedStateFromProps(
    props: { component: React.ComponentType<any> },
    state: { component?: React.ComponentType<any> },
  ) {
    return props.component === state.component ? null : { error: '', component: props.component };
  }
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  override render() {
    return this.state.error ? (
      <p role="alert">管理面板无法显示：{this.state.error}</p>
    ) : (
      this.props.children
    );
  }
}

interface ConfigSaveAction {
  dirty: boolean;
  save(): Promise<boolean>;
}
type ConfigSaveRegistration = (id: string, current: () => ConfigSaveAction) => () => void;

function saveShortcut(event: KeyboardEvent): boolean {
  return (
    event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.isComposing &&
    event.key.toLowerCase() === 's'
  );
}

export const CONFIG_CSS = `
.dshc-config{color:var(--color-text-primary,inherit);font:inherit;width:100%;box-sizing:border-box}
.dshc-config-card{border:1px solid var(--color-border,#8886);border-radius:12px;margin:12px 0;padding:12px;min-width:0}
.dshc-config-card summary{cursor:pointer;font-weight:600}.dshc-config-card summary:focus-visible{outline:2px solid Highlight}
.dshc-config-form{--config-label-width:0px;margin-top:16px;min-width:0}
.dshc-config-fields{border:0;margin:0;padding:0;min-width:0}
.dshc-config-item{display:grid;grid-template-columns:var(--config-label-width) minmax(0,1fr);gap:12px;align-items:start;margin:12px 0}
.dshc-config-label{padding-top:6px;white-space:nowrap}.dshc-config-label span{display:inline-block}
.dshc-config-control{min-width:0}.dshc-config-control input:not([type=checkbox]),.dshc-config-control select,.dshc-config-control textarea{width:100%;box-sizing:border-box;font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border,#8888);border-radius:6px;padding:6px}
.dshc-config-control option{color:CanvasText;background:Canvas}.dshc-config-control textarea{min-height:80px;max-width:100%;resize:vertical}
.dshc-config-group{border:1px solid var(--color-border,#8888);border-radius:10px;min-width:0;margin:16px 0;padding:0 12px}
.dshc-config-group legend{padding:0 8px;margin-left:4px;font-weight:500;max-width:100%;overflow-wrap:anywhere}
.dshc-config-group-body{display:grid;grid-template-rows:1fr}
.dshc-config-group-clip{min-height:0;overflow:hidden}.dshc-config-group-content{padding-bottom:8px}
.dshc-config-group[data-collapsible]{--config-group-height-duration:220ms;--config-group-border-duration:120ms;transition:border-color var(--config-group-border-duration) ease}
.dshc-config-group[data-collapsible]>.dshc-config-group-body{transition:grid-template-rows var(--config-group-height-duration) ease var(--config-group-border-duration)}
.dshc-config-group[data-expanded=false]{border-color:transparent;transition-delay:var(--config-group-height-duration)}
.dshc-config-group[data-expanded=false]>.dshc-config-group-body{grid-template-rows:0fr;transition-delay:0s}
.dshc-config .dshc-config-group-toggle{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:3px;padding:0;font-weight:inherit;text-align:start}
.dshc-config-group-toggle:focus-visible{outline:2px solid Highlight;outline-offset:3px}
.dshc-config-group-triangle{width:12px;height:12px;flex:none;transition:transform 180ms ease}
.dshc-config-group[data-expanded=true]>legend .dshc-config-group-triangle{transform:rotate(90deg)}
@media(prefers-reduced-motion:reduce){.dshc-config-group[data-collapsible],.dshc-config-group[data-collapsible]>.dshc-config-group-body,.dshc-config-group-triangle{transition:none}}
.dshc-config-help{font-size:12px;opacity:.7;margin-top:4px}.dshc-config-error{color:var(--color-danger,#d33);font-size:13px;overflow-wrap:anywhere}
.dshc-config-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}.dshc-config button:not([class*="arco-"]){font:inherit;color:inherit;background:transparent;border:1px solid var(--color-border,#8888);border-radius:6px;padding:6px 12px;cursor:pointer}.dshc-config button:not([class*="arco-"]):disabled{opacity:.5;cursor:default}
.dshc-config-card[data-layout=plugins] .dshc-config-save{position:sticky;top:var(--plugin-header-scroll-padding,0px);z-index:2;margin-top:0;margin-bottom:12px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l2,#8886);background:var(--dsw-alias-bg-base,Canvas);align-items:center}
.dshc-config-card[data-layout=plugins] .dshc-config-save>button[type=submit]{background:var(--dsw-alias-button-primary-fill,Highlight);color:var(--dsw-alias-label-primary-foreground,HighlightText);border-color:transparent}
.dshc-config-save-feedback{flex-basis:100%;font-size:12px}.dshc-config-save-feedback:empty{display:none}.dshc-config-save-feedback p{margin:0}
.dshc-config-item-array>.dshc-config-control{grid-column:1 / -1}
.dshc-config-array{min-width:0}.dshc-config-array>section{border-left:2px solid #8885;padding-left:8px;margin:8px 0}
.dshc-config-panel{border-top:1px solid var(--color-border,#8886);margin-top:24px;padding-top:8px;min-width:0}
.dshc-config-panel h3{font-size:1em}.dshc-config-result,.dshc-config-json{margin-top:12px;overflow-wrap:anywhere;min-width:0}
.dshc-config-result pre,.dshc-config-json pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;font-size:.9em}
.dshc-config-result img{max-width:100%}.dshc-config-json{border:1px solid var(--color-border,#8886);border-radius:8px;padding:8px}
@media(max-width:480px){.dshc-config-card{padding:8px}.dshc-config-item{gap:8px}.dshc-config-group{padding-left:8px;padding-right:8px}.dshc-config-control input,.dshc-config-control select{min-width:0}}
`;

export function ConfigCard({
  view,
  client,
  dialogs,
  layout = 'settings',
  defaultOpen = false,
  registerSave,
  onSaved,
}: {
  view: ConfigView;
  client: ConfigClient;
  dialogs?: ConfigDialogsAPI;
  layout?: ConfigFormLayout;
  defaultOpen?: boolean;
  registerSave?: ConfigSaveRegistration;
  onSaved?(): void;
}): React.ReactElement {
  const [base, setBase] = React.useState(view);
  const [draft, setDraft] = React.useState(view.value);
  const [dirty, setDirty] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [open, setOpen] = React.useState(defaultOpen);
  const form = React.useRef<HTMLDivElement>(null);
  const prefix = React.useId();
  const pendingSave = React.useRef<Promise<boolean> | undefined>(undefined);

  const embedded = new Set<string>();
  const collectPanels = (fields: ConfigField[]) => {
    for (const field of fields) {
      if (field.panel) embedded.add(field.panel);
      if (field.fields) collectPanels(field.fields);
      if (field.item) collectPanels([field.item]);
    }
  };
  collectPanels(view.template.fields);

  const renderPanel = (id: string, inline = false) => {
    const panel = view.template.panels?.find((item) => item.id === id);
    if (!panel) return null;
    if (!panel.custom) {
      return (
        <OperationPanel
          key={id}
          pluginId={view.template.id}
          panel={panel}
          client={client}
          saved={base.revision > view.revision ? base.value : view.value}
          available={view.availableOperations}
        />
      );
    }
    const Component = dialogs?.panelComponent(view.template.id, id);
    const field = panel.field;
    const bound =
      field === undefined
        ? {}
        : {
            value: at(draft, field),
            setValue: (next: ConfigValue) => {
              setDraft((current) => setAt(current, field, next));
              setDirty(true);
            },
          };
    return (
      <section key={id} className={inline ? undefined : 'dshc-config-panel'} data-config-panel={id}>
        {!inline && <h3>{panel.title}</h3>}
        {panel.description && <p className="dshc-config-help">{panel.description}</p>}
        {Component ? (
          <PanelBoundary component={Component}>
            <Component
              view={base.revision > view.revision ? base : view}
              client={client}
              {...bound}
            />
          </PanelBoundary>
        ) : (
          <p role="status">请启用插件客户端以显示此管理面板。</p>
        )}
      </section>
    );
  };

  const [, refreshDialogs] = React.useReducer((value: number) => value + 1, 0);
  React.useEffect(() => dialogs?.subscribe(refreshDialogs), [dialogs]);
  React.useEffect(() => {
    if (!dirty && view.revision >= base.revision) {
      setBase(view);
      setDraft(view.value);
    }
  }, [view, dirty, base.revision]);

  React.useLayoutEffect(() => {
    const root = form.current;
    if (!root || !open) return;
    const measure = () => {
      const widths = [...root.querySelectorAll<HTMLElement>('.dshc-config-label span')]
        .filter((label) => !label.closest('.dshc-config-group-body[aria-hidden=true]'))
        .map((label) => label.getBoundingClientRect().width);
      const width = `${Math.ceil(Math.max(0, ...widths))}px`;
      if (root.style.getPropertyValue('--config-label-width') !== width) {
        root.style.setProperty('--config-label-width', width);
      }
    };
    measure();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    root.querySelectorAll('.dshc-config-label span').forEach((label) => observer?.observe(label));
    const groups =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(() => {
            root.querySelectorAll('.dshc-config-label span').forEach((label) => observer?.observe(label));
            measure();
          });
    groups?.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-hidden'],
    });
    document.fonts?.addEventListener('loadingdone', measure);
    return () => {
      groups?.disconnect();
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
    };
  }, [open, draft, view.template]);

  const save = (): Promise<boolean> => {
    if (pendingSave.current) return pendingSave.current;
    setBusy(true);
    setError('');
    setErrors({});
    const pending = Promise.resolve().then(async () => {
      try {
        const saved = await client.update(view.template.id, draft, base.revision);
        currentSave.current.dirty = false;
        setBase(saved);
        setDraft(saved.value);
        setDirty(false);
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        if (cause instanceof ConfigError) setErrors(cause.fields);
        return false;
      } finally {
        pendingSave.current = undefined;
        setBusy(false);
      }
    });
    pendingSave.current = pending;
    return pending;
  };

  const currentSave = React.useRef<ConfigSaveAction>({ dirty, save });
  currentSave.current = { dirty, save };
  React.useLayoutEffect(
    () => registerSave?.(view.template.id, () => currentSave.current),
    [registerSave, view.template.id],
  );

  const feedback = (
    <>
      {dirty && view.revision !== base.revision && (
        <p role="status">配置已有更新；保存前请取消修改以加载最新值。</p>
      )}
      {error && (
        <p role="alert" className="dshc-config-error">
          {error}
        </p>
      )}
    </>
  );

  const actions = (
    <div className="dshc-config-actions dshc-config-save">
      <button type="submit" title="Ctrl+S 保存本页全部已修改配置" disabled={busy || !dirty}>
        {busy ? '保存中…' : '保存'}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          const latest = view.revision >= base.revision ? view : base;
          setBase(latest);
          setDraft(latest.value);
          setDirty(false);
          setError('');
          setErrors({});
        }}
      >
        取消修改
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setDraft(structuredClone(view.defaults));
          setDirty(true);
        }}
      >
        恢复默认值
      </button>
      {layout === 'plugins' && (
        <div className="dshc-config-save-feedback">
          {feedback}
          {dirty && !error && view.revision === base.revision && (
            <span role="status">有未保存的修改</span>
          )}
        </div>
      )}
    </div>
  );

  return (
    <details
      className="dshc-config-card"
      data-layout={layout}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{view.template.title}</summary>
      {view.template.description && <p>{view.template.description}</p>}
      <div className="dshc-config-form" ref={form}>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save().then((success) => {
              if (success) onSaved?.();
            });
          }}
        >
          {layout === 'plugins' && actions}
          <fieldset className="dshc-config-fields" disabled={busy}>
            <Fields
              disabled={busy}
              panel={(id) => renderPanel(id, true)}
              dialog={(field, path, id) => (
                <button
                  type="button"
                  id={id}
                  disabled={!dialogs?.hasDialog(view.template.id, field.dialog!.id, path)}
                  onClick={() => {
                    void dialogs!
                      .openDialog(view.template.id, field.dialog!.id, path)
                      .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
                  }}
                >
                  {field.dialog!.label ?? '打开配置弹窗'}
                </button>
              )}
              fields={view.template.fields}
              draft={draft}
              errors={errors}
              prefix={prefix}
              change={(path, value) => {
                setDraft((current) => setAt(current, path, value));
                setDirty(true);
              }}
            />
          </fieldset>
          {layout === 'settings' && (
            <>
              {feedback}
              {actions}
            </>
          )}
        </form>
        {view.template.panels
          ?.filter((panel) => !embedded.has(panel.id))
          .map((panel) => renderPanel(panel.id))}
      </div>
    </details>
  );
}

export function ConfigPage({
  client,
  ids,
  groupKey,
  dialogs,
  loadModels,
  layout = 'settings',
}: {
  client: ConfigClient;
  ids?: string[];
  groupKey?: string;
  dialogs?: ConfigDialogsAPI;
  loadModels?: ConfigModelSource;
  layout?: ConfigFormLayout;
}): React.ReactElement {
  const list = configListFor(client);
  const { views, status, error } = React.useSyncExternalStore(list.subscribe, list.getSnapshot);
  const visible = views.filter(
    ({ template }) =>
      (!ids || ids.includes(template.id)) &&
      (!groupKey || groupKey === template.packageName + (template.rowId ? `#${template.rowId}` : '')),
  );

  const [notice, setNotice] = React.useState<
    { id: number; text: string; success: boolean } | undefined
  >(undefined);
  const notices = React.useRef(0);
  const saves = React.useRef(new Map<string, () => ConfigSaveAction>());
  const savingAll = React.useRef<Promise<void> | undefined>(undefined);
  const saveQueued = React.useRef(false);
  const shortcutHeld = React.useRef(false);

  const notify = React.useCallback(
    (text: string, success: boolean) => setNotice({ id: ++notices.current, text, success }),
    [],
  );

  const registerSave = React.useCallback<ConfigSaveRegistration>((id, current) => {
    saves.current.set(id, current);
    return () => {
      if (saves.current.get(id) === current) saves.current.delete(id);
    };
  }, []);

  const onSaved = React.useCallback(() => {
    list.refresh();
    if (!savingAll.current) notify('配置已保存', true);
  }, [list, notify]);

  const changedCards = () =>
    [...saves.current]
      .map(([id, current]) => ({ id, action: current() }))
      .filter((entry) => entry.action.dirty);

  const saveAll = () => {
    if (savingAll.current) {
      saveQueued.current = true;
      return;
    }
    const changed = changedCards();
    if (!changed.length) {
      notify('没有未保存的配置修改', true);
      return;
    }
    setNotice(undefined);
    saveQueued.current = false;
    savingAll.current = Promise.resolve()
      .then(async () => {
        const outcomes = new Map<string, boolean>();
        let batch = changed;
        while (batch.length) {
          const results = await Promise.allSettled(batch.map((entry) => entry.action.save()));
          results.forEach((result, index) =>
            outcomes.set(batch[index].id, result.status === 'fulfilled' && result.value),
          );
          if (!saveQueued.current) break;
          saveQueued.current = false;
          batch = changedCards();
        }
        const saved = [...outcomes.values()].filter(Boolean).length;
        const failed = outcomes.size - saved;
        if (saved) list.refresh();
        const text = failed
          ? `已保存 ${saved} 项配置，${failed} 项保存失败，请检查错误提示`
          : changedCards().length
            ? `本次已保存 ${saved} 项配置，仍有新的修改未保存`
            : `已保存全部 ${saved} 项配置`;
        notify(text, failed === 0);
      })
      .finally(() => {
        savingAll.current = undefined;
        saveQueued.current = false;
      });
  };

  const keydown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      !saveShortcut(event.nativeEvent) ||
      !(event.target instanceof Element) ||
      !event.target.closest(
        'input,textarea,select,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]',
      )
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    shortcutHeld.current = true;
    saveAll();
  };

  React.useEffect(() => {
    const repeat = (event: KeyboardEvent) => {
      if (event.repeat && shortcutHeld.current && saveShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const release = () => {
      shortcutHeld.current = false;
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 's' || event.key === 'Control') release();
    };
    document.addEventListener('keydown', repeat, true);
    document.addEventListener('keyup', keyup, true);
    window.addEventListener('blur', release);
    return () => {
      release();
      document.removeEventListener('keydown', repeat, true);
      document.removeEventListener('keyup', keyup, true);
      window.removeEventListener('blur', release);
    };
  }, []);

  return (
    <ConfigModelsContext.Provider value={loadModels}>
      <div className="dshc-config" aria-keyshortcuts="Control+S" onKeyDownCapture={keydown}>
        <style data-dsh-config-css="">{CONFIG_CSS}</style>
        {status === 'loading' && (
          <p role="status">{visible.length ? '正在更新插件配置…' : '正在加载插件配置…'}</p>
        )}
        {status === 'error' && (
          <div role="alert">
            <p>插件配置加载失败：{error}</p>
            <button type="button" onClick={list.refresh}>
              重试加载配置
            </button>
          </div>
        )}
        {visible.map((view) => (
          <ConfigCard
            key={view.template.id}
            view={view}
            client={client}
            dialogs={dialogs}
            layout={layout}
            defaultOpen={layout === 'plugins' && visible.length === 1}
            registerSave={registerSave}
            onSaved={onSaved}
          />
        ))}
        {status === 'ready' && !visible.length && <p>暂无已注册的插件配置。</p>}
        {notice && (
          <ConfigToast
            key={notice.id}
            text={notice.text}
            success={notice.success}
            onDone={() =>
              setNotice((current) => (current?.id === notice.id ? undefined : current))
            }
          />
        )}
      </div>
    </ConfigModelsContext.Provider>
  );
}
