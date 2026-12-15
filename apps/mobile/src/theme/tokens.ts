/*
 * Mobil tema: web'in tek tema kaynaginin (apps/web/src/styles/theme.css) birebir karsiligi.
 * Bilesenler ham renk/olcu yazmaz; yalnizca bu token'lari kullanir. Yon: "sicak ve sade" (sicak gri
 * notrler, turkuaz birincil, yumusak koseler). Marka: lacivert #122a4e, turkuaz #00aeb4, turuncu #fc7200
 * (metin tonlari AA icin koyulastirilmis; kontrastlar theme.css'te).
 */

export type Palette = {
  bg: string;
  surface: string;
  surfaceMuted: string;
  /** Secili oge / vurgu yuzeyi (turkuazin cok acik tonu). */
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
    bg: '#faf8f5',
    surface: '#ffffff',
    surfaceMuted: '#f3f0ea',
    surfaceAccent: '#e6f3f2',
    text: '#282622',
    textSecondary: '#514d46',
    muted: '#68635c',
    border: '#e7e3dc',
    borderStrong: '#8f887e',
    accent: '#00757a',
    accentHover: '#005c60',
    primary: '#006d70',
    primaryHover: '#005a5c',
    brandInk: '#122a4e',
    brandOrange: '#d95f00',
    onPrimary: '#ffffff',
    onAccent: '#ffffff',
    success: '#246746',
    warning: '#855000',
    danger: '#aa382c',
    scrim: 'rgba(40, 38, 34, 0.5)',
    series1: '#0e8f95',
    series2: '#e8702a',
    series3: '#3b7dd8',
    series4: '#e09c00',
    series5: '#ee7fac',
    series6: '#008a17',
    series7: '#6a4ce2',
    seriesOther: '#b3aca2',
  },
  dark: {
    bg: '#1b1a17',
    surface: '#252420',
    surfaceMuted: '#302e29',
    surfaceAccent: '#17393a',
    text: '#f8f5ef',
    textSecondary: '#ddd7ce',
    muted: '#bdb6aa',
    border: '#3a3833',
    borderStrong: '#6f6a61',
    accent: '#59d8d4',
    accentHover: '#86e4e1',
    primary: '#59d8d4',
    primaryHover: '#86e4e1',
    brandInk: '#f8f5ef',
    brandOrange: '#fc7200',
    onPrimary: '#092c2c',
    onAccent: '#092c2c',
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
    seriesOther: '#6f6a61',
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
