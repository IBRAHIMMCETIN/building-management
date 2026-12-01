import { describe, expect, it } from 'vitest';
import { PRIVACY_REQUEST_TYPES, PRIVACY_REQUEST_TYPE_LABELS, isOpenRequest, requestDeadline } from './privacy';

describe('Adim 8-5: basvuru suresi', () => {
  const created = '2026-12-01T09:00:00.000Z';
  const at = (days: number) => new Date(Date.parse(created) + days * 86_400_000 + 60_000);
  it('20. gunde uyari, 30. gunde gecikme', () => {
    expect(requestDeadline(created, at(0))).toEqual({ daysElapsed: 0, daysLeft: 30, level: 'ok' });
    expect(requestDeadline(created, at(19)).level).toBe('ok');
    expect(requestDeadline(created, at(20))).toMatchObject({ daysLeft: 10, level: 'warning' });
    expect(requestDeadline(created, at(30))).toMatchObject({ daysLeft: 0, level: 'overdue' });
  });
  it('etiketler ve acik durumlar', () => {
    expect(PRIVACY_REQUEST_TYPES.every((t) => PRIVACY_REQUEST_TYPE_LABELS[t].length > 0)).toBe(true);
    expect(isOpenRequest('received')).toBe(true);
    expect(isOpenRequest('answered')).toBe(false);
  });
});
