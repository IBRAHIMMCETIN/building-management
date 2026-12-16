import { Ellipsis } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { BrandMark } from '@/components/BrandMark';
import { FeatureRedirectBanner } from '@/components/features/FeatureDisabledNotice';
import { LegalGate } from '@/components/legal/LegalGate';
import { Dialog } from '@/components/ui';
import { PortalUnitProvider } from '@/context/PortalUnitContext';
import { SiteFeaturesProvider, useSiteFeatures } from '@/context/SiteFeaturesContext';
import { useActiveApartmentName, useIsActiveOwner } from '@/hooks/useActiveContextLabel';
import { useScrollTopOnNavigate } from '@/hooks/useScrollTopOnNavigate';
import { BRAND_NAME } from '@/lib/brand';
import { cn } from '@/lib/cn';
import type { NavItem } from './adminNav';
import { isMoreActive, residentNavFor, splitResidentNav } from './residentNav';
import { SideNav } from './SideNav';
import { UserMenu } from './UserMenu';
import { PageSuspense } from '@/router/lazyPage';

/**
 * Sol ust marka: aktif sitenin adi (baglam listesi yuklenince), yoksa urun markasi. Uzun site
 * adlari kesilir; UserMenu dugmeleri daralmaz.
 */
export function PortalBrand({ onDark = false }: { onDark?: boolean }) {
  const siteName = useActiveApartmentName();
  return (
    <div className="flex min-w-0 items-center gap-2.5" title={siteName ? `${siteName} · ${BRAND_NAME}` : BRAND_NAME}>
      <BrandMark className="size-9" small onDark={onDark} />
      <span className={cn('truncate font-bold', onDark && 'text-on-band')}>{siteName ?? BRAND_NAME}</span>
    </div>
  );
}

/** Masaustu yan menu ve mobil "Diğer" cekmecesi ayni listeyi kullanir (AdminLayout'taki AdminNav gibi). */
function ResidentNavList({
  items,
  label,
  onNavigate,
  tone,
}: {
  items: readonly NavItem[];
  label: string;
  onNavigate?: () => void;
  tone?: 'band' | 'surface';
}) {
  return <SideNav items={items} label={label} onNavigate={onNavigate} tone={tone} />;
}

const tabClass =
  'group flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-2 text-xs font-medium text-muted sm:text-small';
/** Aktif sekme: ikonun arkasinda acik mavi hap (Material 3 gezinme cubugu gibi) + kalin mavi etiket. */
const tabIconClass = 'grid h-8 w-14 place-items-center rounded-full transition-colors duration-150';

/** md (768px) ve ustu: kalici yan menu (yonetim paneliyle ayni). Alti: ust bar + alt sekme cubugu. */
const DESKTOP_QUERY = '(min-width: 48rem)';

/**
 * Sakin portali. Masaustunde web sitesi duzeni: solda tum sayfalarin yan menusu, genis icerik
 * (max-w-page). Telefonda: ust bar + altta sekme cubugu ve "Diğer" cekmecesi (PWA'da ana ekrandan
 * acilinca da rahat).
 */
export function ResidentLayout() {
  // Adim 1: menu, rota ve ekranlar aktif sitenin ozellik anahtarlarini bu saglayicidan okur.
  // Adim 8-2: ilk oturumda / esasli metin degisikliginde KVKK aydinlatma ozeti ("Okudum, devam et").
  return (
    <LegalGate>
      <SiteFeaturesProvider>
        <ResidentShell />
      </SiteFeaturesProvider>
    </LegalGate>
  );
}

function ResidentShell() {
  const [moreOpen, setMoreOpen] = useState(false);
  const { pathname } = useLocation();
  const { isEnabled } = useSiteFeatures();
  // Genel Kurul yalnizca malik uyeligi olana (kiraciya menude gorunmez; API de 403 doner).
  // Adim 1: `feature` tasiyan oge yalnizca site ozelligi acikken gorunur.
  const items = residentNavFor(useIsActiveOwner()).filter((i) => !i.feature || isEnabled(i.feature));
  const { primary, more } = splitResidentNav(items);
  const moreActive = isMoreActive(pathname, more);

  // Sayfa degisince (geri tusu dahil) cekmece kapanir.
  useEffect(() => setMoreOpen(false), [pathname]);
  useScrollTopOnNavigate(pathname);

  // Ekran masaustu genisligine buyurse acik cekmece ortada kalmasin.
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMoreOpen(false);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 flex-col gap-2 overflow-y-auto border-r border-band bg-band px-3 pb-6 md:flex dark:border-border">
        <div className="flex h-18 shrink-0 items-center px-2">
          <PortalBrand onDark />
        </div>
        <ResidentNavList items={items} label="Sakin menüsü" tone="band" />
      </aside>

      {/* Icerik sutunu: min-w-0 + overflow-x-clip -> genis icerik ust bari ve sutunu genisletemez. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-clip">
        <header className="sticky top-0 z-10 flex h-14 w-full min-w-0 items-center justify-between gap-3 overflow-x-hidden border-b border-border bg-surface/90 px-4 backdrop-blur-md md:h-16 md:justify-end md:px-6 lg:px-8">
          <div className="min-w-0 md:hidden">
            <PortalBrand />
          </div>
          <UserMenu sidebar />
        </header>

        <main className="mx-auto w-full min-w-0 max-w-page flex-1 px-4 pt-6 pb-28 md:px-8 md:py-10">
          <PortalUnitProvider>
            <FeatureRedirectBanner />
            <PageSuspense>
              <Outlet />
            </PageSuspense>
          </PortalUnitProvider>
        </main>
      </div>

      <nav
        aria-label="Sakin menüsü"
        className="fixed inset-x-0 bottom-0 z-10 grid auto-cols-fr grid-flow-col border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        {primary.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => cn(tabClass, isActive && 'font-bold text-accent')}>
            {({ isActive }) => (
              <>
                <span className={cn(tabIconClass, isActive && 'bg-surface-accent')}>
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                {/* Sekmeler dar telefonda da tek satir: uzun etiket kirpilir. */}
                <span className="max-w-full truncate">{label}</span>
              </>
            )}
          </NavLink>
        ))}
        {more.length > 0 && (
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            className={cn(tabClass, 'cursor-pointer', moreActive && 'font-bold text-accent')}
          >
            <span className={cn(tabIconClass, moreActive && 'bg-surface-accent')}>
              <Ellipsis className="size-5" aria-hidden="true" />
            </span>
            <span className="max-w-full truncate">Diğer</span>
          </button>
        )}
      </nav>

      <Dialog open={moreOpen} onClose={() => setMoreOpen(false)} title="Diğer" variant="sheet" className="md:hidden">
        <ResidentNavList items={more} label="Diğer sayfalar" onNavigate={() => setMoreOpen(false)} />
      </Dialog>
    </div>
  );
}
