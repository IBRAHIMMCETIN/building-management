import { type ClipboardEvent, type KeyboardEvent, useRef } from 'react';
import { extractOtp } from '@bm/shared/auth/phone';
import { cn } from '@/lib/cn';

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Tum haneler dolunca (yazarak, yapistirarak veya SMS/WhatsApp otomatik doldurmasiyla). */
  onComplete?: (value: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  /** Ekran okuyucu etiketi (kutular "1. hane" ... diye ayrica adlandirilir). */
  label?: string;
};

/**
 * Adim 5c - tek kullanimlik kod girisi: buyuk, dokunmaya uygun 6 kutu. Kod tek seferde yapistirilabilir
 * (herhangi bir kutuya), tarayicinin `one-time-code` otomatik doldurmasi ilk kutuya tum kodu yazar;
 * ikisi de dagitilir. Rakam yazinca sonraki kutuya, silince oncekine gecilir.
 */
export function OtpCodeInput({ value, onChange, onComplete, length = 6, disabled, invalid, autoFocus, label = 'Doğrulama kodu' }: Props) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  const focus = (i: number) => refs.current[Math.max(0, Math.min(length - 1, i))]?.focus();

  const commit = (next: string) => {
    const clean = extractOtp(next, length);
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
    return clean;
  };

  const setAt = (index: number, raw: string) => {
    const typed = raw.replace(/\D/g, '');
    if (typed.length > 1) {
      // Otomatik doldurma / coklu karakter: bu kutudan itibaren dagit.
      const clean = commit(value.slice(0, index) + typed);
      focus(clean.length);
      return;
    }
    const chars = digits.slice();
    chars[index] = typed;
    // Bosluk birakilmaz: kod soldan saga birlesik tutulur.
    const joined = chars.join('').slice(0, length);
    commit(joined);
    if (typed) focus(index + 1);
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const pasted = extractOtp(text, length);
    if (!pasted) return;
    e.preventDefault();
    const clean = commit(pasted);
    focus(clean.length);
  };

  const onKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault();
      commit(value.slice(0, index - 1));
      focus(index - 1);
    } else if (e.key === 'ArrowLeft') focus(index - 1);
    else if (e.key === 'ArrowRight') focus(index + 1);
  };

  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      <div className="flex justify-between gap-2" role="group" aria-label={label}>
        {digits.map((d, i) => (
          <input
            // Konum sabit: hane sirasi kimlik olarak kullanilir.
            // biome-ignore lint/suspicious/noArrayIndexKey: sabit uzunlukta hane kutulari
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            value={d}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            maxLength={i === 0 ? length : 1}
            aria-label={`${label}, ${i + 1}. hane`}
            aria-invalid={invalid || undefined}
            autoFocus={autoFocus && i === 0}
            onChange={(e) => setAt(i, e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => onKeyDown(i, e)}
            onFocus={(e) => e.target.select()}
            className={cn(
              'h-14 w-full min-w-0 rounded-lg border border-border-strong bg-surface text-center text-2xl font-semibold tabular-nums text-text shadow-xs',
              'focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30',
              'aria-invalid:border-danger disabled:opacity-60',
            )}
          />
        ))}
      </div>
    </fieldset>
  );
}
