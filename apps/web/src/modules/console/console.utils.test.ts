import { describe, expect, it } from 'vitest';
import { fmtCurrency, fmtCurrencyCompact, fmtPct } from './console.utils.ts';

describe('fmtCurrency', () => {
  it('uses ¥ for Chinese locale', () => {
    expect(fmtCurrency(1234.56, 'zh')).toBe('¥1,235');
  });

  it('uses $ for English locale', () => {
    expect(fmtCurrency(1234.56, 'en')).toBe('$1,235');
  });

  it('defaults to Chinese locale', () => {
    expect(fmtCurrency(1000)).toBe('¥1,000');
  });

  it('handles zero', () => {
    expect(fmtCurrency(0, 'en')).toBe('$0');
  });

  it('handles negative values', () => {
    expect(fmtCurrency(-500, 'en')).toBe('$-500');
  });
});

describe('fmtCurrencyCompact', () => {
  it('formats billions in English', () => {
    expect(fmtCurrencyCompact(1_500_000_000, 'en')).toBe('$1.5B');
  });

  it('formats millions in English', () => {
    expect(fmtCurrencyCompact(2_500_000, 'en')).toBe('$2.5M');
  });

  it('formats thousands in English', () => {
    expect(fmtCurrencyCompact(3_500, 'en')).toBe('$3.5K');
  });

  it('formats 亿 in Chinese', () => {
    expect(fmtCurrencyCompact(150_000_000, 'zh')).toBe('¥1.5亿');
  });

  it('formats 万 in Chinese', () => {
    expect(fmtCurrencyCompact(25_000, 'zh')).toBe('¥2.5万');
  });

  it('defaults to Chinese locale', () => {
    expect(fmtCurrencyCompact(100_000_000)).toBe('¥1.0亿');
  });
});

describe('fmtPct', () => {
  it('adds + sign for positive values', () => {
    expect(fmtPct(3.5)).toBe('+3.50%');
  });

  it('does not add sign for zero', () => {
    expect(fmtPct(0)).toBe('0.00%');
  });

  it('shows negative sign', () => {
    expect(fmtPct(-2.1)).toBe('-2.10%');
  });
});
