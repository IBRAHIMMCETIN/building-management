import { ArrowLeftRight, BadgeCheck, Briefcase, ClipboardCheck, Building, CalendarDays, ClipboardPen, Contact, CreditCard, DoorOpen, FileText, FileUp, Gauge, Inbox, Landmark, Layers, LayoutDashboard, ListChecks, MailX, Megaphone, Receipt, Scale, ScrollText, Settings, ShieldCheck, Tag, UserCog, Users, Vote, Wallet, Wrench } from 'lucide-react';
import type { ComponentType } from 'react';
import type { FeatureKey } from '@/lib/features/catalog';
import { AUDIT_ROLES, EQUIPMENT_ROLES, GATE_ROLES, METER_READING_ROLES, METER_ROLES, MY_TASKS_ROLES, OFFICE_ROLES, PORTFOLIO_ROLES, type Role, SECURITY_ROLES, TEAM_ROLES, TICKET_ROLES, isPlatformRole } from '@/types/roles';

export type NavItem = {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  end?: boolean;
  /** Verilirse yalnizca bu rollere gorunur (yetki kontrolu yine API'de). */
  roles?: readonly Role[];
  /** Sakin menusu: yalnizca aktif apartmanda malik uyeligi olana gorunur (yetki kontrolu yine API'de). */
  ownersOnly?: boolean;
  /**
   * Yonetim portfoyu: yalnizca en az iki apartmanda yonetici / yonetim firmasi / denetci olana
   * gorunur (`usePortfolioAccess`; yetki kontrolu yine API'de).
   */
  portfolioOnly?: boolean;
  /** Adim 1: verilirse yalnizca bu site ozelligi acikken gorunur (rota da `RequireFeature` ile korunur). */
  feature?: FeatureKey;
  /** Yan menu grup basligi (ardisik ogeler ayni grupta toplanir; sira degismez). */
  group?: string;
};

/**
 * Apartmana ozel yonetim menusu (aktif apartman baglami gerektirir).
 *
 * Adim 4b: 6 cekirdek oge (Genel Bakış, Daireler, Finans, Arıza & Bakım, Duyurular, Ayarlar) her zaman
 * acik; 12 opsiyonel modul `feature` tasir ve platform yoneticisinin Site Özellikleri ekranindan acilir
 * (Sade mod: kapali, Tam mod: acik). Portföy ve İşlerim rol ekranlaridir (sayima girmez).
 */
export const APARTMENT_NAV: readonly NavItem[] = [
  // Apartmanlar arasi ozet: tek apartmanin menusunden once.
  { to: '/admin/portfolio', label: 'Portföy', icon: Briefcase, roles: PORTFOLIO_ROLES, portfolioOnly: true, feature: 'modules.portfolio' },
  { to: '/admin', label: 'Genel Bakış', icon: LayoutDashboard, end: true },
  { to: '/admin/my-tasks', label: 'İşlerim', icon: ListChecks, roles: MY_TASKS_ROLES },
  { to: '/admin/gate', label: 'Güvenlik Kapısı', icon: DoorOpen, roles: GATE_ROLES, feature: 'modules.gate', group: 'Operasyon' },
  { to: '/admin/units', label: 'Daireler', icon: Users, roles: OFFICE_ROLES, group: 'Operasyon' },
  { to: '/admin/finance', label: 'Finans', icon: Wallet, roles: OFFICE_ROLES, group: 'Operasyon' },
  { to: '/admin/tickets', label: 'Arıza & Bakım', icon: Wrench, roles: TICKET_ROLES, group: 'Operasyon' },
  { to: '/admin/equipment', label: 'Ekipman', icon: Tag, roles: EQUIPMENT_ROLES, feature: 'modules.equipment', group: 'Operasyon' },
  { to: '/admin/reservations', label: 'Rezervasyonlar', icon: CalendarDays, roles: OFFICE_ROLES, feature: 'modules.reservations', group: 'Operasyon' },
  { to: '/admin/tenders', label: 'İhaleler', icon: Scale, roles: OFFICE_ROLES, feature: 'modules.tenders', group: 'Operasyon' },
  { to: '/admin/meters', label: 'Sayaç Dağıtımı', icon: Gauge, roles: METER_ROLES, feature: 'modules.meters', group: 'Operasyon' },
  { to: '/admin/meter-readings', label: 'Sayaç Okuma', icon: ClipboardPen, roles: METER_READING_ROLES, feature: 'modules.meters', group: 'Operasyon' },
  { to: '/admin/team', label: 'Ekip', icon: Contact, roles: TEAM_ROLES, feature: 'modules.staff', group: 'Operasyon' },
  { to: '/admin/announcements', label: 'Duyurular', icon: Megaphone, roles: OFFICE_ROLES, group: 'İletişim' },
  { to: '/admin/polls', label: 'Oylamalar', icon: Vote, roles: OFFICE_ROLES, feature: 'modules.pollsAssemblies', group: 'İletişim' },
  { to: '/admin/assemblies', label: 'Genel Kurul', icon: Landmark, roles: OFFICE_ROLES, feature: 'modules.pollsAssemblies', group: 'İletişim' },
  { to: '/admin/import', label: 'Toplu Aktarım', icon: FileUp, roles: OFFICE_ROLES, feature: 'modules.bulkImport', group: 'Yönetim' },
  { to: '/admin/settings', label: 'Ayarlar', icon: Settings, roles: OFFICE_ROLES, group: 'Yönetim' },
  { to: '/admin/audit', label: 'Denetim Günlüğü', icon: ScrollText, roles: AUDIT_ROLES, feature: 'modules.auditLog', group: 'Yönetim' },
  { to: '/admin/security', label: 'Güvenlik', icon: ShieldCheck, roles: SECURITY_ROLES, feature: 'modules.securityCenter', group: 'Yönetim' },
];

