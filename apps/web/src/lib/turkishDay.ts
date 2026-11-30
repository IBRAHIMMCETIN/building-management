/**
 * Ayin gunune Turkce iyelik eki (ses uyumuyla): "ayın 1’i", "2’si", "3’ü", "6’sı", "9’u", "10’u",
 * "20’si", "28’i". Ek, sayinin okunusunun son kelimesine gore secilir (bir, iki, uc, dort, bes, alti,
 * yedi, sekiz, dokuz; on, yirmi, otuz). Kesme isareti: tipografik ’ (uygulamadaki diger metinlerle ayni).
 */
const UNITS: Record<number, string> = { 1: 'i', 2: 'si', 3: 'ü', 4: 'ü', 5: 'i', 6: 'sı', 7: 'si', 8: 'i', 9: 'u' };
const TENS: Record<number, string> = { 1: 'u', 2: 'si', 3: 'u' };

export function dayPossessiveSuffix(day: number): string {
  const n = Math.trunc(Math.abs(day));
  if (n === 0) return 'ı';
  const unit = n % 10;
  if (unit !== 0) return UNITS[unit] as string;
  return TENS[Math.trunc(n / 10) % 10] ?? 'u';
}

/** "10’u", "6’sı", "2’si". */
export function dayWithSuffix(day: number): string {
  return `${Math.trunc(day)}’${dayPossessiveSuffix(day)}`;
}
