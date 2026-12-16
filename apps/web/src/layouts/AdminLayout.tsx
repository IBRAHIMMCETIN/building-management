import { ArrowLeftRight, Menu } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { BrandMark, BrandWordmark } from '@/components/BrandMark';
import { ContextSwitchDialog, useCanSwitchContext } from '@/components/context/ContextSwitcher';
import { MfaGraceBanner } from '@/components/MfaGraceBanner';
import { FeatureRedirectBanner } from '@/components/features/FeatureDisabledNotice';
import { LegalDraftBanner } from '@/components/legal/LegalDraftBanner';
import { LegalGate } from '@/components/legal/LegalGate';
import { SetupModeBanner } from '@/components/setup/SetupModeBanner';
import { SupportBanner } from '@/components/support/SupportBanner';
import { SubscriptionBanner } from '@/components/subscription/SubscriptionBanner';
import { Button, Dialog } from '@/components/ui';
import { useActiveApartmentName } from '@/hooks/useActiveContextLabel';
import { useAuth } from '@/hooks/useAuth';
import { useScrollTopOnNavigate } from '@/hooks/useScrollTopOnNavigate';
import { usePortfolioAccess } from '@/hooks/usePortfolio';
import { SiteFeaturesProvider, useSiteFeatures } from '@/context/SiteFeaturesContext';
import { ROLE_LABELS } from '@/types/roles';
import { navFeatureCheck, navItemsFor, panelTitleFor, withSetupItem } from './adminNav';
import { useSiteSetup } from '@/hooks/useSiteSetup';
import { cn } from '@/lib/cn';
import { SideNav } from './SideNav';
import { UserMenu } from './UserMenu';
import { PageSuspense } from '@/router/lazyPage';

/** Masaustu yan menu ve mobil cekmece ayni listeyi kullanir. */
function AdminNav({ onNavigate, tone }: { onNavigate?: () => void; tone?: 'band' | 'surface' }) {
  const { user } = useAuth();
  const { showInNav } = usePortfolioAccess();
  const { status, isEnabled } = useSiteFeatures();
  const setup = useSiteSetup();
  // Adim 6-2: token'daki kurulum isareti (F5'te hemen) veya kurulum listesi sorgusu.
  const inSetup = Boolean(user?.setupGrant) || setup.data?.mode === 'setup';
  const items = withSetupItem(navItemsFor(user?.role, showInNav, navFeatureCheck(status, isEnabled)), user?.role, inSetup);
  return <SideNav items={items} label="Yönetim menüsü" onNavigate={onNavigate} tone={tone} />;
}

function Brand({ onDark = false }: { onDark?: boolean }) {
  const { user } = useAuth();
  return (
    <div className="flex min-w-0 items-center gap-3">
      <BrandMark className="size-9" small onDark={onDark} />
      <span className="flex min-w-0 flex-col leading-tight">
        <BrandWordmark className="items-start text-body" onDark={onDark} />
        <span className={cn('truncate text-xs font-medium', onDark ? 'text-band-muted' : 'text-muted')}>
          {panelTitleFor(user?.role)}
        </span>
      </span>
    </div>
  );
}

/** Yan menunun altinda aktif apartman: kullanici hangi sitede calistigini her an gorur. */
function ActiveSiteCard() {
  const { user } = useAuth();
  const apartmentName = useActiveApartmentName();
  if (!user?.role) return null;
  return (
    <div className="mt-auto rounded-xl bg-band-hover p-3">
      <p className="text-xs font-medium text-band-muted">{ROLE_LABELS[user.role]}</p>
      <p className="truncate text-small font-semibold text-on-band">{apartmentName ?? user.email}</p>
    </div>
  );
}

/** md (768px) ve ustu: kalici yan menu. Alti: hamburger + soldan cekmece. */
const DESKTOP_QUERY = '(min-width: 48rem)';

