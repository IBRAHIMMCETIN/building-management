import { MOCK_PHONE_UNAVAILABLE } from '@bm/shared/auth/mockScenarios';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderApp } from '@/test/renderApp';
import { initialLoginMethod } from './LoginScreen';
import { PhoneLoginPanel } from './PhoneLoginPanel';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) }));

/*
 * Sahte zamanlayicilar: mock adapter gecikmesi (setTimeout 0) ve 60 sn yeniden gonderme sayaci
 * (setInterval) testte beklenmeden ilerletilir; RNTL waitFor / findBy sahte saati kendisi ilerletir.
 * Her testten sonra agac kaldirilir ve kalan sayaclar temizlenir (sonraki teste sizmaz).
 * RNTL 14'te fireEvent asenkron: her olay `await` ile act icinde tamamlanir.
 */
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(async () => {
  await cleanup();
  jest.clearAllTimers();
  jest.useRealTimers();
});

/** Kontrol edilebilir saat (bilesenin `now` girdisi): geri sayim saniye saniye ilerletilir. */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
}

async function setup() {
  const onStep = jest.fn();
  const onUseEmail = jest.fn();
  const c = clock();
  const utils = await renderApp(<PhoneLoginPanel onStep={onStep} onUseEmail={onUseEmail} now={c.now} />, { email: null, withUnit: false });
  return { ...utils, onStep, onUseEmail, clock: c };
}

const phoneField = () => screen.getByLabelText('Cep telefonu');

/** Numarayi yazar, kod ister ve istegin (mock gecikmesi dahil) bitmesini bekler. */
async function sendCodeTo(number: string) {
  await fireEvent.changeText(phoneField(), number);
  await fireEvent.press(screen.getByRole('button', { name: 'WhatsApp ile kod gönder' }));
}

async function toCodeStep(number = '05321234567') {
  await sendCodeTo(number);
  return screen.findByLabelText('Doğrulama kodu');
}

async function enterCode(text: string) {
  await fireEvent.changeText(screen.getByLabelText('Doğrulama kodu'), text);
}

/** Sayaci `ms` kadar ilerletir: hem bilesenin saati hem setInterval tetiklenir. */
async function tick(c: ReturnType<typeof clock>, ms: number) {
  await act(async () => {
    c.advance(ms);
    jest.advanceTimersByTime(1000);
  });
}

describe('telefonla giris (mobil)', () => {
  it('numara yazarken +90 5xx bicimine gelir; gecersiz numarada kod istenmez', async () => {
    await setup();
    await fireEvent.changeText(phoneField(), '05321234567');
    expect(phoneField().props.value).toBe('+90 532 123 45 67');

    await fireEvent.changeText(phoneField(), '0212 123');
    await fireEvent.press(screen.getByRole('button', { name: 'WhatsApp ile kod gönder' }));
    expect(await screen.findByText('Geçerli bir cep telefonu numarası girin (örnek 0532 123 45 67).')).toBeTruthy();
    expect(screen.queryByLabelText('Doğrulama kodu')).toBeNull();
  });

  it('kod adimi: maskeli numara, kalan hak, 60 sn sayac; yapistirilan mesajdaki kodla giris', async () => {
    const { onStep, services } = await setup();
    await toCodeStep('0532 123 45 67');

    expect(screen.getByText('+90 5** *** 45 67')).toBeTruthy();
    expect(screen.getByText('Kalan deneme hakkı: 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yeni kod (1:00)' }).props.accessibilityState).toMatchObject({ disabled: true });

    // WhatsApp mesajindan yapistirma: rakamlar ayiklanir, 6 hanede kendiliginden dogrulanir.
    await enterCode('Yönesist giriş kodunuz: 123 456');
    await waitFor(() => expect(onStep).toHaveBeenCalledWith(expect.objectContaining({ type: 'done' })));
    expect(services.session.getSession()?.claims.phone).toBe('+905321234567');
  });

  it('yanlis kod kalan hakki dusurur; 3. yanlista kod kilitlenir', async () => {
    await setup();
    await toCodeStep();

    await enterCode('000000');
    expect(await screen.findByText('Kod hatalı. Kalan deneme hakkı: 2')).toBeTruthy();

    await enterCode('000001');
    expect(await screen.findByText('Kod hatalı. Kalan deneme hakkı: 1')).toBeTruthy();

    await enterCode('000002');
    expect(await screen.findByText('Güvenliğiniz için bu kod artık kullanılamaz. Yeni kod isteyin.')).toBeTruthy();
    expect(screen.queryByText(/Kalan deneme hakkı/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Giriş yap' }).props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('sayac bitince "Yeni kod gönder" acilir ve yeni kod sayaci yeniden baslatir', async () => {
    const { clock: c } = await setup();
    await toCodeStep();

    await tick(c, 15_000);
    expect(screen.getByRole('button', { name: 'Yeni kod (0:45)' })).toBeTruthy();

    await tick(c, 46_000);
    const resend = screen.getByRole('button', { name: 'Yeni kod gönder' });
    expect(resend.props.accessibilityState).toMatchObject({ disabled: false });

    await fireEvent.press(resend);
    expect(await screen.findByRole('button', { name: 'Yeni kod (1:00)' })).toBeTruthy();
    expect(screen.getByText('Kalan deneme hakkı: 3')).toBeTruthy();
  });

  it('numarayi degistir: ilk adima doner', async () => {
    await setup();
    await toCodeStep();
    await fireEvent.press(screen.getByRole('button', { name: 'Numarayı değiştir' }));
    expect(screen.getByRole('button', { name: 'WhatsApp ile kod gönder' })).toBeTruthy();
    expect(screen.queryByLabelText('Doğrulama kodu')).toBeNull();
  });

  it('uygun olmayan numara: tek tip mesaj ve e-posta ile giris yonlendirmesi', async () => {
    const { onUseEmail } = await setup();
    await sendCodeTo(MOCK_PHONE_UNAVAILABLE);
    expect(await screen.findByText(/Bu numarayla telefonla giriş yapılamıyor/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'E-posta ile giriş yap' }));
    expect(onUseEmail).toHaveBeenCalled();
  });
});

describe('giris yontemi secimi', () => {
  it('telefon destekleniyorsa varsayilan telefon; e-posta akisindan donuste e-posta', () => {
    expect(initialLoginMethod({ phoneSupported: true })).toBe('phone');
    expect(initialLoginMethod({ phoneSupported: true, email: 'a@b.c' })).toBe('email');
    expect(initialLoginMethod({ phoneSupported: false })).toBe('email');
  });
});
