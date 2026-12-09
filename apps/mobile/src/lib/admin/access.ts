import type { FeatureKey } from '@bm/shared/features/catalog';
import type { Role } from '@bm/shared/roles';
import { useAuth } from '@/context/AuthProvider';
import {
  Building2,
  Gauge,
  Landmark,
  type LucideIcon,
  Scale,
  Settings,
  ShieldCheck,
  Users,
  Vote,
  Wallet,
} from '@/components/icons';

/*
 * Mobil yonetim paneli (F1): apartman yoneticisi + yonetim firmasi yazar, denetci salt okur
 * (web `OFFICE_ROLES`). Asil yetki API'dedir (`requireRole`); burada yalnizca yazma dugmeleri
 * denetciye hic cizilmez.
 */

export const ADMIN_WRITE_ROLES = ['apartment_manager', 'management_company'] as const satisfies readonly Role[];

export const adminCanWrite = (role: Role | undefined): boolean => !!role && (ADMIN_WRITE_ROLES as readonly Role[]).includes(role);

export type AdminAccess = { role: Role | undefined; canWrite: boolean; readOnly: boolean };

export function useAdminAccess(): AdminAccess {
  const { user } = useAuth();
  const role = user?.role;
  const canWrite = adminCanWrite(role);
  return { role, canWrite, readOnly: role === 'observer' };
}

/**
 * "Diğer" sekmesindeki web paneli baglantilari: mobilde yerel ekrani olmayan yonetim sayfalari
 * uygulama ici tarayicida acilir. `feature`: site ozelligi kapaliysa gorunmez (Adim 1);
 * `writeOnly`: denetciye gosterilmez.
 */
export type AdminWebLink = {
  key: string;
  label: string;
  description: string;
  icon: LucideIcon;
  webPath: string;
  feature?: FeatureKey;
  writeOnly?: boolean;
};

export const ADMIN_WEB_LINKS: readonly AdminWebLink[] = [
  { key: 'units', label: 'Daireler ve sakinler', description: 'Daire tanımları, davet, taşınma ve mülk devri.', icon: Building2, webPath: '/admin/units' },
  { key: 'finance', label: 'Finans (tüm ekranlar)', description: 'Aidat tahakkuku, banka ekstresi, raporlar ve dönem kapanışı.', icon: Wallet, webPath: '/admin/finance' },
  { key: 'meters', label: 'Sayaçlar', description: 'Sayaç sicili, okuma dönemleri ve dağıtım.', icon: Gauge, webPath: '/admin/meters', feature: 'modules.meters' },
  { key: 'polls', label: 'Oylamalar', description: 'Anket ve oylamalar.', icon: Vote, webPath: '/admin/polls', feature: 'modules.pollsAssemblies' },
  { key: 'assemblies', label: 'Genel Kurul', description: 'Kat malikleri kurulu toplantıları.', icon: Landmark, webPath: '/admin/assemblies', feature: 'modules.pollsAssemblies' },
  { key: 'tenders', label: 'İhaleler', description: 'Teklif toplama ve ihaleler.', icon: Scale, webPath: '/admin/tenders', feature: 'modules.tenders' },
  { key: 'team', label: 'Ekip', description: 'Yönetim ekibi, görevliler ve roller.', icon: Users, webPath: '/admin/team' },
  { key: 'audit', label: 'Denetim kaydı', description: 'Değiştirilemez işlem geçmişi.', icon: ShieldCheck, webPath: '/admin/audit', feature: 'modules.auditLog' },
  { key: 'settings', label: 'Site ayarları', description: 'Site bilgileri, tahsilat hesabı ve yasal metinler.', icon: Settings, webPath: '/admin/settings', writeOnly: true },
];

export function adminWebLinksFor(canWrite: boolean, isEnabled: (key: FeatureKey) => boolean = () => true, items: readonly AdminWebLink[] = ADMIN_WEB_LINKS) {
  return items.filter((i) => (!i.writeOnly || canWrite) && (!i.feature || isEnabled(i.feature)));
}
