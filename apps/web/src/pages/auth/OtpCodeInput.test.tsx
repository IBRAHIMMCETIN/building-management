// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OtpCodeInput } from './OtpCodeInput';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function Harness({ onComplete }: { onComplete: (v: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <>
      <OtpCodeInput value={value} onChange={setValue} onComplete={onComplete} />
      <output>{value}</output>
    </>
  );
}

function render(onComplete = vi.fn()) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Harness onComplete={onComplete} />));
  return onComplete;
}
const boxes = () => [...container.querySelectorAll<HTMLInputElement>('input')];
const value = () => container.querySelector('output')?.textContent ?? '';
function type(el: HTMLInputElement, v: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
function paste(el: HTMLInputElement, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: { getData: () => string } };
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
  el.dispatchEvent(event);
}

describe('OTP kod kutulari', () => {
  it('6 kutu; ilk kutu otomatik doldurma (one-time-code) icin isaretli, kutular adlandirilmis', () => {
    render();
    expect(boxes()).toHaveLength(6);
    expect(boxes()[0]?.getAttribute('autocomplete')).toBe('one-time-code');
    expect(boxes()[5]?.getAttribute('aria-label')).toBe('Doğrulama kodu, 6. hane');
  });

  it('yapistirilan mesajdaki kod kutulara dagitilir ve tamamlaninca bildirilir', () => {
    const onComplete = render();
    act(() => paste(boxes()[2] as HTMLInputElement, 'Yönesist giriş kodunuz: 482 913'));
    expect(value()).toBe('482913');
    expect(boxes().map((b) => b.value)).toEqual(['4', '8', '2', '9', '1', '3']);
    expect(onComplete).toHaveBeenCalledWith('482913');
  });

  it('rakam yazmak siradaki kutuya ilerler; harf yok sayilir; otomatik doldurma dagitilir', () => {
    const onComplete = render();
    act(() => type(boxes()[0] as HTMLInputElement, '1'));
    act(() => type(boxes()[1] as HTMLInputElement, 'a'));
    expect(value()).toBe('1');
    act(() => type(boxes()[1] as HTMLInputElement, '2'));
    expect(value()).toBe('12');
    expect(document.activeElement).toBe(boxes()[2]);
    act(() => type(boxes()[0] as HTMLInputElement, '654321'));
    expect(value()).toBe('654321');
    expect(onComplete).toHaveBeenLastCalledWith('654321');
  });

  it('bos kutuda geri silme onceki haneyi siler', () => {
    render();
    act(() => type(boxes()[0] as HTMLInputElement, '12'));
    expect(value()).toBe('12');
    act(() => {
      boxes()[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    });
    expect(value()).toBe('1');
  });
});
