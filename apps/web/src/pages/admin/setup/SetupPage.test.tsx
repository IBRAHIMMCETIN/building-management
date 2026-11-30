// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupStep, SiteSetupProgress } from '@/lib/api/siteSetup';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const step = (key: SetupStep['key'], status: SetupStep['status'], over: Partial<SetupStep> = {}): SetupStep => ({
  key,
  status,
  required: key !== 'residentInvite',
  confirmable: !['units', 'team'].includes(key),
  detail: {},
  ...over,
});

const state: { progress: SiteSetupProgress; isPlatformAdmin: boolean } = { progress: { mode: 'live' }, isPlatformAdmin: false };
const confirmMutate = vi.fn();
const completeMutate = vi.fn();
const leave = vi.fn(async () => ({}));
const navigate = vi.fn();

vi.mock('@/hooks/useSiteSetup', () => ({
  useSiteSetup: () => ({ isPending: false, isError: false, data: state.progress }),
  useSetupStepConfirmation: () => ({ isPending: false, isError: false, mutate: confirmMutate }),
  useCompleteSiteSetup: () => ({ isPending: false, isError: false, mutate: completeMutate }),
}));
vi.mock('@/hooks/useContexts', () => ({ useContexts: () => ({ data: { isPlatformAdmin: state.isPlatformAdmin, contexts: [] } }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ canLeaveApartmentContext: true, leaveApartmentContext: leave }) }));
vi.mock('./DuesSetupCard', () => ({ DuesSetupCard: () => <div data-testid="dues-card" /> }));
vi.mock('./InviteCard', () => ({ InviteCard: () => <div data-testid="invite-card" /> }));
vi.mock('react-router', async (orig) => ({ ...(await orig<typeof import('react-router')>()), useNavigate: () => navigate }));

const { SetupPage, stepSummary } = await import('./SetupPage');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  confirmMutate.mockReset();
  completeMutate.mockReset();
  leave.mockClear();
  navigate.mockReset();
  state.isPlatformAdmin = false;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});
function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <MemoryRouter>
        <SetupPage />
      </MemoryRouter>,
    ),
  );
}
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;

const setupProgress = (canComplete: boolean): SiteSetupProgress => ({
  mode: 'setup',
  setup: { status: 'in_progress', startedAt: '2026-11-30T08:00:00Z', startedBy: 'admin-1' },
  steps: [
    step('units', 'done', { detail: { units: 120 } }),
    step('people', canComplete ? 'done' : 'todo', { detail: { people: 150, unitsWithoutOwner: canComplete ? 0 : 3 } }),
    step('openingBalances', 'confirmed', { confirmation: { at: '', by: 'mgr', note: 'Devir yok' } }),
    step('accountChart', canComplete ? 'confirmed' : 'todo'),
    step('duesPlan', canComplete ? 'done' : 'todo', { detail: { enabled: canComplete, totalAmount: 1_500_000, dueDayOfMonth: 10 } }),
    step('bank', 'done', { detail: { residentVisible: true, accounts: 1 } }),
    step('team', canComplete ? 'done' : 'todo', { detail: { managers: canComplete ? 1 : 0 } }),
    step('residentInvite', 'todo'),
  ],
  canComplete,
  blockers: canComplete ? [] : ['people', 'accountChart', 'duesPlan', 'team'],
});

describe('Adim 6-2/6-3: Kurulum ekrani', () => {
  it('canli sitede tamamlandi mesaji', () => {
    state.progress = { mode: 'live' };
    render();
    expect(container.textContent).toContain('kurulumu tamamlandı');
  });

  it('adim durumlari, ozetler, eksikler; aidat karti ekranda; onaylama notla gider', () => {
    state.progress = setupProgress(false);
    render();
    expect(container.textContent).toContain('120 aktif daire');
    expect(container.textContent).toContain('maliki olmayan daire: 3');
    expect(container.textContent).toContain('Not: Devir yok');
    expect(container.querySelector('[data-testid="dues-card"]')).not.toBeNull();
    expect(container.textContent).toContain('Önce şu adımları tamamlayın');
    expect(button('Kurulumu tamamla')?.disabled).toBe(true);
    act(() => button('Gözden geçirdim')?.click());
    act(() => [...container.querySelectorAll('button')].filter((b) => b.textContent?.includes('Gözden geçirdim')).at(-1)?.click());
    expect(confirmMutate).toHaveBeenCalledWith({ key: 'accountChart', on: true, note: undefined }, expect.anything());
    act(() => button('Geri al')?.click());
    expect(confirmMutate).toHaveBeenLastCalledWith({ key: 'openingBalances', on: false });
  });

  it('tamamla: onay kutusu sart; platform yoneticisi platform paneline doner', async () => {
    state.progress = setupProgress(true);
    state.isPlatformAdmin = true;
    render();
    const finish = () => button('Kurulumu tamamla') as HTMLButtonElement;
    expect(finish().disabled).toBe(true);
    act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
    expect(finish().disabled).toBe(false);
    act(() => finish().click());
    expect(completeMutate).toHaveBeenCalledTimes(1);
    await act(async () => {
      await completeMutate.mock.calls[0]![1].onSuccess();
    });
    expect(leave).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/admin/apartments', { replace: true });
  });

  it('ozetler kisisel veri icermez (yalnizca sayilar)', () => {
    expect(stepSummary(step('team', 'done', { detail: { managers: 2 } }))).toBe('2 yönetici');
    expect(stepSummary(step('accountChart', 'todo'))).toBeNull();
  });
});
