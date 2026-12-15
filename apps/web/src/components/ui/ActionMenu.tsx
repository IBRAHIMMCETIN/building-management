import { Ellipsis } from 'lucide-react';
import { type ComponentType, useId, useRef } from 'react';
import { cn } from '@/lib/cn';

export type ActionMenuItem = {
  label: string;
  icon?: ComponentType<{ className?: string }>;
  onSelect: () => void;
  tone?: 'default' | 'danger';
};

/**
 * Satir islemleri ("Diğer işlemler" ⋯): tablo satirinda yalnizca ana islem gorunur, digerleri bu
 * menude. Yerel popover API: ust katmanda acilir (tablonun overflow kutusu kesmez), Escape ve
 * disariya tiklama ile kapanir. Konum, acilirken tetik dugmesine gore hesaplanir.
 */
export function ActionMenu({ label, items, className }: { label: string; items: readonly ActionMenuItem[]; className?: string }) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  if (items.length === 0) return null;

  const place = () => {
    const t = triggerRef.current?.getBoundingClientRect();
    const m = menuRef.current;
    if (!t || !m) return;
    const width = m.offsetWidth || 224;
    const height = m.offsetHeight || 0;
    const below = t.bottom + 6 + height <= window.innerHeight;
    m.style.left = `${Math.max(8, Math.min(t.right - width, window.innerWidth - width - 8))}px`;
    m.style.top = `${below ? t.bottom + 6 : Math.max(8, t.top - height - 6)}px`;
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        popoverTarget={id}
        aria-label={label}
        title={label}
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-text',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          className,
        )}
      >
        <Ellipsis className="size-5" aria-hidden="true" />
      </button>
      <div
        ref={menuRef}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        onToggle={(e) => {
          if ((e as unknown as ToggleEvent).newState === 'open') {
            place();
            menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
          }
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          const all = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
          const i = all.indexOf(document.activeElement as HTMLButtonElement);
          all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
        }}
        className="fixed inset-auto m-0 w-56 rounded-lg border border-border bg-surface p-1.5 text-text shadow-lg"
      >
        {items.map(({ label: itemLabel, icon: Icon, onSelect, tone }) => (
          <button
            key={itemLabel}
            type="button"
            role="menuitem"
            onClick={() => {
              menuRef.current?.hidePopover();
              onSelect();
            }}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-small font-medium hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none',
              tone === 'danger' ? 'text-danger' : 'text-text-secondary hover:text-text',
            )}
          >
            {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
            {itemLabel}
          </button>
        ))}
      </div>
    </>
  );
}
