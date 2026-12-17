import * as React from 'react';

export interface ScrollbarProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

const CSS = `
.dshc-scrollbar{position:relative;display:flex;min-height:0;min-width:0;overflow:hidden}
.dshc-scrollbar-viewport{flex:1;min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:none;padding-right:12px}
.dshc-scrollbar-viewport::-webkit-scrollbar{display:none}
.dshc-scrollbar-content{min-width:0;display:flow-root}
.dshc-scrollbar-thumb{position:absolute;right:0;width:6px;border-radius:4px;background:var(--dsw-alias-border-l2,#8888);touch-action:none;user-select:none;cursor:default}
.dshc-scrollbar-thumb:hover,.dshc-scrollbar-thumb:active{background:var(--dsw-alias-label-secondary,#888)}
.dshc-scrollbar-thumb:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,Highlight));outline-offset:1px}
`;

export function Scrollbar({ children, className = '', ...props }: ScrollbarProps): React.ReactElement {
  const viewport = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ y: number; scroll: number } | undefined>(undefined);
  const id = React.useId();
  const [size, setSize] = React.useState({ height: 0, total: 0, top: 0 });

  const measure = React.useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const next = {
      height: element.clientHeight,
      total: element.scrollHeight,
      top: element.scrollTop,
    };
    setSize((previous) =>
      previous.height === next.height &&
      previous.total === next.total &&
      previous.top === next.top
        ? previous
        : next,
    );
  }, []);

  React.useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    if (viewport.current) observer.observe(viewport.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, [measure]);

  React.useLayoutEffect(measure, [children, measure]);

  const range = Math.max(0, size.total - size.height);
  const thumb = Math.min(size.height, Math.max(24, (size.height * size.height) / (size.total || 1)));
  const travel = size.height - thumb;
  const scroll = (top: number) => {
    if (!viewport.current) return;
    viewport.current.scrollTop = Math.max(0, Math.min(range, top));
    measure();
  };

  return (
    <div {...props} className={`dshc-scrollbar ${className}`.trim()}>
      <style>{CSS}</style>
      <div className="dshc-scrollbar-viewport" id={id} ref={viewport} onScroll={measure} tabIndex={0}>
        <div className="dshc-scrollbar-content" ref={content}>
          {children}
        </div>
      </div>
      {range > 0 && size.height > 0 && (
        <div
          className="dshc-scrollbar-thumb"
          role="scrollbar"
          tabIndex={0}
          aria-label={props['aria-label'] ?? '滚动内容'}
          aria-orientation="vertical"
          aria-controls={id}
          aria-valuemin={0}
          aria-valuemax={range}
          aria-valuenow={Math.round(size.top)}
          style={{
            height: thumb,
            top: Math.max(0, Math.min(travel, (size.top / range) * travel)),
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            drag.current = { y: event.clientY, scroll: size.top };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (drag.current && travel > 0) {
              scroll(drag.current.scroll + ((event.clientY - drag.current.y) * range) / travel);
            }
          }}
          onPointerUp={(event) => {
            drag.current = undefined;
            if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
              event.currentTarget.releasePointerCapture?.(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            drag.current = undefined;
          }}
          onLostPointerCapture={() => {
            drag.current = undefined;
          }}
          onKeyDown={(event) => {
            const steps: Record<string, number> = {
              ArrowDown: 40,
              ArrowUp: -40,
              PageDown: size.height,
              PageUp: -size.height,
              Home: -size.total,
              End: size.total,
            };
            if (event.key in steps) {
              event.preventDefault();
              scroll(size.top + steps[event.key]!);
            }
          }}
        />
      )}
    </div>
  );
}
