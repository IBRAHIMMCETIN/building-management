import { NavLink } from 'react-router';
import { cn } from '@/lib/cn';
import type { NavItem } from './adminNav';

/**
 * Yan menu listesi (yonetim paneli, sakin portali ve mobil cekmeceler ortak). Ardisik ogeler ayni
 * `group` degerini tasiyorsa bir kez baslik cizilir; sira degismez. Aktif oge: acik turkuaz zemin,
 * soldaki ince cizgi ve kalin etiket (renk tek basina durumu tasimaz).
 */
export function SideNav({ items, label, onNavigate }: { items: readonly NavItem[]; label: string; onNavigate?: () => void }) {
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5">
      {items.map(({ to, label: itemLabel, icon: Icon, end, group }, i) => (
        <div key={to} className="contents">
          {group && group !== items[i - 1]?.group && (
            <p className="px-3 pt-5 pb-1.5 text-xs font-semibold tracking-wide text-muted uppercase">{group}</p>
          )}
          <NavLink
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                'relative flex items-center gap-3 rounded-md px-3 py-2.5 text-small font-medium text-text-secondary transition-colors',
                'hover:bg-surface-muted hover:text-text focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent',
                isActive &&
                  'bg-surface-accent font-semibold text-accent before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-r-full before:bg-accent hover:bg-surface-accent hover:text-accent',
              )
            }
          >
            <Icon className="size-[1.125rem] shrink-0" aria-hidden="true" />
            <span className="truncate">{itemLabel}</span>
          </NavLink>
        </div>
      ))}
    </nav>
  );
}
