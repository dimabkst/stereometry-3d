/**
 * Diagonal sections of the cube and the parallelepipeds through the section builder: «Містить відрізок» for a base diagonal and
 * «Паралельна до нього» for the lateral edge AA₁, the diagonal picked by «Діагональ» or by name. A plane parallel to the
 * diagonal section but displaced is «Паралельна до» both. The cases and their assertions are those of the earlier longitudinal
 * section through a diagonal, which the builder replaced for these solids at stage 4.
 */
import { expect, type Page, test } from '@playwright/test';
import {
  builderCondition,
  builderExport,
  clearBuilderConditions,
  collectErrors,
  expectOnPlane,
  modelViewer,
  openAllSections,
  previewViewport,
  selectSolid,
  shapeSelect,
  shown,
  startBuilder,
  vertexOnScreen,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const dot = (a: readonly number[], b: readonly number[]) =>
  (a[0] as number) * (b[0] as number) + (a[1] as number) * (b[1] as number) + (a[2] as number) * (b[2] as number);
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const list = (page: Page) => page.locator('[id$="-builder-element-list"]');
const click = async (page: Page, point: { x: number; y: number }) => page.mouse.click(point.x, point.y);

async function start(page: Page, shape = 'Куб'): Promise<void> {
  await page.goto('/');
  if (shape === 'Куб') await shapeSelect(page).selectOption({ label: 'Куб' });
  else await selectSolid(page, shape);
  await openAllSections(page);
  if (shape === 'Паралелепіпед') {
    await page.getByLabel('Зміщення X', { exact: true }).fill('0,4');
    await page.getByLabel('Зміщення Y', { exact: true }).fill('0,2');
  }
  await startBuilder(page);
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

/** A diagonal drawn by «Діагональ» and two vertices clicked on the model. */
async function drawDiagonal(page: Page, first: string, second: string): Promise<void> {
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await click(page, await vertexOnScreen(page, first));
  await click(page, await vertexOnScreen(page, second));
}

const cameraTarget = (page: Page) =>
  modelViewer(page).evaluate((element) => {
    const { x, y, z } = (element as unknown as { getCameraTarget(): { x: number; y: number; z: number } }).getCameraTarget();
    return [x, y, z];
  });

test('cube: a diagonal clicked, two opposite vertices of either base, and the named list choose alike, the camera untouched', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  let file = await builderExport(page);
  const { v } = file;
  expectOnPlane(file.plane, { A: v.A as Vec3, C: v.C as Vec3, A1: v.A1 as Vec3, C1: v.C1 as Vec3 });
  const target = await cameraTarget(page);
  // BD by two vertices clicked, in place of AC.
  await page.getByRole('button', { name: 'Видалити умову «Містить діагональ основи AC»' }).click();
  await drawDiagonal(page, 'B', 'D');
  await expect(list(page)).toHaveValue('s:B-D');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  file = await builderExport(page);
  expectOnPlane(file.plane, { B: v.B as Vec3, D: v.D as Vec3, B1: v.B1 as Vec3, D1: v.D1 as Vec3 });
  // C₁ then A₁, the upper base's diagonal: the same plane as through AC.
  await page.getByRole('button', { name: 'Видалити умову «Містить діагональ основи BD»' }).click();
  await drawDiagonal(page, 'C1', 'A1');
  await expect(list(page)).toHaveValue('s:A1-C1');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  file = await builderExport(page);
  expectOnPlane(file.plane, { A: v.A as Vec3, C: v.C as Vec3 });
  // A, then B beside it: refused as an edge, A kept; then C completes it.
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await click(page, await vertexOnScreen(page, 'A'));
  await click(page, await vertexOnScreen(page, 'B'));
  await expect(page.getByText('AB — ребро куба, а не діагональ.').first()).toBeVisible();
  await expect(page.getByText(/перша —\s+A\./).first()).toBeVisible();
  await click(page, await vertexOnScreen(page, 'C'));
  await expect(list(page)).toHaveValue('s:A-C');
  expect(await cameraTarget(page)).toEqual(target);
  expect(errors).toEqual([]);
});

test('a plane parallel to the diagonal section stays where it is when the upper diagonal is named; containing AC brings it back', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Прямокутний паралелепіпед');
  await builderCondition(page, 's:A-C', 'Паралельна до нього');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await page.getByLabel('Положення', { exact: true }).fill('65');
  const moved = await builderExport(page);
  const { v } = moved;
  expect(Math.abs(dot(moved.plane.normal, v.A as Vec3) - moved.plane.offset)).toBeGreaterThan(1);
  expect(dot(moved.plane.normal, minus(v.C as Vec3, v.A as Vec3))).toBeCloseTo(0, 6);
  // Parallel to A₁C₁ instead: the same direction, the plane kept at 65 %.
  await page.getByRole('button', { name: 'Видалити умову «Паралельна до прямої AC»' }).click();
  await builderCondition(page, 's:A1-C1', 'Паралельна до нього');
  await expect(page.getByLabel('Положення', { exact: true })).toHaveValue('65');
  const same = await builderExport(page);
  expect(Math.abs(dot(same.plane.normal, moved.plane.normal))).toBeCloseTo(1, 9);
  expect(Math.abs(same.plane.offset)).toBeCloseTo(Math.abs(moved.plane.offset), 6);
  // Through the diagonal again: containing AC.
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  const through = await builderExport(page);
  expectOnPlane(through.plane, { A: v.A as Vec3, C: v.C as Vec3, A1: v.A1 as Vec3, C1: v.C1 as Vec3 });
  expect(errors).toEqual([]);
});

test('an oblique parallelepiped: a second plane parallel to the first, kept when the diagonal changes; the trace at 30° to AB', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Паралелепіпед');
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  const two = await builderExport(page);
  expect(two.names).toContain('parallelepiped-middle-part');
  const second = two.section.secondPositionPercent;
  expect(second).toBeDefined();
  expectOnPlane(two.plane, { A: two.v.A as Vec3, C1: two.v.C1 as Vec3 });
  await page.getByRole('button', { name: 'Видалити умову «Містить діагональ основи AC»' }).click();
  await drawDiagonal(page, 'B', 'D');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  const turned = await builderExport(page);
  expect(turned.section.secondPositionPercent).toBe(second);
  expect(turned.names).toContain('parallelepiped-middle-part');
  expectOnPlane(turned.plane, { B: turned.v.B as Vec3, D1: turned.v.D1 as Vec3 });
  // The trace at an angle to AB, by its own condition: the trace's direction at 30° to AB, along the lateral edges.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await builderCondition(page, 'f:ABCD', 'Слід у грані під кутом до ребра');
  await page.locator('[data-condition]').last().getByRole('textbox', { name: 'Кут сліду до ребра, °' }).fill('30');
  const angled = await builderExport(page);
  const ab = minus(angled.v.B as Vec3, angled.v.A as Vec3);
  const trace = [Math.cos(Math.PI / 6) * Math.sign(ab[0]), Math.sin(Math.PI / 6), 0];
  expect(dot(angled.plane.normal, trace)).toBeCloseTo(0, 9);
  expect(dot(angled.plane.normal, minus(angled.v.A1 as Vec3, angled.v.A as Vec3))).toBeCloseTo(0, 6);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('two opposite vertices tapped choose the diagonal', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
    const [b, d] = [await vertexOnScreen(page, 'B1'), await vertexOnScreen(page, 'D1')];
    await page.touchscreen.tap(b.x, b.y);
    await page.touchscreen.tap(d.x, d.y);
    await expect(list(page)).toHaveValue('s:B1-D1');
    expect(errors).toEqual([]);
  });
});
