/**
 * Planes parallel to a face of the cube and the parallelepipeds through the section builder: «Паралельна грані», placed by
 * «Положення» or through a point of an edge at a ratio. The cases and their assertions are those of the earlier face-parallel
 * construction, which the builder replaced for these solids at stage 4.
 */
import { expect, type Page, test } from '@playwright/test';
import {
  builderCondition,
  builderEdgePoint,
  builderExport,
  clearBuilderConditions,
  collectErrors,
  expectOnPlane,
  openAllSections,
  openSection,
  previewViewport,
  selectSolid,
  shapeSelect,
  shown,
  smallerShare,
  startBuilder,
  vertexOnScreen,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;
const list = (page: Page) => page.locator('[id$="-builder-element-list"]');
const status = (page: Page) => shown(page, page.locator('[id$="-builder-status"]').first());
const partsButton = (page: Page) => page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ });
const through = (page: Page) => page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();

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

/** The middle of a face on the page, from its corners as the construction draws them. */
async function faceMiddle(page: Page, corners: readonly string[]): Promise<{ x: number; y: number }> {
  const points = await Promise.all(corners.map((corner) => vertexOnScreen(page, corner)));
  return {
    x: points.reduce((sum, { x }) => sum + x / points.length, 0),
    y: points.reduce((sum, { y }) => sum + y / points.length, 0),
  };
}

/** The sections' outlines as drawn. */
const outlines = (page: Page) =>
  page.evaluate(() => ({
    first: document.querySelector('.overlay .section:not(.second)')?.getAttribute('points') ?? null,
    second: document.querySelector('.overlay .section.second')?.getAttribute('points') ?? null,
  }));

function expectSameOutline(actual: string | null, expected: string | null): void {
  const points = (text: string | null) => (text ?? '').split(' ').map((pair) => pair.split(',').map(Number) as [number, number]);
  const [a, b] = [points(actual), points(expected)];
  expect(actual).not.toBeNull();
  expect(a).toHaveLength(b.length);
  for (const [x, y] of a) expect(Math.min(...b.map(([ox, oy]) => Math.hypot(x - ox, y - oy)))).toBeLessThan(1);
}

test('cube: the base at the midpoint and through a point at 1 : 2; the top face clicked keeps the plane; a second plane keeps its own', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  // A: parallel to ABCD at the middle.
  await builderCondition(page, 'f:ABCD', 'Паралельна грані');
  await page.getByLabel('Положення', { exact: true }).fill('50');
  let file = await builderExport(page);
  const { v } = file;
  expectOnPlane(file.plane, { 'midpoint of AA₁': along(v.A as Vec3, v.A1 as Vec3, 1, 1) });
  // B: through AM : MA₁ = 1 : 2, a third of the height.
  await builderEdgePoint(page, 'A-A1', 'A', ['1', '2']);
  await through(page);
  file = await builderExport(page);
  expectOnPlane(file.plane, {
    M: along(v.A as Vec3, v.A1 as Vec3, 1, 2),
    'CK : KC₁ = 1 : 2': along(v.C as Vec3, v.C1 as Vec3, 1, 2),
  });
  expect(smallerShare(file.volumes)).toBeCloseTo(1 / 3, 3);
  // C: the top face clicked on the model, the pointer over it first: parallel to it instead, the plane stays.
  await expect(page.locator('.overlay .section')).toHaveCount(1);
  const before = await outlines(page);
  await page.getByRole('button', { name: 'Видалити умову «Паралельна грані ABCD»' }).click();
  const top = await faceMiddle(page, ['A1', 'B1', 'C1', 'D1']);
  await page.mouse.move(top.x, top.y);
  await expect(page.locator('.overlay .face.hover')).toHaveAttribute('data-face', 'A1B1C1D1');
  await page.mouse.click(top.x, top.y);
  await expect(list(page)).toHaveValue('f:A1B1C1D1');
  await page.getByRole('button', { name: 'Паралельна грані', exact: true }).click();
  expectSameOutline((await outlines(page)).first, before.first);
  // D: a second plane at 60 %, its own position: three parts; the first plane's point is not the second's.
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await page.getByLabel('Другий переріз: положення', { exact: true }).fill('60');
  file = await builderExport(page);
  expect(file.names).toEqual(['cube-lower-part', 'cube-middle-part', 'cube-upper-part']);
  expectOnPlane(file.second, { 'CK : KC₁ = 3 : 2': along(v.C as Vec3, v.C1 as Vec3, 3, 2) });
  expectOnPlane(file.plane, { M: along(v.A as Vec3, v.A1 as Vec3, 1, 2) });
  expect(errors).toEqual([]);
});

