import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, LogIn, Mail, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { sessionManager } from '@/lib/auth/sessionManager';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router';
import { Alert, Button, Card, CardTitle, FormField, Input, PasswordInput } from '@/components/ui';
import { env } from '@/config/env';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/lib/api/errors';
import type { AuthSession, SignInStep } from '@/lib/auth/session';
import { ROLE_LABELS, homePathForRole } from '@/types/roles';
import { cn } from '@/lib/cn';
import { NewPasswordForm } from './NewPasswordForm';
import { type LoginMethod, initialLoginMethod, readStoredLoginMethod, storeLoginMethod } from './loginMethod';
import { PhoneLoginForm } from './PhoneLoginForm';
import { type LoginInput, loginSchema } from './schemas';
import { TotpForm } from './TotpForm';

type Stage = 'credentials' | 'newPassword' | 'totp';

type LoginLocationState = { from?: string; email?: string; notice?: string } | null;

const MOCK_ACCOUNTS = [
  { email: 'apartment_manager@dev.local', label: ROLE_LABELS.apartment_manager },
  { email: 'resident@dev.local', label: ROLE_LABELS.resident },
  { email: 'observer@dev.local', label: ROLE_LABELS.observer },
  { email: 'platform_admin@dev.local', label: ROLE_LABELS.platform_admin },
  { email: 'multi@dev.local', label: 'Çoklu apartman' },
];

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as LoginLocationState;
  const [stage, setStage] = useState<Stage>('credentials');
  // Oturum sunucu tarafindan (401) dusurulduyse sebebi bir kez goster; sessiz yonlendirme yok.
  const [expired] = useState(() => sessionManager.consumeExpiredNotice());
  const [email, setEmail] = useState(state?.email ?? '');
  const [method, setMethodState] = useState<LoginMethod>(() =>
    initialLoginMethod({ phoneSupported: auth.phoneSignInSupported, email: state?.email, stored: readStoredLoginMethod() }),
  );
  const setMethod = (next: LoginMethod) => {
    setMethodState(next);
    storeLoginMethod(next);
  };

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: state?.email ?? '', password: '' },
  });

  const finish = (session: AuthSession) => {
    const role = session.claims.role;
    // Rol claim'i yoksa (birden fazla apartman, secim yapilmamis) once baglam secilir.
    const target = !role ? '/select-context' : (state?.from ?? homePathForRole(role));
    navigate(target, { replace: true });
  };

  const handleStep = (step: SignInStep) => {
    switch (step.type) {
      case 'done':
        return finish(step.session);
      case 'newPasswordRequired':
        return setStage('newPassword');
      case 'totpRequired':
        return setStage('totp');
      case 'resetPasswordRequired':
        return navigate('/forgot-password', {
          state: { email, notice: 'Şifreniz yönetici tarafından sıfırlandı. Yeni şifre belirlemek için kod isteyin.' },
        });
    }
  };

  const login = useMutation({ mutationFn: auth.signIn, onSuccess: handleStep });
  const newPassword = useMutation({ mutationFn: auth.confirmNewPassword, onSuccess: handleStep });
  const totp = useMutation({ mutationFn: auth.confirmTotp, onSuccess: handleStep });

  const active = stage === 'credentials' ? login : stage === 'newPassword' ? newPassword : totp;

  const restart = () => {
    newPassword.reset();
    totp.reset();
    form.resetField('password');
    setStage('credentials');
  };

  const submitCredentials = (values: LoginInput) => {
    setEmail(values.email);
    login.mutate(values);
  };

  return (
    <Card className="flex flex-col gap-6 rounded-2xl p-6 shadow-lg md:p-8">
      {stage === 'credentials' && (
        <>
          <div className="flex flex-col gap-1">
            <CardTitle>Giriş yap</CardTitle>
            <p className="text-small text-muted">
              {method === 'phone' ? 'Sakinler ve görevliler cep telefonu ve WhatsApp koduyla girer.' : 'Yöneticiler ve e-postası olan herkes için.'}
            </p>
          </div>

          {auth.phoneSignInSupported && (
            <div role="tablist" aria-label="Giriş yöntemi" className="grid grid-cols-2 gap-1 rounded-full bg-surface-muted p-1">
              {(
                [
                  { key: 'phone', label: 'Telefon ile', icon: Smartphone },
                  { key: 'email', label: 'E-posta ile', icon: Mail },
                ] as const
              ).map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={method === key}
                  onClick={() => setMethod(key)}
                  className={cn(
                    'flex h-11 items-center justify-center gap-2 rounded-full text-small font-semibold transition-colors',
                    method === key ? 'bg-surface-accent text-accent shadow-xs' : 'text-muted hover:text-text',
                  )}
                >
                  <Icon className="size-5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          )}

          {expired && !login.isError && (
            <Alert tone="danger">
              Oturumunuz sunucu tarafından reddedildi (401). Lütfen tekrar giriş yapın.
              {env.authMode === 'mock' && (
                <span className="mt-1 block">
                  Yerel geliştirme: API <code>AUTH_MODE=mock</code> ile çalışmıyor olabilir.
                </span>
              )}
            </Alert>
          )}
          {state?.notice && !login.isError && <Alert tone="success">{state.notice}</Alert>}

          {method === 'phone' && auth.phoneSignInSupported && <PhoneLoginForm onStep={handleStep} onUseEmail={() => setMethod('email')} />}

          {(method === 'email' || !auth.phoneSignInSupported) && login.isError && <Alert tone="danger">{errorMessage(login.error)}</Alert>}

          {(method === 'email' || !auth.phoneSignInSupported) && (
          <form className="flex flex-col gap-4" noValidate onSubmit={form.handleSubmit(submitCredentials)}>
            <FormField label="E-posta" error={form.formState.errors.email?.message}>
              <Input type="email" autoComplete="username" inputMode="email" {...form.register('email')} />
            </FormField>
            <FormField label="Şifre" error={form.formState.errors.password?.message}>
              <PasswordInput autoComplete="current-password" {...form.register('password')} />
            </FormField>
            <div className="-mt-1 flex justify-end">
              <Link
                to="/forgot-password"
                // Form kontrolsuz (uncontrolled): e-posta tiklama aninda okunmali, render aninda degil.
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/forgot-password', { state: { email: form.getValues('email') } });
                }}
                className="text-small text-accent underline-offset-4 hover:underline"
              >
                Şifremi unuttum
              </Link>
            </div>
            <Button type="submit" loading={login.isPending}>
              <LogIn className="size-4" aria-hidden="true" />
              Giriş yap
            </Button>
          </form>
          )}

          {env.authMode === 'mock' && (
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <p className="text-small text-muted">
                Yerel geliştirme (mock). İlk giriş için şifre <code>Gecici12345</code>, MFA için e-postaya{' '}
                <code>+mfa</code> ekleyin (kod <code>123456</code>). Telefonla girişte kod <code>123456</code>;{' '}
                <code>0555 000 00 00</code> uygun olmayan numara, <code>0555 111 00 01</code> bina görevlisi.
              </p>
              <div className="flex flex-wrap gap-2">
                {MOCK_ACCOUNTS.map((a) => (
                  <Button
                    key={a.email}
                    size="sm"
                    variant="secondary"
                    disabled={login.isPending}
                    onClick={() => {
                      setMethod('email');
                      submitCredentials({ email: a.email, password: 'Mock123456' });
                    }}
                  >
                    {a.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {stage !== 'credentials' && (
        <>
          <div className="flex flex-col gap-1">
            <CardTitle>{stage === 'newPassword' ? 'Yeni şifre belirleyin' : 'İki adımlı doğrulama'}</CardTitle>
            <p className="text-small text-muted">
              {stage === 'newPassword'
                ? 'Geçici şifrenizle ilk kez giriş yaptınız. Devam etmek için kendi şifrenizi belirleyin.'
                : 'Doğrulayıcı uygulamanızdaki 6 haneli kodu girin.'}
            </p>
            <p className="text-small text-muted">{email}</p>
          </div>

          {active.isError && <Alert tone="danger">{errorMessage(active.error)}</Alert>}

          {stage === 'newPassword' ? (
            <NewPasswordForm
              submitLabel="Şifreyi kaydet ve devam et"
              pending={newPassword.isPending}
              onSubmit={(pw) => newPassword.mutate(pw)}
            />
          ) : (
            <TotpForm pending={totp.isPending} onSubmit={(code) => totp.mutate(code)} />
          )}

          <Button variant="ghost" size="sm" onClick={restart} className="self-start">
            <ArrowLeft className="size-4" aria-hidden="true" />
            Farklı hesapla giriş yap
          </Button>
        </>
      )}
    </Card>
  );
}
