import { createThemeContract } from '@vanilla-extract/css';

export const colors = createThemeContract({
  /* Canvas layers */
  canvas: null,
  surface: null,
  surfaceRaised: null,
  surfaceOverlay: null,
  surfaceBorder: null,

  /* Lines & borders */
  border: null,
  borderStrong: null,
  borderVivid: null,

  /* Text */
  text: null,
  textStrong: null,
  textMuted: null,
  textMutedStrong: null,

  /* Accent */
  accent: null,
  accentHover: null,
  accentSubtle: null,
  accentSecondary: null,
  accentTertiary: null,

  /* Semantic */
  success: null,
  successSubtle: null,
  warning: null,
  warningSubtle: null,
  danger: null,
  dangerSubtle: null,
  info: null,
  infoSubtle: null,

  /* Trading signals */
  buy: null,
  sell: null,
  hold: null,
});

export const darkColors = {
  canvas: 'var(--bg-canvas, #131722)',
  surface: 'var(--panel, #131722)',
  surfaceRaised: 'var(--panel-2, #131722)',
  surfaceOverlay: 'var(--panel-3, #131722)',
  surfaceBorder: 'var(--panel-frame, rgba(99, 102, 241, 0.08))',

  border: 'var(--line, #2a2e39)',
  borderStrong: 'var(--line-strong, #363a45)',
  borderVivid: 'var(--line-vivid, #5b6078)',

  text: 'var(--text, #e5e7eb)',
  textStrong: 'var(--text-strong, #f9fafb)',
  textMuted: 'var(--muted, #a1a8b4)',
  textMutedStrong: 'var(--muted-strong, #d1d5db)',

  accent: 'var(--accent, #818cf8)',
  accentHover: 'var(--accent-indigo-hover, #6366f1)',
  accentSubtle: 'var(--accent-subtle, rgba(129, 140, 248, 0.10))',
  accentSecondary: 'var(--accent-2, #38bdf8)',
  accentTertiary: 'var(--accent-3, #a78bfa)',

  success: 'var(--success, #34d399)',
  successSubtle: 'var(--success-subtle, rgba(52, 211, 153, 0.10))',
  warning: 'var(--warning, #fbbf24)',
  warningSubtle: 'var(--warning-subtle, rgba(251, 191, 36, 0.10))',
  danger: 'var(--danger, #f87171)',
  dangerSubtle: 'var(--danger-subtle, rgba(248, 113, 113, 0.10))',
  info: 'var(--info, #818cf8)',
  infoSubtle: 'var(--info-subtle, rgba(129, 140, 248, 0.08))',

  buy: 'var(--buy, #34d399)',
  sell: 'var(--sell, #f87171)',
  hold: 'var(--hold, #fbbf24)',
};

export const lightColors = {
  canvas: 'var(--bg-canvas, #ffffff)',
  surface: 'var(--panel, #ffffff)',
  surfaceRaised: 'var(--panel-2, #ffffff)',
  surfaceOverlay: 'var(--panel-3, #ffffff)',
  surfaceBorder: 'var(--panel-frame, rgba(79, 70, 229, 0.06))',

  border: 'var(--line, #e5e7eb)',
  borderStrong: 'var(--line-strong, #d1d5db)',
  borderVivid: 'var(--line-vivid, #9ca3af)',

  text: 'var(--text, #1f2937)',
  textStrong: 'var(--text-strong, #111827)',
  textMuted: 'var(--muted, #6b7280)',
  textMutedStrong: 'var(--muted-strong, #4b5563)',

  accent: 'var(--accent, #4f46e5)',
  accentHover: 'var(--accent-indigo-hover, #4338ca)',
  accentSubtle: 'var(--accent-subtle, rgba(79, 70, 229, 0.06))',
  accentSecondary: 'var(--accent-2, #0ea5e9)',
  accentTertiary: 'var(--accent-3, #8b5cf6)',

  success: 'var(--success, #10b981)',
  successSubtle: 'var(--success-subtle, rgba(16, 185, 129, 0.08))',
  warning: 'var(--warning, #f59e0b)',
  warningSubtle: 'var(--warning-subtle, rgba(245, 158, 11, 0.08))',
  danger: 'var(--danger, #ef4444)',
  dangerSubtle: 'var(--danger-subtle, rgba(239, 68, 68, 0.08))',
  info: 'var(--info, #6366f1)',
  infoSubtle: 'var(--info-subtle, rgba(99, 102, 241, 0.06))',

  buy: 'var(--buy, #10b981)',
  sell: 'var(--sell, #ef4444)',
  hold: 'var(--hold, #f59e0b)',
};
