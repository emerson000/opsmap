import { test, expect } from '@playwright/test';
import { command, errors, openMap, sameAsBar, userPage } from './helpers';

// /rings: the Situation panel's Ring scale control and the command bar set the same shared time scale, and the map
// renames its ring lines. A crowded band packs closer and draws its symbols smaller instead of reporting BAND FULL.
const SHOTS = process.env.OPSMAP_SHOTS;

test('Ring scale from the Situation panel and the command bar', async ({ browser, baseURL }) => {
  const page = await userPage(browser, 'alice', baseURL!, true);
  await openMap(page);
  await command(page, '/new hostile "Pack bags" due today as PACK');
  await command(page, '/new hostile "Buy gifts" due tmw as GIFTS');
  const rings = page.getByTestId('ring-scale');
  await expect(rings.locator('[data-scale="quarter"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('svg.map-svg')).toContainText('PL WEEK');

  const line = await sameAsBar(page, () => rings.locator('[data-scale="operation"]').click(), '/rings operation');
  expect(line).toContain('RINGS OPERATION (1D 2D 3D)');
  await expect(rings.locator('[data-scale="operation"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('svg.map-svg')).toContainText('PL TOMORROW');
  await expect(page.locator('svg.map-svg')).not.toContainText('PL QUARTER');
  await expect(page.locator('svg.map-svg')).toContainText('beyond PL DAY 3');
  await expect(page.getByTestId('ring-horizons')).toContainText('until');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/rings-operation.png` });

  // Custom boundaries: the field runs the command text as typed.
  await rings.getByTestId('ring-scale-custom').fill('12h 2d 1w');
  await rings.getByRole('button', { name: 'Set' }).click();
  await expect(page.getByTestId('command-preview')).toContainText('RINGS 12H 2D 1W');
  await expect(rings.locator('[aria-checked="true"]')).toHaveCount(0);
  await expect(page.locator('svg.map-svg')).toContainText('PL +12H');

  await command(page, '/rings quarter');
  await expect(rings.locator('[data-scale="quarter"]')).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await openMap(page);
  await expect(page.getByTestId('ring-scale').locator('[data-scale="quarter"]')).toHaveAttribute('aria-checked', 'true');
  expect(errors(page)).toEqual([]);
  await page.context().close();
});

test('A crowded near ring packs tighter with smaller symbols, without BAND FULL', async ({ browser, baseURL }) => {
  const page = await userPage(browser, 'alice', baseURL!, true);
  await openMap(page);
  // The demo map already holds Q4RPT in Work's near ring: ten units in all.
  for (let i = 0; i < 9; i++) {
    await command(page, `/new hostile "Item ${i}" in Work near as CR${i}`);
    await expect(page.getByTestId('command-preview')).not.toContainText('BAND FULL');
  }
  await expect(page.locator('g.unit[data-dense]')).toHaveCount(10);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dense-near.png` });
  await command(page, '/new hostile "Elsewhere" in Family near as AWAY');
  await expect(page.locator('g.unit[data-dense]')).toHaveCount(10);
  expect(errors(page)).toEqual([]);
  await page.context().close();
});
