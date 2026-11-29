/**
 * Planes perpendicular to a segment of the cube, the parallelepipeds and the prisms, through the section builder: «Перпендикулярна
 * до нього» for an edge, a face's or the solid's diagonal, picked on the model or by name, the position by its field. The cases and
 * their assertions are those of the earlier inclined plane «Перпендикулярно до», which the builder replaced for these solids.
 */
import { expect, type Page, test } from '@playwright/test';
import {
  builderCondition,
  builderExport,
  clearBuilderConditions,
  collectErrors,
  edgeOnScreen,
  figureField,
  modelViewer,
  openAllSections,
  openSection,
  previewViewport,
  shapeSelect,
  shown,
  startBuilder,
  vertexOnScreen,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: readonly number[], b: readonly number[]) =>
  (a[0] as number) * (b[0] as number) + (a[1] as number) * (b[1] as number) + (a[2] as number) * (b[2] as number);
const list = (page: Page) => page.locator('[id$="-builder-element-list"]');
const perpendicular = (page: Page) => page.getByRole('button', { name: 'Перпендикулярна до нього', exact: true }).click();

/** The plane's normal along the segment PQ of the exported solid, and its position. */
async function expectNormalAlong(page: Page, [p, q]: readonly [string, string], position?: number) {
  const file = await builderExport(page);
  const d = minus(file.v[q] as Vec3, file.v[p] as Vec3);
  expect(Math.abs(dot(file.plane.normal, d)) / Math.hypot(...d)).toBeCloseTo(1, 9);
  if (position !== undefined) {
    const { min, max } = file.plane.extent;
    const shown = (100 * (file.plane.offset - min)) / (max - min);
    expect(Math.min(shown, 100 - shown)).toBeCloseTo(Math.min(position, 100 - position), 6);
  }
  return file;
}

async function start(page: Page, label: string, polygon?: string, lean?: string): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label });
  await openAllSections(page);
  if (polygon !== undefined) {
    await page
      .getByLabel(polygon === 'Трапеція' ? 'Тип основи' : 'Багатокутник', { exact: true })
      .selectOption({ label: polygon });
  }
  if (lean !== undefined) await page.getByLabel('Зміщення X', { exact: true }).fill(lean);
  await startBuilder(page);
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

async function pickDiagonal(page: Page, first: string, second: string): Promise<void> {
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, first)) as [number, number]));
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, second)) as [number, number]));
}

const cameraTarget = (page: Page) =>
  modelViewer(page).evaluate((element) => {
    const { x, y, z } = (element as unknown as { getCameraTarget(): { x: number; y: number; z: number } }).getCameraTarget();
    return [x, y, z];
  });

const groupsOf = (page: Page) =>
  list(page)
    .locator('optgroup')
    .evaluateAll((groups) => groups.map((group) => group.getAttribute('label')));

test('cube: an edge clicked, then a body diagonal by its two ends either way round, the position kept', async ({ page }) => {
  const errors = collectErrors(page);
  await start(page, 'Куб');
  const target = await cameraTarget(page);
  // AB, clicked along its length: perpendicular to it, at the middle.
  const ab = await edgeOnScreen(page, 'A-B', 0.4);
  await page.mouse.click(ab.x, ab.y);
  await expect(list(page)).toHaveValue('s:A-B');
  await perpendicular(page);
  await page.getByLabel('Положення', { exact: true }).fill('50');
  await expectNormalAlong(page, ['A', 'B'], 50);
  // A, then C₁: the body diagonal; the position kept.
  await clearBuilderConditions(page);
  await pickDiagonal(page, 'A', 'C1');
  await expect(list(page)).toHaveValue('s:A-C1');
  await perpendicular(page);
  await page.getByLabel('Положення', { exact: true }).fill('30');
  await expectNormalAlong(page, ['A', 'C1'], 30);
  // C₁ then A: the same segment.
  await clearBuilderConditions(page);
  await pickDiagonal(page, 'C1', 'A');
  await expect(list(page)).toHaveValue('s:A-C1');
  await perpendicular(page);
  await expectNormalAlong(page, ['A', 'C1'], 30);
  for (const [index, value] of (await cameraTarget(page)).entries()) expect(value).toBeCloseTo(target[index] as number, 6);
  // The named list in its groups; a base's diagonal by name.
  expect(await groupsOf(page)).toEqual([
    'Вершини',
    'Ребра',
    'Діагоналі основ',
    'Діагоналі бічних граней',
    'Діагоналі куба',
    'Грані',
  ]);
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-C', 'Перпендикулярна до нього');
  await expectNormalAlong(page, ['A', 'C']);
  expect(errors).toEqual([]);
});

