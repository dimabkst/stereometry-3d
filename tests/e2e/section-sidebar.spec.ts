/**
 * The section's sidebar: its actions in a bar above the scrolling, an auxiliary construction's editor in place of the overview
 * with its own actions below it, compact rows for what is built, and the way back with the overview as it was and any unfinished
 * draft kept. Checked at the desktop's narrow sidebar, at a short window and in one column.
 */
import { expect, type Page, test } from '@playwright/test';
import { collectErrors, openAllSections, previewViewport, shapeSelect, startBuilder } from './helpers.ts';

async function open(page: Page, shape: string): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: shape });
  await openAllSections(page);
  await startBuilder(page);
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

const bar = (page: Page) => page.getByRole('group', { name: 'Переріз', exact: true });
const overview = (page: Page) => page.locator('[data-screen="section"]');
const editor = (page: Page) => page.locator('[data-editor]');

/** A point on an edge at first : second, added from its editor. */
async function ratioPoint(page: Page, edge: string, first: string, second: string): Promise<void> {
  await page.getByRole('button', { name: 'Точка на ребрі', exact: true }).click();
  await page.locator('#cube-builder-point-edge').selectOption(edge);
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  await page.locator('#cube-builder-ratio-first').fill(first);
  await page.locator('#cube-builder-ratio-second').fill(second);
  await page.getByRole('button', { name: 'Додати точку' }).click();
}

for (const [name, viewport] of [
  ['desktop', { width: 1366, height: 768 }],
  ['short window', { width: 1366, height: 600 }],
  ['one column', { width: 600, height: 900 }],
] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    test('a ratio point: edited full width, added, a compact row, edited again; the bar and the form’s actions in reach', async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await open(page, 'Куб');
      await expect(bar(page).getByRole('button', { name: 'Готово' })).toBeVisible();
      await page.getByRole('button', { name: 'Точка на ребрі', exact: true }).click();
      // The editor replaces the overview; the section's bar stays above it.
      await expect(editor(page)).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Точка на ребрі' })).toBeFocused();
      await expect(overview(page)).toBeHidden();
      await page.locator('#cube-builder-point-edge').selectOption('B-C');
      await page.getByRole('radio', { name: 'За відношенням' }).check();
      await page.locator('#cube-builder-ratio-second').fill('3');
      for (const control of [
        page.locator('#cube-builder-ratio-second'),
        page.getByRole('button', { name: 'Додати точку' }),
        page.getByRole('button', { name: 'Скасувати' }),
        bar(page).getByRole('button', { name: 'Прибрати переріз' }),
      ]) {
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.getByRole('button', { name: 'Додати точку' }).click();
      await expect(editor(page)).toHaveCount(0);
      await expect(page.locator('li[data-point]')).toHaveText([/^M на BC · BM : MC = 1 : 3/]);
      for (const [edge, first] of [
        ['A-B', '2'],
        ['C-C1', '1'],
        ['A-A1', '3'],
      ] as const)
        await ratioPoint(page, edge, first, '2');
      // Each element one row: its text beside its two buttons, nothing expanded.
      const rows = page.locator('li[data-point]');
      await expect(rows).toHaveCount(4);
      for (const row of await rows.all()) {
        const [box, edit] = [await row.boundingBox(), await row.getByRole('button', { name: 'Змінити' }).boundingBox()];
        expect((box?.height ?? 0) - (edit?.height ?? 0)).toBeLessThan(30);
      }
      await rows.first().getByRole('button', { name: 'Змінити' }).click();
      await expect(page.getByText('Змінюється: M').first()).toBeVisible();
      await expect(page.locator('#cube-builder-ratio-second')).toHaveValue('3');
      await page.locator('#cube-builder-ratio-second').fill('5');
      await page.getByRole('button', { name: 'Зберегти точку' }).click();
      await expect(rows.first()).toHaveText(/M на BC · BM : MC = 1 : 5/);
      expect(errors).toEqual([]);
    });
  });
}