/** Adim 1: menu, rota ve ekranlar aktif sitenin ozellik anahtarlarini bu saglayicidan okur. */
export function AdminLayout() {
  // Adim 8-2: ilk oturumda / esasli metin degisikliginde aydinlatma ve (yoneticide) kosul kabulu.
  return (
    <LegalGate>
      <SiteFeaturesProvider>
        <AdminShell />
      </SiteFeaturesProvider>
    </LegalGate>
  );
}

function AdminShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const { pathname } = useLocation();
  const { user } = useAuth();
  const apartmentName = useActiveApartmentName();
  const canSwitch = useCanSwitchContext();
  useScrollTopOnNavigate(pathname);

  // Cekmeceden secici: once cekmece kapanir, ardindan modal acilir (iki modal ust uste binmez).
  const openSwitcherFromMenu = () => {
    setMenuOpen(false);
    setSwitcherOpen(true);
  };

  // Sayfa degisince (geri tusu dahil) cekmece kapanir.
  useEffect(() => setMenuOpen(false), [pathname]);

  // Ekran masaustu genisligine buyurse acik cekmece ortada kalmasin.
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMenuOpen(false);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return (
    <div className="flex min-h-dvh">
      {/* Kisa ekranda (ör. 1366x768 dizustu) uzun menu kendi icinde kayar; ogeler sikismaz / kesilmez. */}
      <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 flex-col gap-2 overflow-y-auto border-r border-band bg-band px-3 pb-4 md:flex dark:border-border">
        <div className="flex h-18 shrink-0 items-center px-2">
          <Brand onDark />
        </div>
        <AdminNav tone="band" />
        <ActiveSiteCard />
      </aside>

      {/*
        Icerik sutunu: min-w-0 + overflow-x-clip -> genis tablo / cekmece icerigi sutunu ve ust bari
        genisletemez (clip, hidden'in aksine kaydirma kutusu acmaz; sticky header calismaya devam eder).
      */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-clip">
        <header className="sticky top-0 z-10 flex h-16 w-full min-w-0 items-center justify-between gap-2 overflow-x-hidden border-b border-border bg-surface/90 px-2 backdrop-blur-md sm:px-4 md:justify-end md:px-6 lg:px-8">
          <div className="flex min-w-0 shrink items-center gap-1 md:hidden">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Menüyü aç"
              aria-expanded={menuOpen}
              aria-controls="admin-mobile-nav"
              className="grid size-10 shrink-0 place-items-center rounded-md text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Menu className="size-5" aria-hidden="true" />
            </button>
            <BrandMark className="size-7" small />
            <span className="truncate font-semibold">{panelTitleFor(user?.role)}</span>
          </div>
          <UserMenu sidebar />
        </header>
        <SupportBanner />
        <SetupModeBanner />
        <LegalDraftBanner />
        <MfaGraceBanner />
        <SubscriptionBanner />
        <main className="mx-auto w-full min-w-0 max-w-page flex-1 px-4 py-6 md:px-8 md:py-10">
          <FeatureRedirectBanner />
          <PageSuspense>
            <Outlet />
          </PageSuspense>
        </main>
      </div>

      <Dialog
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="Yönetim menüsü"
        hideTitle
        variant="sheet"
        className="md:hidden"
      >
        <div id="admin-mobile-nav" className="flex min-h-full flex-col gap-4">
          <div className="px-3">
            <Brand />
          </div>

          {user?.role && (
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-muted p-3">
              <div className="min-w-0">
                <p className="truncate text-small font-medium">{apartmentName ?? user.email}</p>
                <p className="text-small text-muted">{ROLE_LABELS[user.role]}</p>
              </div>
              {canSwitch && (
                <Button variant="secondary" size="sm" className="w-full" onClick={openSwitcherFromMenu}>
                  <ArrowLeftRight className="size-4" aria-hidden="true" />
                  Apartman / Rol Değiştir
                </Button>
              )}
            </div>
          )}

          <AdminNav onNavigate={() => setMenuOpen(false)} />
        </div>
      </Dialog>

      <ContextSwitchDialog open={switcherOpen} onClose={() => setSwitcherOpen(false)} />
    </div>
  );
}
