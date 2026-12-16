import { NavLink } from 'react-router';
import { cn } from '@/lib/cn';
import type { NavItem } from './adminNav';

/**
 * Yan menu listesi (yonetim paneli, sakin portali ve mobil cekmeceler ortak). Ardisik ogeler ayni
 * `group` degerini tasiyorsa bir kez baslik cizilir; sira degismez.
 * - `tone="band"`: masaustu kalici yan menu, koyu lacivert zemin. Aktif oge: acik zemin, beyaz kalin
 *   etiket ve soldaki turuncu cizgi (renk tek basina durumu tasimaz).
 * - `tone="surface"`: mobil cekmece (acik zemin). Aktif oge: acik mavi zemin, mavi kalin etiket.
 */
export function SideNav({
  items,
  label,
  onNavigate,
  tone = 'surface',
}: {
  items: readonly NavItem[];
  label: string;
  onNavigate?: () => void;
  tone?: 'band' | 'surface';
}) {
  const band = tone === 'band';
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5">
      {items.map(({ to, label: itemLabel, icon: Icon, end, group }, i) => (
        <div key={to} className="contents">
          {group && group !== items[i - 1]?.group && (
            <p
              className={cn(
                'px-3 pt-6 pb-2 text-[0.6875rem] font-bold tracking-[0.08em] uppercase',
                band ? 'text-band-muted' : 'text-muted',
              )}
            >
              {group}
            </p>
          )}
          <NavLink
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                'relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-small font-medium transition-colors duration-150',
                'focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
                band
                  ? 'text-band-muted hover:bg-band-hover hover:text-on-band focus-visible:outline-band-accent'
                  : 'text-text-secondary hover:bg-surface-muted hover:text-text focus-visible:outline-accent',
                isActive &&
                  'font-semibold before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-r-full',
                isActive &&
                  (band
                    ? 'bg-band-active text-on-band before:bg-band-accent hover:bg-band-active'
                    : 'bg-surface-accent text-accent before:bg-accent hover:bg-surface-accent hover:text-accent'),
              )
            }
          >
            <Icon className="size-5 shrink-0" aria-hidden="true" />
            <span className="truncate">{itemLabel}</span>
          </NavLink>
        </div>
      ))}
    </nav>
  );
}
