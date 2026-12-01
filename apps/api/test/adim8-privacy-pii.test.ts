/**
 * Adim 8-3 - kisisel veri minimizasyonu: log maskeleme, defter metinleri ve statik log taramasi.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { toLedgerEntries, withoutPii } from '../src/modules/finance/repository.js';
import type { Transaction } from '../src/modules/finance/types.js';
import { findPiiKinds, installLogMasking, isTckn, maskPii } from '../src/observability/pii.js';

// Resmi algoritmaya uyan ornek T.C. kimlik no (gercek kisiye ait degil; kontrol haneleri hesaplanmis).
const TCKN = '10000000146';
const IBAN = 'TR33 0006 1005 1978 6457 8413 26';

describe('adim 8-3 - maskPii / findPiiKinds', () => {
  it('T.C. kimlik no kontrol haneleri; rastgele 11 hane yakalanmaz', () => {
    expect(isTckn(TCKN)).toBe(true);
    expect(isTckn('12345678901')).toBe(false);
    expect(isTckn('01234567890')).toBe(false);
    expect(maskPii('ref 12345678901')).toBe('ref 12345678901');
  });

  it('e-posta, IBAN, telefon ve TCKN maskelenir; tutar / tarih / daire etiketi korunur', () => {
    const text = `Ayse ayse.yilmaz@ornek.com ${IBAN} +90 532 123 45 67 05321234567 ${TCKN} A-12 1.500,50 TL 2026-12-01`;
    const masked = maskPii(text);
    expect(masked).not.toContain('ayse.yilmaz@ornek.com');
    expect(masked).toContain('a***@o***');
    expect(masked).not.toContain('1978 6457');
    expect(masked).toMatch(/TR\*\* \*\*\*\* \*\*\*\* \*\*\*\* \*\*\*\* 1326/);
    expect(masked).not.toContain('532 123 45 67');
    expect(masked).not.toContain('05321234567');
    expect(masked).not.toContain(TCKN);
    expect(masked).toContain('A-12 1.500,50 TL 2026-12-01');
    expect(findPiiKinds(masked)).toEqual([]);
  });

  it('ic ice yapilarda tur tespiti', () => {
    expect(findPiiKinds({ a: [{ b: 'x@y.com' }], c: `iban ${IBAN}`, d: '0532 123 45 67', e: TCKN }).sort()).toEqual(['email', 'iban', 'phone', 'tckn']);
    expect(findPiiKinds({ amount: 150050, unit: 'B-4', date: '2026-12-01' })).toEqual([]);
  });

  it('installLogMasking: metin ve hata mesajlari maskelenir, nesne / sayi dokunulmaz; iki kez kurulmaz', () => {
    const out: unknown[][] = [];
    const fake = {
      log: (...a: unknown[]) => out.push(a),
      info: (...a: unknown[]) => out.push(a),
      warn: (...a: unknown[]) => out.push(a),
      error: (...a: unknown[]) => out.push(a),
      debug: (...a: unknown[]) => out.push(a),
    };
    installLogMasking(fake);
    installLogMasking(fake);
    fake.info(JSON.stringify({ msg: 'invite_sent', to: 'ali@ornek.com', phone: '+905321234567' }), 42);
    fake.error(new Error(`Gecersiz IBAN ${IBAN}`));
    expect(out).toHaveLength(2);
    expect(String(out[0]![0])).not.toMatch(/ali@ornek|5321234567/);
    expect(out[0]![1]).toBe(42);
    expect((out[1]![0] as Error).message).not.toContain('1978');
  });
});

describe('adim 8-3 - mali defter kisisel veri tasimaz', () => {
  const tx = (over: Partial<Transaction> = {}): Transaction =>
    ({
      PK: 'APT#apt-1',
      SK: 'TX#t1',
      entityType: 'TRANSACTION',
      transactionId: 't1',
      siteId: 'apt-1',
      kind: 'payment',
      date: '2026-12-01',
      description: 'Aidat tahsilatı A-12',
      lines: [
        { accountId: 'bank', side: 'debit', amount: 150050 },
        { accountId: 'recv-u1-occupant', side: 'credit', amount: 150050, unitId: 'u1', liableParty: 'occupant' },
      ],
      totalAmount: 150050,
      createdAt: '2026-12-01T09:00:00.000Z',
      createdBy: 'u-manager',
      ...over,
    }) as Transaction;

  it('aciklama ve gerekcedeki telefon / e-posta / IBAN / TCKN maskelenir; temiz islem ayni nesne kalir', () => {
    const clean = tx();
    expect(withoutPii(clean)).toBe(clean);
    const dirty = withoutPii(tx({ description: `Havale ${IBAN} gönderen 0532 123 45 67`, reason: `Düzeltme ali@ornek.com ${TCKN}` }));
    expect(findPiiKinds([dirty.description, dirty.reason])).toEqual([]);
    expect(dirty.description).toContain('Havale');
  });

  it('defter satiri yalnizca izinli alanlari tasir (ad, iletisim, IBAN alani yok)', () => {
    const allowed = ['PK', 'SK', 'entityType', 'entryId', 'transactionId', 'siteId', 'accountId', 'side', 'amount', 'date', 'lineNo', 'unitId', 'liableParty', 'createdAt', 'createdBy'];
    for (const entry of toLedgerEntries(tx({ description: `Ödeme ${IBAN}` }))) {
      for (const key of Object.keys(entry)) expect(allowed).toContain(key);
      expect(findPiiKinds(entry)).toEqual([]);
    }
  });
});

describe('adim 8-3 - statik tarama: loglara kisisel veri alani yazilmaz', () => {
  const SRC = fileURLToPath(new URL('../src', import.meta.url));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts')) files.push(p);
    }
  };
  walk(SRC);
  const CALL = /\b(console|log|logger)\.(log|info|warn|error|debug)\(/g;
  const FIELD = /\.phone\b|\.email\b|\bfullName\b|\biban\b|\bpayerName\b|\bcounterpartyName\b|\bdisplayName\b/i;

  it('log cagrilari ad / telefon / e-posta / IBAN alanina basvurmaz', () => {
    expect(files.length).toBeGreaterThan(50);
    const offenders: string[] = [];
    for (const file of files) {
      const s = readFileSync(file, 'utf8');
      for (const m of s.matchAll(CALL)) {
        let i = (m.index ?? 0) + m[0].length;
        let depth = 1;
        while (i < s.length && depth > 0) {
          if (s[i] === '(') depth++;
          else if (s[i] === ')') depth--;
          i++;
        }
        const call = s.slice(m.index, i);
        if (FIELD.test(call)) offenders.push(`${file.slice(SRC.length)}:${s.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('Lambda giris noktalari log maskelemesini kurar', () => {
    const entries = files.filter((f) => /[\\/](lambda[^\\/]*|[a-z-]+-worker)\.ts$/.test(f));
    expect(entries.length).toBeGreaterThan(3);
    const missing = entries.filter((f) => !readFileSync(f, 'utf8').includes('installLogMasking()'));
    expect(missing.map((f) => f.slice(SRC.length))).toEqual([]);
  });
});