test('a drag that starts on a face turns the model and chooses nothing; the list and the model choose alike', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Прямокутний паралелепіпед');
  await list(page).selectOption('f:ABCD');
  const top = await faceMiddle(page, ['A1', 'B1', 'C1', 'D1']);
  await page.mouse.move(top.x, top.y);
  await page.mouse.down();
  await page.mouse.move(top.x + 70, top.y + 10, { steps: 8 });
  await page.mouse.up();
  await expect(list(page)).toHaveValue('f:ABCD');
  // The side face ABB₁A₁ by name, at 2 : 3 from it towards CDD₁C₁: through the point of AD at AM : MD = 2 : 3.
  await builderCondition(page, 'f:ABB1A1', 'Паралельна грані');
  await builderEdgePoint(page, 'D-A', 'A', ['2', '3']);
  await through(page);
  const file = await builderExport(page);
  const { v } = file;
  expectOnPlane(file.plane, {
    M: along(v.A as Vec3, v.D as Vec3, 2, 3),
    'B₁K : KC₁ = 2 : 3': along(v.B1 as Vec3, v.C1 as Vec3, 2, 3),
  });
  expect(smallerShare(file.volumes)).toBeCloseTo(0.4, 3);
  // The same face picked from the model's top: the same as by name.
  await page.mouse.click(top.x, top.y);
  await expect(list(page)).toHaveValue('f:A1B1C1D1');
  expect(errors).toEqual([]);
});

test('a ratio not valid, a plane on a face and one too near it are each said at the builder, never over the model', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  await builderCondition(page, 'f:ABCD', 'Паралельна грані');
  await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі', exact: true }))).click();
  await page.locator('#cube-builder-point-edge').selectOption('A-A1');
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  await page.locator('#cube-builder-ratio-first').fill('абв');
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await expect(page.getByText('Введіть обидві частини відношення числами, наприклад 1 і 2.').first()).toBeVisible();
  // Said beside the builder and among the problems, never as a message over the model.
  await expect(page.locator('.viewport-status')).toHaveCount(0);
  // 0 : 1: the plane is ABCD itself.
  await page.locator('#cube-builder-ratio-first').fill('0');
  await page.locator('#cube-builder-ratio-second').fill('1');
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await through(page);
  await expect(await status(page)).toContainText('збігається з гранню ABCD');
  await expect(partsButton(page)).toBeDisabled();
  // 1 : 99: too near the face to print.
  await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
  await page.locator('#cube-builder-ratio-first').fill('1');
  await page.locator('#cube-builder-ratio-second').fill('99');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('#cube-builder-limit')).toContainText('Обмеження друку');
  // Said beside the builder and among the problems, never as a message over the model.
  await expect(page.locator('.viewport-status')).toHaveCount(0);
  // The arrows step as elsewhere; a valid ratio gives the section back.
  await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
  await page.locator('#cube-builder-ratio-second').fill('2');
  await page.getByRole('button', { name: 'MA₁: зменшити на 1', exact: true }).click();
  await expect(page.locator('#cube-builder-ratio-second')).toHaveValue('1');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('an oblique parallelepiped: parallel to the lateral face BCC₁B₁ at 1 : 3 towards DAA₁D₁, kept as the lean changes', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Паралелепіпед');
  await builderCondition(page, 'f:BCC1B1', 'Паралельна грані');
  await builderEdgePoint(page, 'A-B', 'B', ['1', '3']);
  await through(page);
  let file = await builderExport(page);
  let { v } = file;
  expectOnPlane(file.plane, {
    M: along(v.B as Vec3, v.A as Vec3, 1, 3),
    'CK : KD = 1 : 3': along(v.C as Vec3, v.D as Vec3, 1, 3),
  });
  expect(smallerShare(file.volumes)).toBeCloseTo(0.25, 3);
  // Leaning the other way keeps the face and the ratio.
  await openSection(page, 'Нахил');
  await page.getByLabel('Зміщення X', { exact: true }).fill('-0,4');
  file = await builderExport(page);
  ({ v } = file);
  expect(file.shape).toMatchObject({ offsetXRatio: -0.4 });
  expectOnPlane(file.plane, {
    M: along(v.B as Vec3, v.A as Vec3, 1, 3),
    'C₁K : KD₁ = 1 : 3': along(v.C1 as Vec3, v.D1 as Vec3, 1, 3),
  });
  expect(smallerShare(file.volumes)).toBeCloseTo(0.25, 3);
  await clearBuilderConditions(page);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a tap chooses a face, and the position’s arrows answer a finger', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    // Between the face's middle and a corner, clear of the edges and of the plane's handles.
    const [middle, corner] = [await faceMiddle(page, ['A1', 'B1', 'C1', 'D1']), await vertexOnScreen(page, 'B1')];
    await page.touchscreen.tap((middle.x * 2 + corner.x) / 3, (middle.y * 2 + corner.y) / 3);
    await expect(list(page)).toHaveValue('f:A1B1C1D1');
    await page.getByRole('button', { name: 'Паралельна грані', exact: true }).tap();
    await page.getByLabel('Положення', { exact: true }).fill('50');
    await page.getByRole('button', { name: 'Положення: збільшити', exact: true }).tap();
    await expect(page.getByLabel('Положення', { exact: true })).not.toHaveValue('50');
    expect(errors).toEqual([]);
  });
});
