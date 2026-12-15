import { Outlet } from 'react-router';
import { ApiStatus } from '@/components/ApiStatus';
import { BrandMark, BrandWordmark } from '@/components/BrandMark';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { cn } from '@/lib/cn';
import { PageSuspense } from '@/router/lazyPage';

/**
 * Giris / sifre / baglam secimi sayfalari: sicak zeminde ortalanmis tek kart. Ustte marka (simge +
 * kelime marka + kisa slogan), altta API durumu ve hukuki baglantilar. Form ile yarisan ikinci bir
 * sutun yoktur; her genislikte ayni duzen.
 */
export function AuthLayout({ wide = false }: { wide?: boolean }) {
  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center gap-8 overflow-hidden px-4 py-12">
      {/* Dekoratif yumusak renk lekesi (marka turkuazi, cok acik) */}
      <div aria-hidden="true" className="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-surface-accent blur-3xl" />
      <div className="relative flex flex-col items-center gap-3">
        <BrandMark className="size-14" />
        <BrandWordmark tagline className="text-heading" />
      </div>
      <main className={cn('relative w-full', wide ? 'max-w-lg' : 'max-w-md')}>
        <PageSuspense>
          <Outlet />
        </PageSuspense>
      </main>
      <footer className="relative flex flex-col items-center gap-3">
        <ApiStatus />
        <LegalLinks />
      </footer>
    </div>
  );
}
