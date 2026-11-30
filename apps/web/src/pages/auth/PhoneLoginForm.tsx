import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, Copy, FlaskConical, MessageCircle, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { OTP_RESEND_SECONDS, PHONE_UNAVAILABLE_MESSAGE, formatCountdown, formatTrPhone, normalizeTrMobile, secondsUntil } from '@bm/shared/auth/phone';
import { Alert, Button, FormField, Input } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/lib/api/errors';
import { AuthFlowError } from '@/lib/auth/errors';
import type { PhoneChallenge, SignInStep } from '@/lib/auth/session';
import { OtpCodeInput } from './OtpCodeInput';

/** Geri sayim (saniye): `until` (ms) anina kadar her saniye yenilenir. */
export function useCountdown(until: number | null, now: () => number = Date.now): number {
  const [left, setLeft] = useState(() => (until ? secondsUntil(until, now()) : 0));
  useEffect(() => {
    if (!until) {
      setLeft(0);
      return;
    }
    setLeft(secondsUntil(until, now()));
    const t = setInterval(() => {
      const s = secondsUntil(until, now());
      setLeft(s);
      if (s <= 0) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [until, now]);
  return left;
}

/**
 * Sunucu OTP_MODE=test iken (Meta test hesabi: WhatsApp'a kodsuz `hello_world` gider) kodu gosteren
 * gelistirme kutusu. Sunucu prod'da `debugOtp` gondermez; kutu yalnizca alan geldiginde gorunur.
 */
export function DebugOtpHint({ code, onFill }: { code: string; onFill: (code: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div role="note" aria-label="Test modu giriş kodu" className="rounded-lg border border-dashed border-border-strong bg-surface-muted/40 px-3 py-2.5 text-small text-text-secondary">
      <p className="flex items-center gap-1.5 font-medium">
        <FlaskConical className="size-4" aria-hidden="true" />
        Test modu: WhatsApp'a kodsuz deneme mesajı gönderildi.
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <span>
          Giriş kodu: <strong className="font-mono text-base tracking-widest" data-testid="debug-otp">{code}</strong>
        </span>
        <Button type="button" variant="secondary" size="sm" onClick={() => onFill(code)}>
          Kodu doldur
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={copy}>
          <Copy className="size-4" aria-hidden="true" />
          {copied ? 'Kopyalandı' : 'Kopyala'}
        </Button>
      </div>
    </div>
  );
}

type Props = {
  /** Kod dogrulaninca giris adimi (LoginPage `handleStep`). */
  onStep: (step: SignInStep) => void;
  /** "E-posta ile giriş yap" (uygun olmayan numara mesajindan). */
  onUseEmail: () => void;
  now?: () => number;
};

/**
 * Adim 5c - telefon + WhatsApp koduyla giris (sakin, bina gorevlisi, guvenlik).
 *  1. Numara: `+90 5xx xxx xx xx` bicimine yazarken getirilir; "WhatsApp ile kod gönder".
 *  2. Kod: 6 kutu (tek seferde yapistirma / otomatik doldurma), 60 sn yeniden gonderme sayaci, kalan
 *     deneme hakki, "Numarayı değiştir". Uygun olmayan / kayitsiz numarada tek tip mesaj + e-posta girisi.
 */
export function PhoneLoginForm({ onStep, onUseEmail, now = Date.now }: Props) {
  const auth = useAuth();
  const [stage, setStage] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  const [challenge, setChallenge] = useState<PhoneChallenge | null>(null);
  const [code, setCode] = useState('');
  const [attemptsLeft, setAttemptsLeft] = useState(0);
  const [codeError, setCodeError] = useState<string>();
  const [locked, setLocked] = useState(false);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const resendIn = useCountdown(resendAt, now);

  const start = useMutation({
    mutationFn: (value: string) => auth.startPhoneSignIn(value),
    onSuccess: (result) => {
      if (result.type === 'unavailable') {
        setUnavailable(true);
        setStage('phone');
        return;
      }
      setChallenge(result.challenge);
      setAttemptsLeft(result.challenge.attemptsLeft);
      setCode('');
      setCodeError(undefined);
      setLocked(false);
      setResendAt(now() + OTP_RESEND_SECONDS * 1000);
      setStage('code');
    },
  });

  const confirm = useMutation({
    mutationFn: (value: string) => auth.confirmPhoneCode(value),
    onSuccess: (result) => {
      if (result.type === 'retry') {
        setAttemptsLeft(result.attemptsLeft);
        setCode('');
        setCodeError(`Kod hatalı. Kalan deneme hakkı: ${result.attemptsLeft}`);
        return;
      }
      onStep(result.step);
    },
    onError: (err) => {
      setCode('');
      if (err instanceof AuthFlowError && err.code === 'PhoneCodeLocked') {
        setLocked(true);
        setAttemptsLeft(0);
      }
      setCodeError(errorMessage(err));
    },
  });

  const sendCode = () => {
    const e164 = normalizeTrMobile(phone);
    if (!e164) {
      setPhoneError('Geçerli bir cep telefonu numarası girin (örnek 0532 123 45 67).');
      return;
    }
    setPhoneError(undefined);
    setUnavailable(false);
    start.mutate(e164);
  };

  const submitCode = (value: string) => {
    if (locked || confirm.isPending) return;
    if (value.length !== (challenge?.codeLength ?? 6)) {
      setCodeError(`${challenge?.codeLength ?? 6} haneli kodu girin.`);
      return;
    }
    setCodeError(undefined);
    confirm.mutate(value);
  };

  const changeNumber = () => {
    start.reset();
    confirm.reset();
    setStage('phone');
    setChallenge(null);
    setCode('');
    setCodeError(undefined);
    setLocked(false);
    setResendAt(null);
  };

  if (stage === 'phone') {
    return (
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          sendCode();
        }}
      >
        {unavailable && (
          <Alert tone="danger">
            <span className="block">{PHONE_UNAVAILABLE_MESSAGE}</span>
            <button type="button" className="mt-1 font-medium underline underline-offset-4" onClick={onUseEmail}>
              E-posta ile giriş yap
            </button>
          </Alert>
        )}
        {start.isError && <Alert tone="danger">{errorMessage(start.error)}</Alert>}
        <FormField label="Cep telefonu" error={phoneError} hint="Kayıtlı cep telefonunuza WhatsApp ile 6 haneli giriş kodu gönderilir.">
          <Input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="+90 5__ ___ __ __"
            value={phone}
            onChange={(e) => {
              setPhone(formatTrPhone(e.target.value));
              setUnavailable(false);
            }}
            className="h-14 text-xl tracking-wide"
            autoFocus
          />
        </FormField>
        <Button type="submit" loading={start.isPending} className="h-14 text-base">
          <MessageCircle className="size-5" aria-hidden="true" />
          WhatsApp ile kod gönder
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-small">
        <strong>{challenge?.phone}</strong> numarasına WhatsApp ile gelen {challenge?.codeLength ?? 6} haneli kodu girin.
      </p>
      {start.isError && <Alert tone="danger">{errorMessage(start.error)}</Alert>}
      {challenge?.debugOtp && !locked && (
        <DebugOtpHint
          code={challenge.debugOtp}
          onFill={(value) => {
            setCode(value);
            submitCode(value);
          }}
        />
      )}
      {codeError && <Alert tone="danger">{codeError}</Alert>}
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submitCode(code);
        }}
      >
        <OtpCodeInput
          value={code}
          length={challenge?.codeLength ?? 6}
          onChange={setCode}
          onComplete={submitCode}
          disabled={locked || confirm.isPending}
          invalid={!!codeError}
          autoFocus
        />
        {!locked && (
          <p className="text-small text-muted" aria-live="polite">
            Kalan deneme hakkı: <strong>{attemptsLeft}</strong>
          </p>
        )}
        <Button type="submit" loading={confirm.isPending} disabled={locked} className="h-14 text-base">
          Giriş yap
        </Button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={changeNumber}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          Numarayı değiştir
        </Button>
        <Button variant="secondary" size="sm" disabled={resendIn > 0 || start.isPending} loading={start.isPending} onClick={() => start.mutate(normalizeTrMobile(phone) ?? phone)}>
          <RotateCw className="size-4" aria-hidden="true" />
          {resendIn > 0 ? `Yeni kod (${formatCountdown(resendIn)})` : 'Yeni kod gönder'}
        </Button>
      </div>
    </div>
  );
}
