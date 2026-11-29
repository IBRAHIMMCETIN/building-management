import { describe, expect, it } from 'vitest';
import { MANAGEMENT_NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_FEATURES, visibleNotificationCategories } from './notificationPreferences';

describe('Adim 4b: bildirim tercihleri kapali modulleri gizler', () => {
  it('opsiyonel modullerin konulari ilgili anahtara bagli; cekirdek konular bagli degil', () => {
    expect(NOTIFICATION_CATEGORY_FEATURES).toEqual({
      gate: 'modules.gate',
      reservations: 'modules.reservations',
      polls: 'modules.pollsAssemblies',
      assemblies: 'modules.pollsAssemblies',
      tenders: 'modules.tenders',
    });
  });

  it('tum moduller kapaliyken yalnizca aidat, duyuru, ariza (ve yonetimde abonelik)', () => {
    expect(visibleNotificationCategories(NOTIFICATION_CATEGORIES, () => false)).toEqual(['finance', 'announcements', 'tickets']);
    expect(visibleNotificationCategories([...NOTIFICATION_CATEGORIES, ...MANAGEMENT_NOTIFICATION_CATEGORIES], () => false)).toEqual(['finance', 'announcements', 'tickets', 'billing']);
  });

  it('acik modulun konulari sirasiyla gorunur', () => {
    expect(visibleNotificationCategories(NOTIFICATION_CATEGORIES, (k) => k === 'modules.pollsAssemblies')).toEqual(['finance', 'announcements', 'tickets', 'polls', 'assemblies']);
    expect(visibleNotificationCategories(NOTIFICATION_CATEGORIES, () => true)).toEqual([...NOTIFICATION_CATEGORIES]);
  });
});
