export const radii = {
  none: '0px',
  sm: 'var(--radius-sm, 3px)',
  md: 'var(--radius, 4px)',
  lg: 'var(--radius-lg, 0px)',
  xl: 'var(--radius-xl, 0px)',
  xxl: 'var(--radius-xl, 0px)',
  full: '9999px',
} as const;

export type RadiusToken = keyof typeof radii;
