// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { phoneFlowError } from '@bm/shared/auth/errors';
import type { PhoneCodeResult, PhoneSignInStart } from '@bm/shared/auth/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const startPhoneSignIn = vi.fn<(phone: string) => Promise<PhoneSignInStart>>();
const confirmPhoneCode = vi.fn<(code: string) => Promise<PhoneCodeResult>>();
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ startPhoneSignIn, confirmPhoneCode, phoneSignInSupported: true }) }));

const { PhoneLoginForm } = await import('./PhoneLoginForm');

const codeSent: PhoneSignInStart = { type: 'codeSent', challenge: { phone: '+90 5** *** 45 67', codeLength: 6, expiresInSeconds: 300, attemptsLeft: 3 } };
const SESSION = { idToken: 'i', accessToken: 'a', claims: { sub: 'u', exp: 0 } };

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let t = 1_000_000;
const now = () => t;
const onStep = vi.fn();
const onUseEmail = vi.fn();

beforeEach(() => {
  t = 1_000_000;
  startPhoneSignIn.mockReset().mockResolvedValue(codeSent);
  confirmPhoneCode.mockReset();
  onStep.mockReset();
  onUseEmail.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  act(() =>
    root.render(
      <QueryClientProvider client={qc}>
        <PhoneLoginForm onStep={onStep} onUseEmail={onUseEmail} now={now} />
      </QueryClientProvider>,
    ),
  );
}
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
/** Gonder dugmesinin formu (happy-dom'da tiklama formu gondermeyebilir; diger form testleriyle ayni yol). */
const submit = (label: string) => button(label).form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const phoneInput = () => container.querySelector<HTMLInputElement>('input[type="tel"]') as HTMLInputElement;
const codeBox = () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]') as HTMLInputElement;
function type(el: HTMLInputElement, v: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const flush = () => act(async () => new Promise((r) => setTimeout(r, 10)));

async function toCodeStep() {
  render();
  act(() => type(phoneInput(), '05321234567'));
  await act(async () => {
    submit('WhatsApp ile kod gönder');
  });
  await flush();
}

describe('telefonla giris formu (web)', () => {
  it('numara yazarken bicimlenir; gecersiz numarada istek gonderilmez', async () => {
    render();
    act(() => type(phoneInput(), '05321234567'));
    expect(phoneInput().value).toBe('+90 532 123 45 67');
    act(() => type(phoneInput(), '0212 123'));
    await act(async () => {
      submit('WhatsApp ile kod gönder');
    });
    expect(startPhoneSignIn).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Geçerli bir cep telefonu');
  });

  it('kod adimi: maskeli numara, kalan hak, 60 sn sayac; dogru kodla giris adimi iletilir', async () => {
    confirmPhoneCode.mockResolvedValue({ type: 'signedIn', step: { type: 'done', session: SESSION } });
    await toCodeStep();
    expect(startPhoneSignIn).toHaveBeenCalledWith('+905321234567');
    expect(container.textContent).toContain('+90 5** *** 45 67');
    expect(container.textContent).toContain('Kalan deneme hakkı: 3');
    expect(button('Yeni kod (1:00)').disabled).toBe(true);

    act(() => type(codeBox(), '123456'));
    await flush();
    expect(confirmPhoneCode).toHaveBeenCalledWith('123456');
    expect(onStep).toHaveBeenCalledWith({ type: 'done', session: SESSION });
  });

  it('yanlis kod kalan hakki gosterir; kilitte kod alani kapanir', async () => {
    confirmPhoneCode.mockResolvedValueOnce({ type: 'retry', attemptsLeft: 2 }).mockRejectedValueOnce(phoneFlowError('PhoneCodeLocked'));
    await toCodeStep();
    act(() => type(codeBox(), '000000'));
    await flush();
    expect(container.textContent).toContain('Kod hatalı. Kalan deneme hakkı: 2');

    act(() => type(codeBox(), '000001'));
    await flush();
    expect(container.textContent).toContain('Yeni kod isteyin');
    expect(container.textContent).not.toContain('Kalan deneme hakkı: ');
    expect(button('Giriş yap').disabled).toBe(true);
    expect(container.querySelector('fieldset')?.disabled).toBe(true);
  });

  it('sayac bitince yeni kod istenebilir', async () => {
    await toCodeStep();
    t += 61_000;
    await vi.waitFor(() => expect(button('Yeni kod gönder')).toBeTruthy(), { timeout: 3000 });
    expect(button('Yeni kod gönder').disabled).toBe(false);
    await act(async () => button('Yeni kod gönder').click());
    await flush();
    expect(startPhoneSignIn).toHaveBeenCalledTimes(2);
    expect(startPhoneSignIn).toHaveBeenLastCalledWith('+905321234567');
    expect(button('Yeni kod (1:00)').disabled).toBe(true);
  });

  it('numarayi degistir ilk adima doner', async () => {
    await toCodeStep();
    act(() => button('Numarayı değiştir').click());
    expect(phoneInput()).toBeTruthy();
  });

  it('uygun olmayan numara: tek tip mesaj ve e-posta ile giris', async () => {
    startPhoneSignIn.mockResolvedValue({ type: 'unavailable' });
    render();
    act(() => type(phoneInput(), '05550000000'));
    await act(async () => {
      submit('WhatsApp ile kod gönder');
    });
    await flush();
    expect(container.textContent).toContain('Bu numarayla telefonla giriş yapılamıyor');
    act(() => button('E-posta ile giriş yap').click());
    expect(onUseEmail).toHaveBeenCalled();
  });

  it('test modu kutusu yalnizca sunucu debugOtp gonderdiyse gorunur', async () => {
    await toCodeStep();
    expect(container.querySelector('[data-testid="debug-otp"]')).toBeNull();
    expect(container.textContent).not.toContain('Test modu');
  });

  it('test modu (debugOtp): kod gosterilir, "Kodu doldur" kodu girer ve dogrular', async () => {
    startPhoneSignIn.mockResolvedValue({ type: 'codeSent', challenge: { ...codeSent.challenge, debugOtp: '482913' } });
    confirmPhoneCode.mockResolvedValue({ type: 'signedIn', step: { type: 'done', session: SESSION } });
    await toCodeStep();
    expect(container.textContent).toContain('Test modu');
    expect(container.querySelector('[data-testid="debug-otp"]')?.textContent).toBe('482913');
    await act(async () => {
      button('Kodu doldur').click();
    });
    await flush();
    expect(confirmPhoneCode).toHaveBeenCalledWith('482913');
    expect(onStep).toHaveBeenCalledWith({ type: 'done', session: SESSION });
  });
});
