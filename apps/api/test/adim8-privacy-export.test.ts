/**
 * Adim 8-5 (K5) - "Verilerimi indir": yalnizca oturum sahibinin aktif sitedeki verisi; PDF + JSON;
 * gunde 3 hak; gecici klasor ve 5 dakikalik indirme linki; pano duyurusu PDF'i.
 */
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryDocumentStore } from '../src/modules/documents/store.js';
import type { Payment } from '../src/modules/finance/types.js';
import type { AckRecord } from '../src/modules/privacy/acks.js';
import { EXPORT_DAILY_LIMIT, type ExportPorts, createPrivacyExporter } from '../src/modules/privacy/export.js';
import { pdfSafe, renderBoardNoticePdf } from '../src/modules/privacy/pdf.js';
import type { Person } from '../src/modules/residents/repository.js';

const APT = 'apt-1';
const NOW = new Date('2026-12-01T09:00:00.000Z');

const pay = (paymentId: string, unitId: string, liableParty: 'owner' | 'occupant', paidAt: string, amount = 150050): Payment =>
  ({ paymentId, unitId, liableParty, paidAt, amount, receiptNumber: `M-${paymentId}`, method: 'bank_transfer', siteId: APT }) as Payment;

function setup(store = createMemoryDocumentStore()) {
  const used = new Map<string, number>();
  const audits: unknown[] = [];
  const ports: ExportPorts = {
    getSiteName: async () => 'Lale Sitesi',
    getPerson: async (_a, id) => (id === 'u1' ? ({ userId: 'u1', fullName: 'Ayşe Yılmaz', email: 'ayse@ornek.com', phone: '+905321234567' } as Person) : undefined),
    listMemberships: async () =>
      [
        // u1: A-1 kiracisi (2025-2026) ve B-2'nin oturmayan maliki.
        { userId: 'u1', unitId: 'a1', relation: 'tenant', residesInUnit: true, startDate: '2025-01-01', endDate: '2026-06-30', status: 'ended' },
        { userId: 'u1', unitId: 'b2', relation: 'owner', residesInUnit: false, startDate: '2024-01-01', status: 'active' },
        { userId: 'u2', unitId: 'a1', relation: 'tenant', residesInUnit: true, startDate: '2026-07-01', status: 'active' },
      ] as never,
    listRoles: async () => [],
    unitLabels: async () => new Map([['a1', 'A-1'], ['b2', 'B-2']]),
    listUnitPayments: async (_a, unitId) =>
      unitId === 'a1'
        ? [pay('p1', 'a1', 'occupant', '2026-03-05'), pay('p2', 'a1', 'occupant', '2026-08-05'), pay('p3', 'a1', 'owner', '2026-03-05')]
        : [pay('p4', 'b2', 'owner', '2026-02-01'), pay('p5', 'b2', 'occupant', '2026-02-01')],
    listTickets: async () => [
      { ticketId: 't1', number: 'T-1', title: 'Musluk', status: 'closed', createdAt: '2026-04-01T08:00:00.000Z', createdBy: 'u1' },
      { ticketId: 't2', number: 'T-2', title: 'Asansör', status: 'open', createdAt: '2026-04-02T08:00:00.000Z', createdBy: 'u2' },
    ],
    getWhatsApp: async () => ({ enabled: true, consentVersion: 'v1', consentAt: '2026-05-01T00:00:00.000Z' }),
    listAcks: async () =>
      [
        { doc: 'kvkk', version: 'v3', kind: 'read', at: '2026-12-01T08:00:00.000Z', apartmentId: APT },
        { doc: 'kvkk', version: 'v3', kind: 'read', at: '2026-12-01T08:00:00.000Z', apartmentId: 'apt-2' },
      ] as AckRecord[],
    listRequests: async () => [],
    consumeQuota: vi.fn(async (userId: string, day: string, limit: number) => {
      const k = `${userId}|${day}`;
      const n = used.get(k) ?? 0;
      if (n >= limit) return false;
      used.set(k, n + 1);
      return true;
    }),
    usedToday: async (userId, day) => used.get(`${userId}|${day}`) ?? 0,
    store: () => store.store,
    audit: async (d) => {
      audits.push(d);
    },
    now: () => NOW,
  };
  return { exporter: createPrivacyExporter(ports), store, audits };
}

