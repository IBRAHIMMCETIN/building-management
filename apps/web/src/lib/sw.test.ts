import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// public/sw.js duz bir betik (modul degil): sahte `self`, `caches` ve `fetch` ile calistirilip
// fetch dinleyicisinin /assets/* yanitlarini nasil sakladigi denetlenir.
const SOURCE = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8');

type FetchEvent = { request: Request; respondWith: (p: Promise<Response>) => void };

function loadWorker(network: Response) {
  const put = vi.fn().mockResolvedValue(undefined);
  const cache = { put, addAll: vi.fn() };
  const caches = {
    match: vi.fn().mockResolvedValue(undefined),
    open: vi.fn().mockResolvedValue(cache),
    keys: vi.fn().mockResolvedValue([]),
  };
  const listeners: Record<string, (e: FetchEvent) => void> = {};
  const self = {
    location: { origin: 'https://yonesist.com' },
    addEventListener: (type: string, fn: (e: FetchEvent) => void) => (listeners[type] = fn),
  };
  const fetchMock = vi.fn().mockResolvedValue(network);
  new Function('self', 'caches', 'fetch', SOURCE)(self, caches, fetchMock);

  async function request(path: string) {
    let pending: Promise<Response> | undefined;
    listeners.fetch!({ request: new Request(`https://yonesist.com${path}`), respondWith: (p) => (pending = p) });
    const res = await pending;
    await new Promise((r) => setTimeout(r, 0)); // caches.open(...).then(put) tamamlansin
    return res;
  }
  return { request, put };
}

describe('service worker /assets/* onbellegi', () => {
  it('JS dosyasini saklar', async () => {
    const js = new Response('export {}', { headers: { 'content-type': 'application/javascript' } });
    const { request, put } = loadWorker(js);
    await request('/assets/appRoot-abc.js');
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('dagitim aninda donen HTML yaniti (SPA sayfasi) saklamaz', async () => {
    const html = new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const { request, put } = loadWorker(html);
    const res = await request('/assets/appRoot-yeni.js');
    expect(res?.status).toBe(200);
    expect(put).not.toHaveBeenCalled();
  });

  it('404 yaniti saklamaz', async () => {
    const missing = new Response('yok', { status: 404, headers: { 'content-type': 'text/html' } });
    const { request, put } = loadWorker(missing);
    await request('/assets/olmayan.js');
    expect(put).not.toHaveBeenCalled();
  });
});
