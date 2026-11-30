import { describe, expect, it, vi } from 'vitest';
vi.mock('./client', () => ({ apiClient: {} }));
const { sendAllInvites } = await import('./residentInvites');
const { setupProgressText } = await import('./platform');

const r = (processed: number, remaining: number, sent = processed) => ({ processed, sent, deferred: 0, failed: 0, skipped: 0, notEligible: 0, remaining });

describe('Adim 6-5: toplu davet dongusu', () => {
  it('kalan sifirlanana kadar 50lik istekler; ozet toplanir', async () => {
    const send = vi.fn().mockResolvedValueOnce(r(50, 70)).mockResolvedValueOnce(r(50, 20)).mockResolvedValueOnce(r(20, 0));
    const progress = vi.fn();
    const total = await sendAllInvites(send, progress);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledWith({ attestation: true });
    expect(total).toMatchObject({ processed: 120, sent: 120, remaining: 0 });
    expect(progress).toHaveBeenCalledTimes(3);
  });

  it('ilerleme durursa (islenen 0) dongu biter', async () => {
    const send = vi.fn().mockResolvedValue(r(0, 5));
    await sendAllInvites(send);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('Adim 6-4: platform kurulum ozeti metni', () => {
  it('yalnizca sayilar; yonetici yoksa uyari', () => {
    const p = { siteId: 's', stepsDone: 5, stepsTotal: 8, canComplete: false, units: 120, people: 150, unitsWithoutOwner: 3, managers: 0, invited: 40 };
    expect(setupProgressText(p)).toBe('Kurulum 5/8 · 120 daire · 150 kişi · 40 davet · yönetici yok');
    expect(setupProgressText({ ...p, managers: 1 })).not.toContain('yönetici yok');
  });
});
