import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('qp-onboarding-complete', 'true');
    window.localStorage.setItem('quantpilot-locale', 'en');
  });
});

test('serves API responses as JSON through the web proxy', async ({ request }) => {
  const response = await request.get('/api/v1/health');

  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/json\b/);
  await expect(response.json()).resolves.toMatchObject({ ok: true });
});

test('keeps primary navigation available at tablet width', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto('/dashboard');

  const navigation = page.getByRole('navigation', {
    name: /primary navigation|主导航/i,
  });
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole('link')).toHaveCount(4);
  await expect(navigation.getByRole('button', { name: /more|更多/i })).toBeVisible();
});

test('keeps More and Settings fully visible at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard');

  const more = page.getByRole('button', { name: /more|更多/i });
  await expect(more).toBeVisible();
  await expect(more).toBeInViewport({ ratio: 1 });
  await more.click();

  const settings = page.getByRole('menuitem', { name: /settings|设置/i });
  await expect(settings).toBeVisible();
  await expect(settings).toBeInViewport({ ratio: 1 });

  const bounds = await settings.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds?.x).toBeGreaterThanOrEqual(0);
  expect(bounds?.y).toBeGreaterThanOrEqual(0);
  expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(390);
  expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThanOrEqual(844);
});

test('allows symbol selection at compact trading width', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/trading');

  const symbol = page.getByRole('combobox', { name: /select symbol|选择标的/i });
  await expect(symbol).toBeVisible();
  await symbol.selectOption('MSFT');
  await expect(symbol).toHaveValue('MSFT');
});
