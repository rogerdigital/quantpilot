import { keyframes, style } from '@vanilla-extract/css';

const spin = keyframes({
  to: { transform: 'rotate(360deg)' },
});

export const asyncState = style({
  display: 'grid',
  gridTemplateColumns: '28px minmax(0, 1fr)',
  gap: '12px',
  alignItems: 'start',
  padding: '16px',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius)',
  background: 'var(--panel)',
  color: 'var(--text)',
  selectors: {
    '&[data-async-kind="error"]': {
      borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))',
    },
    '&[data-async-kind="stale"]': {
      borderColor: 'color-mix(in srgb, var(--warning) 35%, var(--line))',
    },
  },
});

export const asyncStateCompact = style({
  margin: 0,
  padding: '12px',
  border: 0,
  background: 'transparent',
});

export const asyncStateIcon = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '28px',
  height: '28px',
  color: 'var(--muted-strong)',
  fontSize: '18px',
  selectors: {
    '[data-async-kind="loading"] &': {
      animation: `${spin} 900ms linear infinite`,
    },
    '[data-async-kind="error"] &': {
      color: 'var(--danger)',
    },
    '[data-async-kind="stale"] &': {
      color: 'var(--warning)',
    },
  },
});

export const asyncStateLabel = style({
  display: 'block',
  color: 'var(--muted)',
  font: '600 11px/1 var(--font-data)',
  letterSpacing: '0.1em',
  textTransform: 'uppercase',
});

export const asyncStateHeading = style({
  margin: '5px 0 0',
  color: 'var(--text-strong)',
  font: '700 14px/1.3 var(--font-ui)',
});

export const asyncStateCopy = style({
  margin: '6px 0 0',
  color: 'var(--muted)',
  font: '400 12px/1.55 var(--font-ui)',
});

export const asyncStateAction = style({
  minHeight: '36px',
  marginTop: '10px',
  padding: '0 12px',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius)',
  background: 'var(--panel)',
  color: 'var(--accent)',
  font: '600 12px/1 var(--font-ui)',
  cursor: 'pointer',
  ':hover': {
    borderColor: 'var(--accent)',
    background: 'var(--accent-subtle)',
  },
});