test('back, cancel and «Готово» with an unfinished, invalid form: nothing built, the draft kept or dropped, the overview restored', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1366, height: 600 });
  await open(page, 'Куб');
  for (const [edge, first] of [
    ['A-B', '1'],
    ['B-C', '2'],
    ['C-D', '3'],
  ] as const)
    await ratioPoint(page, edge, first, '2');
  const plane = await page.locator('polygon[data-plane="first"]').getAttribute('data-corners');
  // «← До перерізу» keeps the draft and brings the overview back where it was scrolled.
  const edit = page.locator('li[data-point]').nth(2).getByRole('button', { name: 'Змінити' });
  await edit.scrollIntoViewIfNeeded();
  const top = await overview(page).evaluate((element) => element.scrollTop);
  expect(top).toBeGreaterThan(0);
  await edit.click();
  await page.locator('#cube-builder-ratio-second').fill('');
  await page.getByRole('button', { name: 'До перерізу' }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect.poll(() => overview(page).evaluate((element) => element.scrollTop)).toBe(top);
  await expect(edit).toBeFocused();
  await expect(page.locator('[data-draft]')).toContainText('Незавершено: Точка на ребрі, P');
  await expect(page.locator('li[data-point]').nth(2)).toHaveText(/P на CD · CP : PD = 3 : 2/);
  // Reopened, the draft is as it was left; «Готово» ends the picking at once and keeps it again, nothing saved.
  await page.getByRole('button', { name: 'Продовжити' }).click();
  await expect(page.locator('#cube-builder-ratio-second')).toHaveValue('');
  await bar(page).getByRole('button', { name: 'Готово' }).click();
  await expect(bar(page).getByRole('button', { name: 'Обирати на моделі' })).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator('[data-draft]')).toBeVisible();
  await expect(page.locator('li[data-point]').nth(2)).toHaveText(/P на CD · CP : PD = 3 : 2/);
  // Going back and forth never changed the plane, nor did the picking come on by itself.
  expect(await page.locator('polygon[data-plane="first"]').count()).toBe(0);
  await page.getByRole('button', { name: 'Продовжити' }).click();
  await expect(bar(page).getByRole('button', { name: 'Готово' })).toBeVisible();
  // «Скасувати» drops the draft; the point keeps its ratio.
  await page.getByRole('button', { name: 'Скасувати' }).click();
  await expect(page.locator('[data-draft]')).toHaveCount(0);
  await expect(page.locator('li[data-point]').nth(2)).toHaveText(/P на CD · CP : PD = 3 : 2/);
  await expect(page.locator('polygon[data-plane="first"]')).toHaveAttribute('data-corners', plane as string);
  // The section's bar stays in place while the overview scrolls.
  const before = await bar(page).boundingBox();
  await overview(page).evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  expect(await bar(page).boundingBox()).toEqual(before);
  expect(errors).toEqual([]);
});

test('a cylinder’s constructions open the same editor: a circle’s point and a segment, back and resumed', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, 'Циліндр');
  await page.getByRole('button', { name: 'Точка на колі основи', exact: true }).click();
  await expect(page.locator('#cylinder-builder-sphere-tool')).toBeVisible();
  await page.getByRole('button', { name: 'Поставити точку' }).click();
  await expect(page.locator('[data-helper]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Хорда чи відрізок', exact: true }).click();
  await expect(page.locator('#cylinder-builder-chord-tool')).toBeVisible();
  await page.locator('#cylinder-builder-chord-from').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'До перерізу' }).click();
  await expect(page.locator('[data-draft]')).toContainText('Незавершено: Хорда чи відрізок');
  // The catalog's own button goes on from the draft as well.
  await page.getByRole('button', { name: 'Хорда чи відрізок', exact: true }).click();
  await expect(page.locator('#cylinder-builder-chord-from')).not.toHaveValue('');
  await page.locator('#cylinder-builder-chord-to').selectOption({ index: 2 });
  await page.getByRole('button', { name: 'Побудувати відрізок' }).click();
  await expect(page.locator('[data-helper]')).toHaveCount(2);
  await expect(page.locator('[data-draft]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
