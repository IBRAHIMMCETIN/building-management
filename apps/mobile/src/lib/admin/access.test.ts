import { ADMIN_WEB_LINKS, adminCanWrite, adminWebLinksFor } from './access';

describe('yonetim paneli erisimi', () => {
  it('yalnizca yonetici ve yonetim firmasi yazar; denetci ve digerleri yazamaz', () => {
    expect(adminCanWrite('apartment_manager')).toBe(true);
    expect(adminCanWrite('management_company')).toBe(true);
    for (const role of ['observer', 'resident', 'building_staff', 'security_guard', 'platform_admin'] as const) expect(adminCanWrite(role)).toBe(false);
    expect(adminCanWrite(undefined)).toBe(false);
  });

  it('Diğer: denetciye yazma gerektiren baglanti gosterilmez', () => {
    const keys = (canWrite: boolean) => adminWebLinksFor(canWrite).map((l) => l.key);
    expect(keys(true)).toContain('settings');
    expect(keys(false)).not.toContain('settings');
    expect(keys(false)).toContain('units');
  });

  it('Diğer: kapali site ozelligine bagli baglanti gizlenir', () => {
    const links = adminWebLinksFor(true, (key) => key !== 'modules.pollsAssemblies');
    expect(links.map((l) => l.key)).not.toContain('polls');
    expect(links.map((l) => l.key)).not.toContain('assemblies');
    expect(links.map((l) => l.key)).toContain('finance');
  });

  it('tum baglantilar web yonetim paneline gider', () => {
    for (const link of ADMIN_WEB_LINKS) expect(link.webPath.startsWith('/admin')).toBe(true);
  });
});
