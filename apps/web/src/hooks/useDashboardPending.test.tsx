// @vitest-environment happy-dom
/**
 * Genel Bakis bekleyen isler: gercek React Query istemcisi ve gercek kancalarla, yalnizca ag katmani
 * (apiClient) taklit edilir. Kapali modulun istegi hic atilmaz (yalnizca bayrak argumani degil).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let features: Record<string, boolean> = {};
const requested: string[] = [];
const RESPONSE = { items: [], total: 0, reversals: [], pendingCount: 0, pending: [], lockedThrough: null };

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: 'apartment_manager', apartmentId: 'apt-1', sub: 'u-1' } }) }));
vi.mock('@/context/SiteFeaturesContext', () => ({
  useFeature: (k: string) => features[k] ?? false,
  // Adim 4b: bekleyen finans kalemleri de site ozelligine gore suzulur.
  useSiteFeatures: () => ({ status: 'ready', isEnabled: (k: string) => features[k] ?? false }),
}));
vi.mock('@/lib/api/client', () => ({
  apiClient: {
    get: vi.fn(async (path: string) => {
      requested.push(path);
      return RESPONSE;
    }),
  },
}));

const { useDashboardPending } = await import('./useDashboardPending');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let result: ReturnType<typeof useDashboardPending> | undefined;

function Probe() {
  result = useDashboardPending(new Date('2026-11-28T09:00:00.000Z'));
  return null;
}

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  // Etkin sorgularin donmesini bekle.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  requested.length = 0;
  result = undefined;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

const MODULE_PATHS = ['/api/tenders', '/api/reservations', '/api/equipment', '/api/assemblies'];

describe('Genel Bakis bekleyen isler: kapali modul', () => {
  it('modul kapaliyken ihale, rezervasyon, ekipman ve genel kurul istegi hic atilmaz; cekirdek kaynaklar okunur', async () => {
    features = { 'admin.debtRestructure': true };
    await render();
    for (const p of MODULE_PATHS) expect(requested.some((r) => r.startsWith(p))).toBe(false);
    expect(requested).toContain('/api/finance/dashboard');
    expect(requested.some((r) => r.includes('/board'))).toBe(true);
    expect(result?.isPending).toBe(false);
    expect(result?.failed).toEqual([]);
  });

  it('modul acikken ayni kaynaklar okunur', async () => {
    features = { 'admin.debtRestructure': true, 'modules.tenders': true, 'modules.reservations': true, 'modules.equipment': true, 'modules.pollsAssemblies': true };
    await render();
    for (const p of MODULE_PATHS) expect(requested.some((r) => r.startsWith(p))).toBe(true);
  });
});
