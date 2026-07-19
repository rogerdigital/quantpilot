import type { AppLocale } from '@shared-types/trading.ts';
import { CircleIcon, ErrorIcon, InfoIcon, SpinnerIcon, WarningIcon } from './AppIcons.tsx';
import {
  asyncState,
  asyncStateAction,
  asyncStateCompact,
  asyncStateCopy,
  asyncStateHeading,
  asyncStateIcon,
  asyncStateLabel,
} from './AsyncState.css.ts';

export type AsyncStateKind = 'loading' | 'error' | 'empty' | 'stale' | 'unavailable';

type AsyncStateProps = {
  kind: AsyncStateKind;
  message: string;
  locale?: AppLocale;
  title?: string;
  retryLabel?: string;
  onRetry?: () => void;
  compact?: boolean;
};

const stateCopy = {
  zh: {
    loading: { label: '加载中', heading: '正在加载' },
    error: { label: '错误', heading: '加载失败' },
    empty: { label: '暂无数据', heading: '当前没有内容' },
    stale: { label: '数据已过期', heading: '数据可能已过期' },
    unavailable: { label: '不可用', heading: '当前功能不可用' },
    retry: '重试',
  },
  en: {
    loading: { label: 'Loading', heading: 'Loading data' },
    error: { label: 'Error', heading: 'Unable to load' },
    empty: { label: 'Empty', heading: 'No data yet' },
    stale: { label: 'Stale', heading: 'Data may be stale' },
    unavailable: { label: 'Unavailable', heading: 'Currently unavailable' },
    retry: 'Retry',
  },
} as const;

function StateIcon({ kind }: { kind: AsyncStateKind }) {
  if (kind === 'loading') return <SpinnerIcon />;
  if (kind === 'error') return <ErrorIcon />;
  if (kind === 'stale') return <WarningIcon />;
  if (kind === 'empty') return <InfoIcon />;
  return <CircleIcon />;
}

export function AsyncState({
  kind,
  message,
  locale = 'en',
  title,
  retryLabel,
  onRetry,
  compact = false,
}: AsyncStateProps) {
  const copy = stateCopy[locale];
  const state = copy[kind];

  return (
    <div
      className={`${asyncState}${compact ? ` ${asyncStateCompact}` : ''}`}
      data-async-kind={kind}
      role={kind === 'error' ? 'alert' : 'status'}
      aria-live={kind === 'error' ? 'assertive' : 'polite'}
    >
      <span className={asyncStateIcon} data-async-icon="true" aria-hidden="true">
        <StateIcon kind={kind} />
      </span>
      <div>
        <span className={asyncStateLabel} data-async-label="true">
          {state.label}
        </span>
        <h3 className={asyncStateHeading}>{title ?? state.heading}</h3>
        <p className={asyncStateCopy}>{message}</p>
        {onRetry ? (
          <button type="button" className={asyncStateAction} onClick={onRetry}>
            {retryLabel ?? copy.retry}
          </button>
        ) : null}
      </div>
    </div>
  );
}