test('an oblique parallelepiped: perpendicular to AA₁ by name and to BB₁ by a click alike; the plane kept as conditions go', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Паралелепіпед', undefined, '0,8');
  await builderCondition(page, 's:A-A1', 'Перпендикулярна до нього');
  await page.getByLabel('Положення', { exact: true }).fill('50');
  const lateral = await expectNormalAlong(page, ['A', 'A1'], 50);
  // BB₁ clicked along its length: the same lateral direction, the same plane.
  await clearBuilderConditions(page);
  const bb1 = await edgeOnScreen(page, 'B-B1', 0.4);
  await page.mouse.click(bb1.x, bb1.y);
  await expect(list(page)).toHaveValue('s:B-B1');
  await perpendicular(page);
  const same = await expectNormalAlong(page, ['B', 'B1'], 50);
  expect(Math.abs(dot(same.plane.normal, lateral.plane.normal))).toBeCloseTo(1, 9);
  // Without the condition the plane stays where it was, now free; its angles are the user's.
  await clearBuilderConditions(page);
  const kept = await builderExport(page);
  expect(Math.abs(dot(kept.plane.normal, lateral.plane.normal))).toBeCloseTo(1, 9);
  await expect(page.getByLabel('Кут до площини основи', { exact: true })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('an oblique hexagonal prism: an edge, a lateral face’s diagonal across a turn of the model, a body diagonal; two planes and magnets', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Призма', 'Правильний шестикутник', '0,4');
  expect(await groupsOf(page)).toEqual([
    'Вершини',
    'Ребра',
    'Діагоналі основ',
    'Діагоналі бічних граней',
    'Діагоналі тіла',
    'Грані',
  ]);
  const ab = await edgeOnScreen(page, 'A-B', 0.5);
  await page.mouse.click(ab.x, ab.y);
  await perpendicular(page);
  await page.getByLabel('Положення', { exact: true }).fill('50');
  await expectNormalAlong(page, ['A', 'B'], 50);
  // A, then the model turned by a drag, which picks nothing, then B₁: the first vertex kept, a lateral face's diagonal.
  await clearBuilderConditions(page);
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'A')) as [number, number]));
  await expect(page.getByText(/перша —\s+A\./).first()).toBeVisible();
  const box = await previewViewport(page).boundingBox();
  if (box === null) throw new Error('No preview.');
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.85);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85 - 90, box.y + box.height * 0.85 - 20, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByText(/перша —\s+A\./).first()).toBeVisible();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'B1')) as [number, number]));
  await expect(list(page)).toHaveValue('s:A-B1');
  await expect(list(page).locator('option:checked')).toHaveText('Діагональ грані AB₁');
  await perpendicular(page);
  await expectNormalAlong(page, ['A', 'B1']);
  // D₁ then A: a body diagonal; by name the same.
  await clearBuilderConditions(page);
  await pickDiagonal(page, 'D1', 'A');
  await expect(list(page).locator('option:checked')).toHaveText('Діагональ призми AD₁');
  await perpendicular(page);
  const picked = await expectNormalAlong(page, ['A', 'D1']);
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-D1', 'Перпендикулярна до нього');
  expect(Math.abs(dot((await expectNormalAlong(page, ['A', 'D1'])).plane.normal, picked.plane.normal))).toBeCloseTo(1, 9);
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  const two = await expectNormalAlong(page, ['A', 'D1']);
  expect(two.section.secondPositionPercent).toEqual(expect.any(Number));
  expect(two.settings.connector.dimensions.pairs.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a square prism’s AC₁ is a body diagonal, a triangular one’s a lateral face’s; a trapezoidal one’s lateral edge by a click', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Призма', 'Квадрат');
  await pickDiagonal(page, 'A', 'C1');
  await expect(list(page).locator('option:checked')).toHaveText('Діагональ призми AC₁');
  await start(page, 'Призма');
  expect(await groupsOf(page)).toEqual(['Вершини', 'Ребра', 'Діагоналі бічних граней', 'Грані']);
  await pickDiagonal(page, 'A', 'C1');
  await expect(list(page).locator('option:checked')).toHaveText('Діагональ грані AC₁');
  await start(page, 'Призма', 'Трапеція', '0,3');
  const cc1 = await edgeOnScreen(page, 'C-C1', 0.5);
  await page.mouse.click(cc1.x, cc1.y);
  await expect(list(page)).toHaveValue('s:C-C1');
  await perpendicular(page);
  await page.getByLabel('Положення', { exact: true }).fill('50');
  await expectNormalAlong(page, ['A', 'A1']);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('two vertices tapped give the segment, a body diagonal among them', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page, 'Куб');
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).tap();
    const [b, d1] = [await vertexOnScreen(page, 'B'), await vertexOnScreen(page, 'D1')];
    await page.touchscreen.tap(b.x, b.y);
    await page.touchscreen.tap(d1.x, d1.y);
    await expect(list(page).locator('option:checked')).toHaveText('Діагональ куба BD₁');
    expect(errors).toEqual([]);
  });

  test('a pentagonal prism: a lateral edge tapped, and two vertices of a lateral face tapped', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page, 'Призма', 'Правильний п’ятикутник', '0,3');
    const cc1 = await edgeOnScreen(page, 'C-C1', 0.5);
    await page.touchscreen.tap(cc1.x, cc1.y);
    await expect(list(page)).toHaveValue('s:C-C1');
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).tap();
    const [a, e1] = [await vertexOnScreen(page, 'A'), await vertexOnScreen(page, 'E1')];
    await page.touchscreen.tap(a.x, a.y);
    await page.touchscreen.tap(e1.x, e1.y);
    await expect(list(page).locator('option:checked')).toHaveText('Діагональ грані AE₁');
    await page.getByRole('button', { name: 'Перпендикулярна до нього', exact: true }).tap();
    await page.getByLabel('Положення', { exact: true }).fill('50');
    await expectNormalAlong(page, ['A', 'E1']);
    expect(errors).toEqual([]);
  });
});
