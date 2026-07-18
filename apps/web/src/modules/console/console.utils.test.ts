import type { TradingState } from '@shared-types/trading.ts';
import { describe, expect, it } from 'vitest';
import {
  controlPlaneViewState,
  fmtCurrency,
  fmtCurrencyCompact,
  fmtPct,
  formatAsyncError,
  translateResearchStatus,
  translateRuntimeText,
} from './console.utils.ts';

function runtimeState(status: string, lastSyncAt = '', connected = false): TradingState {
  return {
    controlPlane: { lastStatus: status, lastSyncAt },
    integrationStatus: {
      marketData: { connected },
      broker: { connected },
    },
  } as TradingState;
}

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

describe('controlPlaneViewState', () => {
  it('distinguishes first-load failures from loading', () => {
    expect(controlPlaneViewState(runtimeState('IDLE'))).toBe('loading');
    expect(controlPlaneViewState(runtimeState('FAILED'))).toBe('error');
  });

  it('marks old successful snapshots as stale', () => {
    const now = Date.now();
    const state = runtimeState('SUCCESS', new Date(now - 61_000).toISOString(), true);

    expect(controlPlaneViewState(state, now)).toBe('stale');
  });

  it('requires complete provider connectivity for content', () => {
    const now = Date.now();
    const fresh = new Date(now).toISOString();

    expect(controlPlaneViewState(runtimeState('SUCCESS', fresh, true), now)).toBe('content');
    expect(controlPlaneViewState(runtimeState('DEGRADED', fresh), now)).toBe('unavailable');
  });
});

describe('translateRuntimeText', () => {
  it('localizes current English decision summaries for Chinese UI', () => {
    expect(translateRuntimeText('zh', 'Trim alert: MSFT')).toBe('减仓警报：MSFT');
    expect(translateRuntimeText('zh', 'No new strong buy signals in this cycle')).toBe(
      '本周期没有新的强买入信号'
    );
    expect(
      translateRuntimeText('zh', 'Only the paper account is executing. Live execution is paused.')
    ).toBe('当前仅执行模拟盘，实盘执行已暂停。');
  });
});

describe('localized status and error copy', () => {
  it('covers every research workflow status used by current contracts', () => {
    expect(
      ['draft', 'researching', 'candidate', 'paper', 'live', 'archived'].map((status) =>
        translateResearchStatus('zh', status)
      )
    ).toEqual(['草稿', '研究中', '候选', '模拟盘', '实盘', '已归档']);
    expect(translateResearchStatus('zh', 'needs_review')).toBe('待复核');
  });

  it('keeps backend details in English but uses localized safe copy in Chinese', () => {
    expect(formatAsyncError('zh', 'upstream ECONNREFUSED', '加载失败。', 'Load failed.')).toBe(
      '加载失败。'
    );
    expect(formatAsyncError('en', 'upstream unavailable', '加载失败。', 'Load failed.')).toBe(
      'upstream unavailable'
    );
  });
});
