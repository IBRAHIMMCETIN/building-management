import { Smartphone } from 'lucide-react';
import { useId, useState } from 'react';
import { OTP_RESEND_SECONDS, formatCountdown, formatTrPhone, normalizeTrMobile } from '@bm/shared/auth/phone';
import { Alert, Button, Card, CardTitle, FormField, Input, Skeleton } from '@/components/ui';
import { useMyPhone, usePhoneCardVisible, useStartPhoneChange, useVerifyPhoneChange } from '@/hooks/usePhone';
import { ApiError, errorMessage } from '@/lib/api/errors';
import type { PhoneChangeStart } from '@/lib/api/phone';
import { OtpCodeInput } from '@/pages/auth/OtpCodeInput';
import { DebugOtpHint, useCountdown } from '@/pages/auth/PhoneLoginForm';

/** API hata kodlarini kullanicinin anlayacagi mesaja cevirir. */
export function phoneChangeMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'phone_in_use':
        return 'Bu numara başka bir kullanıcıya kayıtlı. Numara sizinse apartman yönetiminize başvurun.';
      case 'phone_unchanged':
        return 'Bu numara zaten giriş numaranız.';
      case 'rate_limited':
        return 'Çok fazla kod istendi. Bir süre sonra tekrar deneyin.';
      case 'otp_invalid':
        return typeof err.body?.attemptsLeft === 'number' ? `Kod hatalı. Kalan deneme hakkı: ${err.body.attemptsLeft}` : 'Kod hatalı.';
      case 'otp_expired':
        return 'Kodun süresi doldu veya kod kullanıldı. Yeni kod isteyin.';
      case 'otp_locked':
        return 'Çok fazla yanlış kod girildi. Yeni kod isteyin.';
      case 'otp_send_failed':
      case 'phone_change_unavailable':
        return 'Kod şu anda gönderilemiyor. Biraz sonra tekrar deneyin.';
      case 'feature_disabled':
        return 'Telefonla giriş bu sitede açık değil.';
    }
  }
  return errorMessage(err);
}

/**
 * Adim 5c - Hesabim: "Telefon numaram". Kayitli giris numarasi (maskeli) gosterilir; yeni numara
 * girilince o numaraya WhatsApp ile kod gider (`/api/me/phone/start`), kod dogrulaninca giris numarasi
 * degisir (`/verify`). Yalnizca sitede `auth.phoneOtp` acikken ve telefonla giris rollerinde gorunur.
 */
