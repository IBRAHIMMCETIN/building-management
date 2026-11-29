import { errorMessage } from '@bm/shared/api/errors';
import { AuthFlowError } from '@bm/shared/auth/errors';
import {
  OTP_RESEND_SECONDS,
  PHONE_UNAVAILABLE_MESSAGE,
  extractOtp,
  formatCountdown,
  formatTrPhone,
  normalizeTrMobile,
  secondsUntil,
} from '@bm/shared/auth/phone';
import type { PhoneChallenge, SignInStep } from '@bm/shared/auth/session';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ArrowLeft } from '@/components/icons';
import { Alert, AppText, Button, TextField } from '@/components/ui';
import { useAuth } from '@/context/AuthProvider';
import { space } from '@/theme/tokens';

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

type Props = {
  /** Kod dogrulaninca giris adimi (LoginScreen: akis durumu + yonlendirme). */
  onStep: (step: SignInStep) => void;
  /** Uygun olmayan numara mesajindan "E-posta ile giriş yap". */
  onUseEmail: () => void;
  now?: () => number;
};

/**
 * Adim 5c - telefon + WhatsApp koduyla giris (web: apps/web/src/pages/auth/PhoneLoginForm.tsx).
 *  1. Numara: yazarken `+90 5xx xxx xx xx` bicimine getirilir; "WhatsApp ile kod gönder".
 *  2. Kod: tek buyuk alan (SMS/WhatsApp otomatik doldurma, yapistirilan mesajdan rakamlar ayiklanir),
 *     6 hane girilince kendiliginden dogrulanir; 60 sn yeniden gonderme sayaci, kalan deneme hakki,
 *     "Numarayı değiştir". Kayitsiz / uygun olmayan numarada tek tip mesaj (numara bilgisi sizmaz).
 */
export function PhoneLoginPanel({ onStep, onUseEmail, now = Date.now }: Props) {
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
  const codeLength = challenge?.codeLength ?? 6;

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
    if (value.length !== codeLength) {
      setCodeError(`${codeLength} haneli kodu girin.`);
      return;
    }
    setCodeError(undefined);
    confirm.mutate(value);
  };

  const onCodeChange = (text: string) => {
    // Yapistirilan mesaj ("Kodunuz: 482 913") veya otomatik doldurma: yalnizca rakamlar.
    const digits = extractOtp(text, codeLength);
    setCode(digits);
    if (codeError && !locked) setCodeError(undefined);
    if (digits.length === codeLength) submitCode(digits);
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
      <View style={styles.stack}>
        {unavailable && (
          <View style={styles.stack}>
            <Alert tone="warning">{PHONE_UNAVAILABLE_MESSAGE}</Alert>
            <Button variant="secondary" label="E-posta ile giriş yap" onPress={onUseEmail} />
          </View>
        )}
        {start.isError && <Alert tone="danger">{errorMessage(start.error)}</Alert>}
        <TextField
          label="Cep telefonu"
          value={phone}
          onChangeText={(t) => {
            setPhone(formatTrPhone(t));
            if (phoneError) setPhoneError(undefined);
          }}
          error={phoneError}
          placeholder="+90 5__ ___ __ __"
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          returnKeyType="send"
          onSubmitEditing={sendCode}
          code
        />
        <AppText variant="small" tone="muted">
          Numaranıza WhatsApp ile 6 haneli bir giriş kodu göndereceğiz.
        </AppText>
        <Button label="WhatsApp ile kod gönder" size="large" block loading={start.isPending} onPress={sendCode} />
      </View>
    );
  }

  return (
    <View style={styles.stack}>
      <AppText>
        <AppText weight="semibold">{challenge?.phone ?? ''}</AppText>
        {` numarasına WhatsApp ile gelen ${codeLength} haneli kodu girin.`}
      </AppText>
      {start.isError && <Alert tone="danger">{errorMessage(start.error)}</Alert>}
      {codeError && <Alert tone="danger">{codeError}</Alert>}
      {locked && (
        <AppText variant="small" tone="muted">
          Güvenliğiniz için bu kod artık kullanılamaz. Yeni kod isteyin.
        </AppText>
      )}
      <TextField
        label="Doğrulama kodu"
        value={code}
        onChangeText={onCodeChange}
        placeholder={'•'.repeat(codeLength)}
        keyboardType="number-pad"
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        editable={!locked && !confirm.isPending}
        autoFocus
        code
      />
      {!locked && (
        <AppText variant="small" tone="muted">
          {`Kalan deneme hakkı: ${attemptsLeft}`}
        </AppText>
      )}
      <Button label="Giriş yap" size="large" block loading={confirm.isPending} disabled={locked} onPress={() => submitCode(code)} />
      <View style={styles.row}>
        <Button
          variant="secondary"
          label={resendIn > 0 ? `Yeni kod (${formatCountdown(resendIn)})` : 'Yeni kod gönder'}
          disabled={resendIn > 0 || start.isPending}
          loading={start.isPending}
          onPress={sendCode}
        />
        <Button variant="ghost" icon={ArrowLeft} label="Numarayı değiştir" onPress={changeNumber} disabled={confirm.isPending} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space(3) },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space(2) },
});
