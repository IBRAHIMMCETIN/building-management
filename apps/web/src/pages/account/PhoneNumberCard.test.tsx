// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Callbacks<T> = { onSuccess?: (v: T) => void; onError?: (e: unknown) => void };
let visible = true;
let mine: unknown;
let startResult: { ok: true; value: unknown } | { ok: false; error: unknown };
let verifyResult: { ok: true; value: unknown } | { ok: false; error: unknown };
const startMutate = vi.fn();
const verifyMutate = vi.fn();
const mutation = (fn: typeof startMutate, result: () => typeof startResult) => ({
  mutate: (arg: unknown, cb: Callbacks<unknown> = {}) => {
    fn(arg);
    const r = result();
    if (r.ok) cb.onSuccess?.(r.value);
    else cb.onError?.(r.error);
  },
  reset: () => {},
  isPending: false,
  isError: false,
  error: null,
});

vi.mock('@/hooks/usePhone', () => ({
  usePhoneCardVisible: () => visible,
  useMyPhone: () => mine,
  useStartPhoneChange: () => mutation(startMutate, () => startResult),
  useVerifyPhoneChange: () => mutation(verifyMutate, () => verifyResult),
}));

const { PhoneNumberCard, phoneChangeMessage } = await import('./PhoneNumberCard');

const challenge = { phone: '+90 5** *** 99 88', codeLength: 6, expiresInSeconds: 300, attemptsLeft: 3 };
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  visible = true;
  mine = { isPending: false, isError: false, data: { phone: '+90 5** *** 45 67' } };
  startResult = { ok: true, value: challenge };
  verifyResult = { ok: true, value: { phone: '+90 5** *** 99 88' } };
  startMutate.mockReset();
  verifyMutate.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<PhoneNumberCard now={() => 1_000_000} />));
}
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
/** Gonder dugmesinin formu (happy-dom'da tiklama formu gondermeyebilir; diger form testleriyle ayni yol). */
const submit = (label: string) => button(label).form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
function type(el: HTMLInputElement, v: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const phoneInput = () => container.querySelector<HTMLInputElement>('input[type="tel"]') as HTMLInputElement;
const codeBox = () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]') as HTMLInputElement;

function toCodeStep() {
  render();
  act(() => button('Numarayı değiştir').click());
  act(() => type(phoneInput(), '05329998877'));
  act(() => {
    submit('WhatsApp ile kod gönder');
  });
}

describe('Hesabim - Telefon numaram', () => {
  it('auth.phoneOtp kapali / yonetim rolu: kart gorunmez', () => {
    visible = false;
    render();
    expect(container.textContent).toBe('');
  });

  it('kayitli numara maskeli gosterilir', () => {
    render();
    expect(container.textContent).toContain('Telefon numaram');
    expect(container.textContent).toContain('+90 5** *** 45 67');
  });

  it('gecersiz numara erken reddedilir; gecerli numaraya E.164 ile kod istenir', () => {
    render();
    act(() => button('Numarayı değiştir').click());
    act(() => type(phoneInput(), '0212 123 45 67'));
    act(() => {
      submit('WhatsApp ile kod gönder');
    });
    expect(startMutate).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Geçerli bir cep telefonu');

    act(() => type(phoneInput(), '05329998877'));
    expect(phoneInput().value).toBe('+90 532 999 88 77');
    act(() => {
      submit('WhatsApp ile kod gönder');
    });
    expect(startMutate).toHaveBeenCalledWith('+905329998877');
    expect(container.textContent).toContain('+90 5** *** 99 88');
    expect(container.textContent).toContain('Kalan deneme hakkı: 3');
    expect(button('Yeni kod (1:00)').disabled).toBe(true);
  });

  it('kod dogrulaninca numara guncellenir', () => {
    toCodeStep();
    act(() => type(codeBox(), '123456'));
    expect(verifyMutate).toHaveBeenCalledWith('123456');
    expect(container.textContent).toContain('Giriş numaranız güncellendi: +90 5** *** 99 88');
  });

  it('yanlis kodda kalan hak; kilitte dogrula pasif', () => {
    verifyResult = { ok: false, error: new ApiError(400, { error: 'otp_invalid', message: 'Kod hatalı.', attemptsLeft: 2 }) };
    toCodeStep();
    act(() => type(codeBox(), '000000'));
    expect(container.textContent).toContain('Kod hatalı. Kalan deneme hakkı: 2');
    expect(container.textContent).toContain('Kalan deneme hakkı: 2');

    verifyResult = { ok: false, error: new ApiError(429, { error: 'otp_locked', message: 'x', attemptsLeft: 0 }) };
    act(() => type(codeBox(), '000001'));
    expect(container.textContent).toContain('Çok fazla yanlış kod girildi');
    expect(button('Doğrula').disabled).toBe(true);
  });

  it('baska kullanicinin numarasi / ayni numara anlasilir mesajla gosterilir', () => {
    expect(phoneChangeMessage(new ApiError(409, { error: 'phone_in_use', message: 'x' }))).toContain('başka bir kullanıcıya kayıtlı');
    expect(phoneChangeMessage(new ApiError(409, { error: 'phone_unchanged', message: 'x' }))).toContain('zaten giriş numaranız');
    expect(phoneChangeMessage(new ApiError(429, { error: 'rate_limited', message: 'x' }))).toContain('Çok fazla kod');
  });
});