export function PhoneNumberCard({ now = Date.now }: { now?: () => number }) {
  const visible = usePhoneCardVisible();
  const mine = useMyPhone();
  const start = useStartPhoneChange();
  const verify = useVerifyPhoneChange();
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string>();
  const [challenge, setChallenge] = useState<PhoneChangeStart | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [resendAt, setResendAt] = useState<number | null>(null);
  const resendIn = useCountdown(resendAt, now);
  const id = useId();

  if (!visible) return null;

  const reset = () => {
    setEditing(false);
    setPhone('');
    setPhoneError(undefined);
    setChallenge(null);
    setCode('');
    setCodeError(undefined);
    setResendAt(null);
    start.reset();
    verify.reset();
  };

  const sendCode = () => {
    const e164 = normalizeTrMobile(phone);
    if (!e164) {
      setPhoneError('Geçerli bir cep telefonu numarası girin (örnek 0532 123 45 67).');
      return;
    }
    setPhoneError(undefined);
    setDone(undefined);
    start.mutate(e164, {
      onSuccess: (c) => {
        setChallenge(c);
        setCode('');
        setCodeError(undefined);
        setResendAt(now() + OTP_RESEND_SECONDS * 1000);
      },
    });
  };

  const submitCode = (value: string) => {
    if (!challenge || verify.isPending) return;
    if (value.length !== challenge.codeLength) {
      setCodeError(`${challenge.codeLength} haneli kodu girin.`);
      return;
    }
    setCodeError(undefined);
    verify.mutate(value, {
      onSuccess: (r) => {
        reset();
        setDone(r.phone);
      },
      onError: (err) => {
        setCode('');
        setCodeError(phoneChangeMessage(err));
        if (err instanceof ApiError && (err.code === 'otp_locked' || err.code === 'otp_expired')) setChallenge((c) => (c ? { ...c, attemptsLeft: 0 } : c));
        else if (err instanceof ApiError && typeof err.body?.attemptsLeft === 'number') {
          const left = err.body.attemptsLeft;
          setChallenge((c) => (c ? { ...c, attemptsLeft: left } : c));
        }
      },
    });
  };

  const current = mine.data?.phone;
  const exhausted = challenge?.attemptsLeft === 0;

  return (
    <Card className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <CardTitle id={`${id}-title`} className="flex items-center gap-2">
        <Smartphone className="size-5 text-muted" aria-hidden="true" />
        Telefon numaram
      </CardTitle>
      {mine.isPending && <Skeleton className="h-10" />}
      {mine.isError && <Alert tone="danger">{phoneChangeMessage(mine.error)}</Alert>}
      {done && <Alert tone="success">Giriş numaranız güncellendi: {done}. Bundan sonra bu numarayla giriş yapabilirsiniz.</Alert>}

      {mine.data && !editing && (
        <>
          <p className="text-small">
            {current ? (
              <>
                Giriş numaranız: <strong>{current}</strong>
              </>
            ) : (
              'Kayıtlı bir giriş numaranız yok.'
            )}
          </p>
          <p className="text-small text-muted">Bu numaraya WhatsApp ile gelen kodla giriş yaparsınız. Numaranız değiştiyse yenisini doğrulayın.</p>
          <div>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              {current ? 'Numarayı değiştir' : 'Numara ekle'}
            </Button>
          </div>
        </>
      )}

      {editing && !challenge && (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            sendCode();
          }}
        >
          {start.isError && <Alert tone="danger">{phoneChangeMessage(start.error)}</Alert>}
          <FormField label="Yeni cep telefonu" error={phoneError} hint="Bu numaraya WhatsApp ile 6 haneli doğrulama kodu gönderilir.">
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+90 5__ ___ __ __"
              value={phone}
              onChange={(e) => setPhone(formatTrPhone(e.target.value))}
              className="h-12 text-lg"
            />
          </FormField>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={reset} disabled={start.isPending}>
              Vazgeç
            </Button>
            <Button type="submit" loading={start.isPending}>
              WhatsApp ile kod gönder
            </Button>
          </div>
        </form>
      )}

      {editing && challenge && (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submitCode(code);
          }}
        >
          <p className="text-small">
            <strong>{challenge.phone}</strong> numarasına gelen {challenge.codeLength} haneli kodu girin.
          </p>
          {start.isError && <Alert tone="danger">{phoneChangeMessage(start.error)}</Alert>}
          {challenge.debugOtp && !exhausted && (
            <DebugOtpHint
              code={challenge.debugOtp}
              onFill={(value) => {
                setCode(value);
                submitCode(value);
              }}
            />
          )}
          {codeError && <Alert tone="danger">{codeError}</Alert>}
          <OtpCodeInput value={code} length={challenge.codeLength} onChange={setCode} onComplete={submitCode} disabled={verify.isPending || exhausted} invalid={!!codeError} autoFocus />
          {!exhausted && <p className="text-small text-muted">Kalan deneme hakkı: {challenge.attemptsLeft}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="secondary" size="sm" disabled={resendIn > 0 || start.isPending} loading={start.isPending} onClick={sendCode}>
              {resendIn > 0 ? `Yeni kod (${formatCountdown(resendIn)})` : 'Yeni kod gönder'}
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={reset} disabled={verify.isPending}>
                Vazgeç
              </Button>
              <Button type="submit" loading={verify.isPending} disabled={exhausted}>
                Doğrula
              </Button>
            </div>
          </div>
        </form>
      )}
    </Card>
  );
}
