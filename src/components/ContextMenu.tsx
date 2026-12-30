import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type ContextMenuEntry =
  | { kind: 'divider' }
  | { kind: 'label'; text: string }
  | {
      kind: 'item';
      label: string;
      icon?: ReactNode;
      onClick?: () => void;
      disabled?: boolean;
      hint?: string;
      submenu?: ContextMenuEntry[];
    };

interface MenuState {
  x: number;
  y: number;
  preferUp?: boolean;
  entries: ContextMenuEntry[];
}

interface ContextMenuContextValue {
  openMenu: (e: ReactMouseEvent, entries: ContextMenuEntry[]) => void;
  openMenuAtElement: (el: Element, entries: ContextMenuEntry[], preferUp?: boolean) => void;
  closeMenu: () => void;
}

const ContextMenuContext = createContext<ContextMenuContextValue | null>(null);

export function useContextMenu(): ContextMenuContextValue {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    throw new Error('useContextMenu must be used inside ContextMenuProvider');
  }
  return ctx;
}

function CascadingMenuPanel({
  entries,
  anchorRect,
  depth,
  onCloseAll,
}: {
  entries: ContextMenuEntry[];
  anchorRect: { left: number; right: number; top: number; bottom: number };
  depth: number;
  onCloseAll: () => void;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });
  const [activeSub, setActiveSub] = useState<{ idx: number; rect: DOMRect } | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => () => cancelCloseTimer(), []);

  useLayoutEffect(() => {
    if (!panelRef.current) return;
    const pad = 12;
    const gap = 6;
    const rect = panelRef.current.getBoundingClientRect();

    let left: number;
    let top: number;

    if (depth === 0) {
      left = anchorRect.left;
      top = anchorRect.top;
      if (left + rect.width > window.innerWidth - pad) {
        left = Math.max(pad, anchorRect.right - rect.width);
      }
      if (top + rect.height > window.innerHeight - pad) {
        top = Math.max(pad, anchorRect.bottom - rect.height);
      }
    } else {
      // Try opening to the right first; flip cleanly to the left if not enough space
      const rightSpace = window.innerWidth - pad - (anchorRect.right + gap);
      if (rightSpace >= rect.width) {
        left = anchorRect.right + gap;
      } else {
        left = Math.max(pad, anchorRect.left - gap - rect.width);
      }
      top = anchorRect.top - 6;
      if (top + rect.height > window.innerHeight - pad) {
        top = Math.max(pad, window.innerHeight - pad - rect.height);
      }
    }

    if (left < pad) left = pad;
    if (top < pad) top = pad;
    setPos({ left, top });
  }, [anchorRect.left, anchorRect.right, anchorRect.top, anchorRect.bottom, depth, entries]);

  const activeEntry = activeSub !== null ? entries[activeSub.idx] : null;
  const activeSubEntries =
    activeEntry && activeEntry.kind === 'item' ? activeEntry.submenu ?? null : null;

  return (
    <>
      <div
        ref={panelRef}
        data-ctx-menu-panel
        data-no-drag
        role="menu"
        onContextMenu={(e) => e.preventDefault()}
        onMouseEnter={cancelCloseTimer}
        style={{ left: pos.left, top: pos.top, zIndex: 100 + depth }}
        className="surface-popover submenu-enter fixed max-h-[65vh] w-[14rem] overflow-y-auto rounded-2xl p-1.5 text-ink"
      >
        {entries.map((entry, idx) => {
          if (entry.kind === 'divider') {
            return <div key={`d-${idx}`} className="my-1 border-t border-ink/[0.08]" />;
          }
          if (entry.kind === 'label') {
            return (
              <div
                key={`l-${idx}`}
                className="px-2.5 pb-1 pt-1.5 text-[0.625rem] font-bold uppercase tracking-[0.14em] text-ink/40"
              >
                {entry.text}
              </div>
            );
          }

          const hasSub = Boolean(entry.submenu && entry.submenu.length > 0);
          const isOpen = activeSub?.idx === idx;

          return (
            <button
              key={`i-${idx}`}
              type="button"
              disabled={entry.disabled}
              onMouseEnter={(e) => {
                cancelCloseTimer();
                if (hasSub) {
                  setActiveSub({ idx, rect: e.currentTarget.getBoundingClientRect() });
                } else {
                  closeTimerRef.current = window.setTimeout(() => setActiveSub(null), 110);
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (hasSub) {
                  setActiveSub({ idx, rect: e.currentTarget.getBoundingClientRect() });
                  return;
                }
                entry.onClick?.();
                onCloseAll();
              }}
              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.78125rem] font-medium transition disabled:opacity-35 ${
                isOpen
                  ? 'bg-ink/[0.08] text-ink'
                  : 'text-ink/85 hover:bg-ink/[0.07] hover:text-ink'
              }`}
            >
              {entry.icon && (
                <span className="flex h-4 w-4 shrink-0 items-center justify-center text-ink/60">
                  {entry.icon}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.hint && (
                <span className="shrink-0 tabular-nums text-[0.625rem] text-ink/40">{entry.hint}</span>
              )}
              {hasSub && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink/45" />}
            </button>
          );
        })}
      </div>

      {activeSub && activeSubEntries && activeSubEntries.length > 0 && (
        <CascadingMenuPanel
          key={`sub-${depth}-${activeSub.idx}`}
          entries={activeSubEntries}
          anchorRect={{
            left: activeSub.rect.left,
            right: activeSub.rect.right,
            top: activeSub.rect.top,
            bottom: activeSub.rect.bottom,
          }}
          depth={depth + 1}
          onCloseAll={onCloseAll}
        />
      )}
    </>
  );
}

function MobileStackedSheet({
  entries,
  onCloseAll,
}: {
  entries: ContextMenuEntry[];
  onCloseAll: () => void;
}) {
  const [stack, setStack] = useState<Array<{ title: string; entries: ContextMenuEntry[] }>>([
    { title: '', entries },
  ]);
  const current = stack[stack.length - 1];

  return (
    <div
      data-ctx-menu-panel
      data-no-drag
      role="menu"
      onClick={(e) => e.stopPropagation()}
      style={{ paddingBottom: 'max(16px, var(--safe-bottom, env(safe-area-inset-bottom, 16px)))' }}
      className="mobile-glass-drawer fixed inset-x-0 bottom-0 z-[101] flex max-h-[72vh] flex-col overflow-hidden rounded-t-3xl border-t border-ink/[0.14] text-ink shadow-2xl"
    >
      <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-ink/20" />
      {stack.length > 1 && (
        <button
          type="button"
          onClick={() => setStack((prev) => prev.slice(0, -1))}
          className="flex shrink-0 items-center gap-1.5 border-b border-ink/[0.08] px-4 py-3 text-left text-sm font-semibold text-ink"
        >
          <ChevronLeft className="h-4 w-4 text-ink/70" />
          <span className="truncate">{current.title}</span>
        </button>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {current.entries.map((entry, idx) => {
          if (entry.kind === 'divider') {
            return <div key={`d-${idx}`} className="my-1 border-t border-ink/[0.08]" />;
          }
          if (entry.kind === 'label') {
            return (
              <div
                key={`l-${idx}`}
                className="px-3 pb-1 pt-2 text-[0.65rem] font-bold uppercase tracking-[0.14em] text-ink/45"
              >
                {entry.text}
              </div>
            );
          }
          const hasSub = Boolean(entry.submenu && entry.submenu.length > 0);
          return (
            <button
              key={`i-${idx}`}
              type="button"
              disabled={entry.disabled}
              onClick={(e) => {
                e.stopPropagation();
                if (hasSub) {
                  setStack((prev) => [...prev, { title: entry.label, entries: entry.submenu! }]);
                  return;
                }
                entry.onClick?.();
                onCloseAll();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-ink/90 transition active:bg-ink/[0.1] disabled:opacity-35"
            >
              {entry.icon && (
                <span className="flex h-4 w-4 shrink-0 items-center justify-center text-ink/65">
                  {entry.icon}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.hint && (
                <span className="shrink-0 tabular-nums text-xs text-ink/45">{entry.hint}</span>
              )}
              {hasSub && <ChevronRight className="h-4 w-4 shrink-0 text-ink/45" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<MenuState | null>(null);

  const closeMenu = useCallback(() => setMenu(null), []);

  const openMenu = useCallback((e: ReactMouseEvent, entries: ContextMenuEntry[]) => {
    e.preventDefault();
    e.stopPropagation();
    if (!entries.length) return;
    setMenu({ x: e.clientX, y: e.clientY, entries });
  }, []);

  const openMenuAtElement = useCallback(
    (el: Element, entries: ContextMenuEntry[], preferUp = false) => {
      if (!entries.length) return;
      const r = el.getBoundingClientRect();
      setMenu({
        x: r.right,
        y: preferUp ? r.top - 6 : r.bottom + 6,
        preferUp,
        entries,
      });
    },
    [],
  );

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest('[data-ctx-menu-panel]')) {
        return;
      }
      closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    const onNativeBack = (e: Event) => {
      e.stopImmediatePropagation();
      e.preventDefault();
      closeMenu();
    };
    const onWheelLock = (e: WheelEvent) => {
      const target = e.target;
      const panel =
        target instanceof Element ? (target.closest('[data-ctx-menu-panel]') as HTMLElement | null) : null;
      if (!panel) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Allow scrolling inside the menu itself, but stop scroll chaining to background
      const canScroll = panel.scrollHeight > panel.clientHeight + 1;
      const atTop = panel.scrollTop <= 0 && e.deltaY < 0;
      const atBottom = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 1 && e.deltaY > 0;
      e.stopPropagation();
      if (!canScroll || atTop || atBottom) {
        e.preventDefault();
      }
    };
    const onTouchMoveLock = (e: TouchEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest('[data-ctx-menu-panel]')) {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    const onResize = () => closeMenu();

    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('unison-back', onNativeBack, true);
    window.addEventListener('wheel', onWheelLock, { capture: true, passive: false });
    window.addEventListener('touchmove', onTouchMoveLock, { capture: true, passive: false });
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('unison-back', onNativeBack, true);
      window.removeEventListener('wheel', onWheelLock, { capture: true });
      window.removeEventListener('touchmove', onTouchMoveLock, { capture: true });
      window.removeEventListener('resize', onResize);
    };
  }, [menu, closeMenu]);

  return (
    <ContextMenuContext.Provider value={{ openMenu, openMenuAtElement, closeMenu }}>
      {children}
      {menu &&
        createPortal(
          <>
            <div
              aria-hidden="true"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                closeMenu();
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                closeMenu();
              }}
              className="fixed inset-0 z-[99] bg-transparent"
            />
            {typeof window !== 'undefined' && window.innerWidth <= 768 ? (
              <MobileStackedSheet entries={menu.entries} onCloseAll={closeMenu} />
            ) : (
              <CascadingMenuPanel
                entries={menu.entries}
                anchorRect={{
                  left: menu.x,
                  right: menu.x,
                  top: menu.preferUp ? menu.y - 1 : menu.y,
                  bottom: menu.y,
                }}
                depth={0}
                onCloseAll={closeMenu}
              />
            )}
          </>,
          document.body,
        )}
    </ContextMenuContext.Provider>
  );
}
