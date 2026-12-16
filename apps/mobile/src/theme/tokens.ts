/*
 * Mobil tema: web'in tek tema kaynaginin (apps/web/src/styles/theme.css) birebir karsiligi.
 * Bilesenler ham renk/olcu yazmaz; yalnizca bu token'lari kullanir. Yon: "lacivert ve turuncu" (marka
 * renkleri: lacivert ust cubuk / bant, turuncu dolu dugme, mavi vurgu, Plus Jakarta Sans). Marka: lacivert
 * #122a4e, turkuaz #00aeb4, turuncu #fc7200 (metin tonlari AA icin koyulastirilmis; kontrastlar theme.css'te).
 */

export type Palette = {
  bg: string;
  surface: string;
  surfaceMuted: string;
  /** Secili oge / vurgu yuzeyi (acik mavi). */
  surfaceAccent: string;
  text: string;
  textSecondary: string;
  muted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentHover: string;
  primary: string;
  primaryHover: string;
  brandInk: string;
  brandOrange: string;
  onPrimary: string;
  onAccent: string;
  /** Lacivert bant (ust cubuk; web'de yan menu): beyaz metin, ikincil metin, aktif vurgu (turuncu). */
  band: string;
  onBand: string;
  bandMuted: string;
  bandAccent: string;
  success: string;
  warning: string;
  danger: string;
  scrim: string;
  /**
   * Grafik serileri (theme.css `--color-series-*`; kategorik, durum renklerinden ayri). Sakin gider
   * halka grafigi: 7 renk + notr "Diger" (validate_palette ile acik ve koyu temada dogrulandi).
   * Kategori -> seri eslemesi ortak pakette (`EXPENSE_CATEGORY_SERIES`).
   */
  series1: string;
  series2: string;
  series3: string;
  series4: string;
  series5: string;
  series6: string;
  series7: string;
  seriesOther: string;
};

export const palettes: Record<'light' | 'dark', Palette> = {
  light: {
    bg: '#f4f6fa',
    surface: '#ffffff',
    surfaceMuted: '#eceff5',
    surfaceAccent: '#e9effa',
    text: '#0f1b33',
    textSecondary: '#3a4660',
    muted: '#5b6780',
    border: '#e1e6ee',
    borderStrong: '#7d879b',
    accent: '#1f4f99',
    accentHover: '#163c78',
    primary: '#c24e00',
    primaryHover: '#a94400',
    brandInk: '#122a4e',
    brandOrange: '#d95f00',
    onPrimary: '#ffffff',
    onAccent: '#ffffff',
    band: '#122a4e',
    onBand: '#ffffff',
    bandMuted: '#b6c2d9',
    bandAccent: '#ff9a52',
    success: '#246746',
    warning: '#855000',
    danger: '#aa382c',
    scrim: 'rgba(15, 27, 51, 0.5)',
    series1: '#0e8f95',
    series2: '#e8702a',
    series3: '#3b7dd8',
    series4: '#e09c00',
    series5: '#ee7fac',
    series6: '#008a17',
    series7: '#6a4ce2',
    seriesOther: '#aab3c3',
  },
  dark: {
    bg: '#0b1324',
    surface: '#121c31',
    surfaceMuted: '#1a2640',
    surfaceAccent: '#1b2c4d',
    text: '#f1f5fb',
    textSecondary: '#d3dbe8',
    muted: '#a3afc4',
    border: '#24314b',
    borderStrong: '#56647f',
    accent: '#8fb4ff',
    accentHover: '#b4ccff',
    primary: '#ff8a3d',
    primaryHover: '#ffa366',
    brandInk: '#f1f5fb',
    brandOrange: '#ff8a3d',
    onPrimary: '#1a0d00',
    onAccent: '#0b1324',
    band: '#08101f',
    onBand: '#ffffff',
    bandMuted: '#9fb0cc',
    bandAccent: '#ff9a52',
    success: '#83d8a8',
    warning: '#ffc477',
    danger: '#ff9a89',
    scrim: 'rgba(0, 0, 0, 0.65)',
    series1: '#2fb8be',
    series2: '#e76624',
    series3: '#4b8ff0',
    series4: '#c48404',
    series5: '#e24d8b',
    series6: '#0aac23',
    series7: '#8a76e8',
    seriesOther: '#56647f',
  },
};

/** theme.css --radius-* (rem -> pt: 1rem = 16). */
export const radii = { sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, full: 999 } as const;

/** theme.css --text-* (boyut / satir yuksekligi carpani). */
export const typeScale = {
  small: { fontSize: 15, lineHeight: 21 },
  body: { fontSize: 17, lineHeight: 25 },
  heading: { fontSize: 21, lineHeight: 27 },
  title: { fontSize: 30, lineHeight: 37 },
  caption: { fontSize: 12, lineHeight: 16 },
  /** Ana sayfa "Borcunuz" tutari (web telefonda `text-4xl`, 2.25rem / 2.5rem): tek bakista okunan en buyuk rakam. */
  display: { fontSize: 36, lineHeight: 40 },
} as const;

/** Tailwind bosluk tabani (4 pt): space(4) = 16. */
export const space = (n: number) => n * 4;

/** Erisilebilir en kucuk dokunma alani (Apple HIG 44 pt; Android 48 dp onerisi). */
export const MIN_TOUCH = 48;

/**
 * Genis ekranda (iPad / tablet) icerik genisligi: telefon ekranlari tablette uzayip satirlar okunmaz
 * hale gelmesin diye ortalanmis en fazla 720 pt (web `max-w-3xl` karsiligi). Kapı masasi gibi iki
 * sutunlu saha ekranlari 960 pt'ye kadar.
 */
export const CONTENT_MAX_WIDTH = 720;
export const WIDE_CONTENT_MAX_WIDTH = 960;

/** "#rrggbb" + saydamlik -> "rgba(...)" (web'deki `bg-success/10` karsiligi). */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h as string, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
