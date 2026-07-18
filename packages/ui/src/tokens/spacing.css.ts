/** 4px grid scale */
export const spacing = {
  /** 2px */
  xxs: '2px',
  /** 4px */
  xs: 'var(--space-1, 4px)',
  /** 8px */
  sm: 'var(--space-2, 8px)',
  /** 12px */
  md: 'var(--space-3, 12px)',
  /** 16px */
  lg: 'var(--space-4, 16px)',
  /** 20px */
  xl: 'var(--space-5, 20px)',
  /** 24px */
  xxl: 'var(--space-6, 24px)',
  /** 32px */
  xxxl: 'var(--space-7, 32px)',
  /** 40px */
  xxxxl: 'var(--space-8, 40px)',
  /** 48px */
  huge: '48px',
  /** 64px */
  massive: '64px',
} as const;

export type SpacingToken = keyof typeof spacing;
