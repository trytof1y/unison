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
import { ChevronRight } from 'lucide-react';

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

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });
  const [openSubIdx, setOpenSubIdx] = useState<number | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const closeMenu = useCallback(() => {
    setMenu(null);
    setOpenSubIdx(null);
  }, []);

  const openMenu = useCallback((e: ReactMouseEvent, entries: ContextMenuEntry[]) => {
    e.preventDefault();
    e.stopPropagation();
    if (!entries.length) return;
    setOpenSubIdx(null);
    setMenu({ x: e.clientX, y: e.clientY, entries });
  }, []);

  const openMenuAtElement = useCallback(
    (el: Element, entries: ContextMenuEntry[], preferUp = false) => {
      if (!entries.length) return;
      const r = el.getBoundingClientRect();
      setOpenSubIdx(null);
      setMenu({
        x: r.right,
        y: preferUp ? r.top - 6 : r.bottom + 6,
        preferUp,
        entries,
      });
    },
    [],
  );

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const pad = 12;
    const rect = menuRef.current.getBoundingClientRect();
    let left = menu.x;
    let top = menu.preferUp ? menu.y - rect.height : menu.y;

    // Align right edge when opening from button near right side of viewport
    if (left + rect.width > window.innerWidth - pad) {
      left = Math.max(pad, menu.x - rect.width);
    }
    if (left < pad) left = pad;

    if (top + rect.height > window.innerHeight - pad) {
      top = Math.max(pad, menu.y - rect.height);
    }
    if (top < pad) top = pad;

    setPos({ left, top });
  }, [menu, openSubIdx]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      closeMenu();
    };
    const onResize = () => closeMenu();

    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [menu, closeMenu]);

  return (
    <ContextMenuContext.Provider value={{ openMenu, openMenuAtElement, closeMenu }}>
      {children}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            data-no-drag
            role="menu"
            onContextMenu={(e) => e.preventDefault()}
            style={{ left: pos.left, top: pos.top }}
            className="surface-popover view-enter fixed z-[100] max-h-[70vh] w-[228px] overflow-y-auto rounded-2xl p-1.5 text-ink"
          >
            {menu.entries.map((entry, idx) => {
              if (entry.kind === 'divider') {
                return <div key={`d-${idx}`} className="my-1 border-t border-ink/[0.08]" />;
              }
              if (entry.kind === 'label') {
                return (
                  <div
                    key={`l-${idx}`}
                    className="px-2.5 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-ink/40"
                  >
                    {entry.text}
                  </div>
                );
              }
              const hasSub = Boolean(entry.submenu && entry.submenu.length > 0);
              const subOpen = openSubIdx === idx;
              return (
                <div key={`i-${idx}`}>
                  <button
                    type="button"
                    disabled={entry.disabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (hasSub) {
                        setOpenSubIdx((cur) => (cur === idx ? null : idx));
                        return;
                      }
                      entry.onClick?.();
                      closeMenu();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[12.5px] font-medium text-ink/85 transition hover:bg-ink/[0.07] hover:text-ink disabled:opacity-35"
                  >
                    {entry.icon && (
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-ink/60">
                        {entry.icon}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                    {entry.hint && (
                      <span className="shrink-0 text-[10px] text-ink/40">{entry.hint}</span>
                    )}
                    {hasSub && (
                      <ChevronRight
                        className={`h-3.5 w-3.5 shrink-0 text-ink/45 transition-transform duration-200 ${
                          subOpen ? 'rotate-90' : ''
                        }`}
                      />
                    )}
                  </button>
                  {hasSub && subOpen && (
                    <div className="my-1 ml-3 border-l border-ink/[0.1] pl-1.5">
                      {entry.submenu!.map((sub, si) => {
                        if (sub.kind === 'divider') {
                          return <div key={`sd-${si}`} className="my-1 border-t border-ink/[0.08]" />;
                        }
                        if (sub.kind === 'label') {
                          return (
                            <div key={`sl-${si}`} className="px-2 py-1 text-[10px] text-ink/45">
                              {sub.text}
                            </div>
                          );
                        }
                        return (
                          <button
                            key={`si-${si}`}
                            type="button"
                            disabled={sub.disabled}
                            onClick={(e) => {
                              e.stopPropagation();
                              sub.onClick?.();
                              closeMenu();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-ink/80 transition hover:bg-ink/[0.07] hover:text-ink disabled:opacity-35"
                          >
                            <span className="truncate">{sub.label}</span>
                            {sub.hint && (
                              <span className="shrink-0 tabular-nums text-[10px] text-ink/40">
                                {sub.hint}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </ContextMenuContext.Provider>
  );
}
