import { Landmark, Receipt, Users, Wrench } from 'lucide-react';
import { Outlet } from 'react-router';
import { ApiStatus } from '@/components/ApiStatus';
import { BrandMark, BrandWordmark } from '@/components/BrandMark';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { cn } from '@/lib/cn';
import { PageSuspense } from '@/router/lazyPage';

/** Lacivert marka panelindeki kisa urun ozeti. */
const HIGHLIGHTS = [
  { icon: Receipt, text: 'Aidat, tahsilat ve gider takibi' },
  { icon: Wrench, text: 'Arıza, bakım ve ekipman yönetimi' },
  { icon: Landmark, text: 'Genel kurul, oylama ve ihale' },
  { icon: Users, text: 'Sakinler için çevrim içi portal' },
] as const;

/**
 * Giris / sifre / baglam secimi sayfalari.
 * - Genis ekranda (lg): solda lacivert marka paneli (yan menuyle ayni bant rengi), sagda form.
 * - Telefonda: ustte marka, ortada form karti, altta API durumu ve hukuki baglantilar.
 */
export function AuthLayout({ wide = false }: { wide?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="relative hidden overflow-hidden bg-band px-14 py-12 text-on-band lg:flex dark:border-r dark:border-border lg:w-[44%] lg:flex-col lg:justify-between">
        {/* Dekoratif ince izgara (yalnizca sus; metin okunurlugunu etkilemez) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(var(--color-on-band)_1px,transparent_1px),linear-gradient(90deg,var(--color-on-band)_1px,transparent_1px)] [background-size:44px_44px]"
        />

        <div className="relative flex items-center gap-3">
          <BrandMark className="size-11" small onDark />
          <BrandWordmark className="items-start text-heading" onDark />
        </div>

        <div className="relative flex max-w-md flex-col gap-8">
          <h1 className="text-[2.5rem] leading-[1.1] font-extrabold tracking-tight">
            Apartmanınızın bütün işleri <span className="text-band-accent">tek ekranda.</span>
          </h1>
          <ul className="flex flex-col gap-4">
            {HIGHLIGHTS.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-4 text-body font-medium">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-band-active">
                  <Icon className="size-5 text-band-accent" aria-hidden="true" />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-small text-band-muted">Site, apartman ve toplu konut yönetim sistemi</p>
      </aside>

      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-4 py-12">
        <div className="flex flex-col items-center gap-3 lg:hidden">
          <BrandMark className="size-14" />
          <BrandWordmark tagline className="text-heading" />
        </div>
        <main className={cn('w-full', wide ? 'max-w-lg' : 'max-w-md')}>
          <PageSuspense>
            <Outlet />
          </PageSuspense>
        </main>
        <footer className="flex flex-col items-center gap-3">
          <ApiStatus />
          <LegalLinks />
        </footer>
      </div>
    </div>
  );
}