/** Platform geneli menu: apartman ici ekran yoktur (API de platform rolune apartman verisi acmaz). */
export const PLATFORM_NAV: readonly NavItem[] = [
  { to: '/admin/apartments', label: 'Apartmanlar', icon: Building },
  { to: '/admin/payments', label: 'Ödeme Hesapları', icon: CreditCard, end: true, group: 'Ödemeler' },
  { to: '/admin/payments/transfers', label: 'Aktarımlar', icon: ArrowLeftRight, group: 'Ödemeler' },
  { to: '/admin/payments/invoices', label: 'Komisyon Faturaları', icon: FileText, group: 'Ödemeler' },
  // Abonelik / lisans: apartman abonelikleri, plan katalogu, kullanim bedeli faturalari.
  { to: '/admin/billing/subscriptions', label: 'Abonelikler', icon: BadgeCheck, group: 'Abonelik' },
  { to: '/admin/billing/plans', label: 'Abonelik Planları', icon: Layers, group: 'Abonelik' },
  { to: '/admin/billing/invoices', label: 'Abonelik Faturaları', icon: Receipt, group: 'Abonelik' },
  { to: '/admin/users', label: 'Kullanıcılar', icon: UserCog, group: 'Platform' },
  { to: '/admin/email-suppressions', label: 'E-posta Engelleri', icon: MailX, group: 'Platform' },
  { to: '/admin/demo-requests', label: 'Demo Talepleri', icon: Inbox, group: 'Platform' },
  // Adim 8-1: KVKK ve diger hukuki metinlerin durumu / surumleri.
  { to: '/admin/legal', label: 'Hukuki Metinler', icon: Scale, group: 'Platform' },
  { to: '/admin/audit', label: 'Denetim Günlüğü', icon: ScrollText, group: 'Platform' },
];

/** Adim 6-2: kurulum asamasindaki sitede yonetici / yonetim firmasina gorunen kontrol listesi. */
export const SETUP_NAV_ITEM: NavItem = { to: '/admin/kurulum', label: 'Kurulum', icon: ClipboardCheck, roles: ['apartment_manager', 'management_company'] };

/**
 * Kurulum asamasindaysa "Kurulum" ogesi Genel Bakis'in hemen altina eklenir (rol filtresi yine
 * uygulanir). Sayfa yenilemede aktif menu vurgusu da bu ogeyle dogru kalir.
 */
export function withSetupItem(items: readonly NavItem[], role: Role | undefined, inSetup: boolean): readonly NavItem[] {
  if (!inSetup || !role || !SETUP_NAV_ITEM.roles?.includes(role) || items.some((i) => i.to === SETUP_NAV_ITEM.to)) return items;
  const at = items.findIndex((i) => i.to === '/admin');
  return [...items.slice(0, at + 1), SETUP_NAV_ITEM, ...items.slice(at + 1)];
}

/**
 * Rol menusu. `roles` verilmeyen oge yalnizca Genel Bakis'tir (tum apartman rolleri); diger
 * her oge acik rol listesi tasir, boylece yeni eklenen bir ekran varsayilan olarak bina gorevlisi /
 * guvenlige acilmaz (router'daki `RequireRole` ayni listeleri kullanir).
 */
export function navItemsFor(role: Role | undefined, portfolio = false, isEnabled: (key: FeatureKey) => boolean = () => true): readonly NavItem[] {
  return filterNav(isPlatformRole(role) ? PLATFORM_NAV : APARTMENT_NAV, role, isEnabled, portfolio);
}

/**
 * Menu ozellik kontrolu (Adim 4b: fail closed). Site ozellikleri yuklenirken veya okunamazken
 * ozellige bagli HICBIR oge gorunmez; yalnizca cekirdek menu kalir. Saglayicisiz tekil testlerde
 * (`none`) eski davranis: her ozellik acik.
 */
export function navFeatureCheck(status: 'none' | 'loading' | 'ready' | 'error', isEnabled: (key: FeatureKey) => boolean): (key: FeatureKey) => boolean {
  return (key) => (status === 'none' ? true : status === 'ready' && isEnabled(key));
}

/**
 * Rol, yonetim portfoyu ve (Adim 1) site ozelligi filtresi; ozellik kontrolu verilmezse her ozellik
 * acik sayilir.
 */
export function filterNav(
  items: readonly NavItem[],
  role: Role | undefined,
  isEnabled: (key: FeatureKey) => boolean = () => true,
  portfolio = false,
): readonly NavItem[] {
  return items.filter(
    (i) => (!i.roles || (!!role && i.roles.includes(role))) && (!i.portfolioOnly || portfolio) && (!i.feature || isEnabled(i.feature)),
  );
}

export function panelTitleFor(role: Role | undefined): string {
  return isPlatformRole(role) ? 'Platform Yönetimi' : 'Yönetim Paneli';
}
