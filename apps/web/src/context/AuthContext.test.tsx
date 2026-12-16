// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider, QueryObserver, useQuery } from '@tanstack/react-query';
import { act, use } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sm = vi.hoisted(() => {
  const base = { status: 'ready' as const, session: { claims: { sub: 'u1', role: 'management_company', apartmentId: 'apt-1', exp: 0 } } };
  const holder: { state: Record<string, unknown> } = { state: base };
  const listeners = new Set<() => void>();
  return {
    base,
    setActiveContext: vi.fn(),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getState: () => holder.state,
    /** Oturum durumunu degistirir (destek modu acilir / kapanir). */
    set: (next: Record<string, unknown>) => {
      holder.state = next;
      for (const l of listeners) l();
    },
    reset: () => {
      holder.state = base;
    },
  };
});
vi.mock('@/lib/auth/sessionManager', () => ({ sessionManager: sm }));
vi.mock('@/lib/auth', () => ({ authAdapter: {} }));

const { AuthContext, AuthProvider, clearForContextSwitch } = await import('./AuthContext');

function seed(client: QueryClient) {
  client.setQueryData(['finance', 'summary', 'apt-1'], { cash: 1 });
  client.setQueryData(['me', 'contexts', 'u1'], { contexts: [] });
  client.setQueryData(['portfolio', 'u1'], { pages: [] });
  client.setQueryData(['portfolio', 'someone-else'], { pages: [] });
}
const keys = (client: QueryClient) => client.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey)).sort();

async function render(client: QueryClient) {
  let value: Parameters<typeof AuthContext.Provider>[0]['value'] = null;
  function Capture() {
    value = use(AuthContext);
    return null;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <Capture />
        </AuthProvider>
      </QueryClientProvider>,
    );
  });
  return { value: () => value as NonNullable<typeof value>, unmount: () => act(async () => root.unmount()) };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  sm.reset();
});

describe('geri yuklenen oturum ve destek modu onbellegi', () => {
  it('geri yuklenen oturumda ilk acilista baslayan sorgu silinmez; verisi gelir (site ozellikleri takilmaz)', async () => {
    const client = new QueryClient();
    let resolve: (v: { features: Record<string, boolean> }) => void = () => undefined;
    const queryFn = vi.fn(() => new Promise<{ features: Record<string, boolean> }>((r) => (resolve = r)));
    let seen: unknown;
    function Child() {
      const q = useQuery({ queryKey: ['site-features', 'apt-1', 'u1'], queryFn });
      seen = q.data;
      return null;
    }
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <AuthProvider>
            <Child />
          </AuthProvider>
        </QueryClientProvider>,
      );
    });
    expect(queryFn).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve({ features: { 'resident.expenseChart': true } });
      // React Query gozlemci bildirimini bir sonraki makro gorevde (setTimeout 0) yayinlar. Sabit 10 ms
      // beklemek yuklu bir tam kosuda yarisa girer (10 ms'lik zamanlayici bildirimden once dolabilir):
      // sorgu basariya gecene kadar bekle, sonra bildirimin yayinlanmasi icin bir makro gorev daha ver.
      const cached = () => client.getQueryCache().find({ queryKey: ['site-features', 'apt-1', 'u1'] });
      for (let i = 0; i < 100 && cached()?.state.status !== 'success'; i++) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(seen).toEqual({ features: { 'resident.expenseChart': true } });
    expect(client.getQueryCache().find({ queryKey: ['site-features', 'apt-1', 'u1'] })?.state.status).toBe('success');
    await act(async () => root.unmount());
  });

  it('destek modu kapaninca (acik -> kapali) apartman verisi silinir; "me" kalir', async () => {
    const client = new QueryClient();
    sm.set({ ...sm.base, support: { sub: 'u1', apartmentId: 'apt-9', sessionId: 's1', expiresAt: '2099-01-01T00:00:00Z' } });
    const view = await render(client);
    seed(client);
    await act(async () => sm.set(sm.base));
    expect(keys(client)).toEqual(['["me","contexts","u1"]']);
    await view.unmount();
  });
});

describe('baglam degisiminde onbellek', () => {
  it('apartman verisi ve bekleyen mutasyonlar silinir; ayni kullanicinin portfoyu kalir', () => {
    const client = new QueryClient();
    seed(client);
    client.getMutationCache().build(client, { mutationFn: async () => 1 });
    clearForContextSwitch(client, 'u1');
    expect(keys(client)).toEqual(['["portfolio","u1"]']);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    seed(client);
    clearForContextSwitch(client, undefined);
    expect(keys(client)).toEqual([]);
  });

  it('yeni baglamda baslamis aktif sorgu silinmez: sifirlanir, yeniden yuklenir, gozlemci takili kalmaz', async () => {
    // Kurulum moduna geciste site ozellikleri sorgusu clearForContextSwitch'ten ONCE baslar; silinirse
    // istegi sessizce iptal edilir ve menu "yukleniyor"da kalir (Toplu Aktarim gorunmez, sayfa bos).
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ['site-features', 'apt-2', 'u1'];
    client.setQueryData(key, { from: 'previous-context' });
    let calls = 0;
    const observer = new QueryObserver(client, { queryKey: key, queryFn: async () => ({ from: 'new-context', call: ++calls }) });
    const unsubscribe = observer.subscribe(() => {});

    clearForContextSwitch(client, 'u1');
    // Onceki baglamin verisi gozlemciye geri sizmaz.
    expect(observer.getCurrentResult().data).not.toEqual({ from: 'previous-context' });

    await vi.waitFor(() => expect(observer.getCurrentResult().status).toBe('success'));
    expect(observer.getCurrentResult().data).toMatchObject({ from: 'new-context' });
    expect(client.getQueryCache().find({ queryKey: key })).toBeDefined();
    unsubscribe();
  });

  it('basarisiz secimde de onceki apartmanin onbellegi temizlenir (hata yine firlatilir)', async () => {
    const client = new QueryClient();
    sm.setActiveContext.mockRejectedValueOnce(new Error('Seçilen apartman/rol doğrulanamadı.'));
    const view = await render(client);
    seed(client);
    await expect(view.value().setActiveContext({ apartmentId: 'apt-2', role: 'observer' })).rejects.toThrow(/doğrulanamadı/);
    expect(keys(client)).toEqual(['["portfolio","u1"]']);

    seed(client);
    sm.setActiveContext.mockResolvedValueOnce({ claims: { sub: 'u1', role: 'observer', apartmentId: 'apt-2', exp: 0 } });
    await expect(view.value().setActiveContext({ apartmentId: 'apt-2', role: 'observer' })).resolves.toMatchObject({ claims: { apartmentId: 'apt-2' } });
    expect(keys(client)).toEqual(['["portfolio","u1"]']);
    await view.unmount();
  });
});
