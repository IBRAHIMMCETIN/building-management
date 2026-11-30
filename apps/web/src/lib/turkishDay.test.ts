import { describe, expect, it } from 'vitest';
import { dayWithSuffix } from './turkishDay';

describe('ayin gunu iyelik eki', () => {
  it('ses uyumu: 1-31', () => {
    const expected: Record<number, string> = {
      1: '1’i', 2: '2’si', 3: '3’ü', 4: '4’ü', 5: '5’i', 6: '6’sı', 7: '7’si', 8: '8’i', 9: '9’u', 10: '10’u',
      11: '11’i', 12: '12’si', 13: '13’ü', 16: '16’sı', 19: '19’u', 20: '20’si', 21: '21’i', 26: '26’sı', 28: '28’i', 30: '30’u',
    };
    for (const [day, text] of Object.entries(expected)) expect(dayWithSuffix(Number(day))).toBe(text);
  });
});