describe('adim 8-5 - kisisel veri disa aktarma', () => {
  it('yalnizca kisinin sorumlu oldugu taraf ve uyelik donemindeki odemeler; baskasinin talebi ve baska site onayi yok', async () => {
    const { exporter } = setup();
    const data = await exporter.collect(APT, 'u1');
    expect(data.person).toEqual({ userId: 'u1', fullName: 'Ayşe Yılmaz', email: 'ayse@ornek.com', phone: '+905321234567' });
    expect(data.units.map((u) => u.unit)).toEqual(['A-1', 'B-2']);
    expect(data.payments.map((p) => p.receiptNumber)).toEqual(['M-p1', 'M-p4']);
    expect(data.tickets.map((t) => t.number)).toEqual(['T-1']);
    expect(data.legalAcknowledgements).toHaveLength(1);
    expect(data.whatsappNotifications).toEqual({ enabled: true, consentVersion: 'v1', consentAt: '2026-05-01T00:00:00.000Z' });
    expect(data.dataController).toMatch(/veri sorumlusu/);
  });

  it('PDF + JSON gecici klasore yazilir, indirme linki 5 dakika; denetimde kisisel veri yok; gunde 3 hak', async () => {
    const { exporter, store, audits } = setup();
    expect(await exporter.exportsLeft('u1')).toBe(EXPORT_DAILY_LIMIT);
    const out = await exporter.run({ apartmentId: APT, userId: 'u1' });
    const keys = [...store.objects.keys()];
    expect(keys).toHaveLength(2);
    for (const k of keys) expect(k.startsWith(`tmp/${APT}/privacy-exports/u1/2026-12-01-`)).toBe(true);
    expect(out.pdf.fileName).toBe('kisisel-verilerim-2026-12-01.pdf');
    expect(out.json.contentType).toBe('application/json');
    expect(out.pdf.url).toContain('ttl=300');
    expect(out.pdf.url).toContain(encodeURIComponent('attachment'));
    expect(out.pdf.expiresAt).toBe('2026-12-01T09:05:00.000Z');
    const pdfKey = keys.find((k) => k.endsWith('.pdf'))!;
    const doc = await PDFDocument.load(store.objects.get(pdfKey)!.body);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    const json = JSON.parse(new TextDecoder().decode(store.objects.get(keys.find((k) => k.endsWith('.json'))!)!.body));
    expect(json.payments).toHaveLength(2);
    expect(audits).toEqual([{ apartmentId: APT, action: 'privacy.export', target: { type: 'user', id: 'u1' }, actorId: 'u1', details: { payments: 2, tickets: 1 } }]);
    await exporter.run({ apartmentId: APT, userId: 'u1' });
    await exporter.run({ apartmentId: APT, userId: 'u1' });
    expect(await exporter.exportsLeft('u1')).toBe(0);
    await expect(exporter.run({ apartmentId: APT, userId: 'u1' })).rejects.toMatchObject({ code: 'rate_limited', httpStatus: 429 });
  });
});

describe('adim 8-2 - pano duyurusu PDF', () => {
  it('tek sayfa A4, site adiyla; desteklenmeyen karakterler guvenli hale gelir', async () => {
    const bytes = await renderBoardNoticePdf({ siteName: 'Lale Sitesi', generatedAt: NOW.toISOString() });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect(Math.round(width)).toBe(595);
    expect(Math.round(height)).toBe(842);
    expect(pdfSafe('“Çalışkan” — Öğüt')).not.toMatch(/[“”—]/);
  });
});
