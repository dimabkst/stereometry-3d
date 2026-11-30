/**
 * Prisms' sections through the section builder: through an edge and a point, parallel to a face that has no parallel face, along
 * a median or a diagonal of the base with the lateral edges, perpendicular to them. The cases and their assertions are those of the
 * earlier prism constructions, which the builder replaced at stage 4.
 */
import { expect, type Page, test } from '@playwright/test';
import {
  builderCondition,
  builderEdgePoint,
  builderExport,
  clearBuilderConditions,
  collectErrors,
  edgeOnScreen,
  expectOnPlane,
  figureField,
  openAllSections,
  openSection,
  openSectionScreen,
  previewViewport,
  sectionBar,
  shapeSelect,
  shown,
  smallerShare,
  startBuilder,
  vertexOnScreen,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;
const mid = (p: Vec3, q: Vec3) => along(p, q, 1, 1);
const dot = (a: readonly number[], b: readonly number[]) =>
  (a[0] as number) * (b[0] as number) + (a[1] as number) * (b[1] as number) + (a[2] as number) * (b[2] as number);
const list = (page: Page) => page.locator('#prism-builder-element-list');
const status = (page: Page) => shown(page, page.locator('#prism-builder-status'));
const partsButton = (page: Page) => page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ });
const through = (page: Page) => page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
const click = async (page: Page, point: { x: number; y: number }) => page.mouse.click(point.x, point.y);

/** A prism, the regular triangular one unless a polygon is named, leaning where asked, with its section added. */
async function prism(page: Page, lean?: string, polygon?: string): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  if (polygon !== undefined) await page.getByLabel('Багатокутник', { exact: true }).selectOption({ label: polygon });
  if (lean !== undefined) await page.getByLabel('Зміщення X', { exact: true }).fill(lean);
  await startBuilder(page);
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

async function middleOf(page: Page, corners: readonly string[]): Promise<{ x: number; y: number }> {
  const points = await Promise.all(corners.map((corner) => vertexOnScreen(page, corner)));
  return {
    x: points.reduce((sum, { x }) => sum + x / points.length, 0),
    y: points.reduce((sum, { y }) => sum + y / points.length, 0),
  };
}

async function pickDiagonal(page: Page, first: string, second: string): Promise<void> {
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await click(page, await vertexOnScreen(page, first));
  await click(page, await vertexOnScreen(page, second));
}

test('AB and M on CC₁, picked on the model: the triangle ABM at 1 : 2, the base at C, ABC₁ at C₁', async ({ page }) => {
  const errors = collectErrors(page);
  await prism(page);
  const ab = await edgeOnScreen(page, 'A-B', 0.4);
  await click(page, ab);
  await expect(list(page)).toHaveValue('s:A-B');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  // M's edge picked on the model with the point tool open.
  await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі', exact: true }))).click();
  await click(page, await edgeOnScreen(page, 'C-C1', 0.6));
  await expect(page.locator('#prism-builder-point-edge')).toHaveValue('C-C1');
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  await page.locator('#prism-builder-ratio-first').fill('1');
  await page.locator('#prism-builder-ratio-second').fill('1');
  await page.getByRole('button', { name: 'MC₁: збільшити на 1', exact: true }).click();
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await through(page);
  await expect(page.locator('[data-condition]').last()).toContainText('CM : MC₁ = 1 : 2');
  const third = await builderExport(page);
  const { v } = third;
  expectOnPlane(third.plane, { A: v.A as Vec3, B: v.B as Vec3, M: along(v.C as Vec3, v.C1 as Vec3, 1, 2) });
  // The pyramid ABCM cut off: a third of CC₁, a ninth of the prism.
  expect(smallerShare(third.volumes)).toBeCloseTo(1 / 9, 3);
  const edit = async (first: string, second: string) => {
    await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
    await page.locator('#prism-builder-ratio-first').fill(first);
    await page.locator('#prism-builder-ratio-second').fill(second);
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
  };
  // M at C: the base, said; nothing to download; the model not marked as broken.
  await edit('0', '2');
  await expect(await status(page)).toContainText('збігається з гранню ABC');
  // Said beside the builder and among the problems, never as a message over the model.
  await expect(page.locator('.viewport-status')).toHaveCount(0);
  await expect(partsButton(page)).toBeDisabled();
  // M at C₁: a genuine section, the plane ABC₁.
  await edit('1', '0');
  const top = await builderExport(page);
  expectOnPlane(top.plane, { A: v.A as Vec3, B: v.B as Vec3, C1: v.C1 as Vec3 });
  expect(smallerShare(top.volumes)).toBeCloseTo(1 / 3, 3);
  expect(errors).toEqual([]);
});

test('parallel to a lateral face up to the edge CC₁, then to the bases from the top face clicked; two planes and a connector', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await prism(page);
  // ABB₁A₁ has no parallel face: its far side is the edge CC₁; halfway, the plane holds the midpoints of AC and BC.
  await builderCondition(page, 'f:ABB1A1', 'Паралельна грані');
  await page.getByLabel('Положення', { exact: true }).fill('50');
  const lateral = await builderExport(page);
  const { v } = lateral;
  expectOnPlane(lateral.plane, {
    'midpoint of AC': mid(v.A as Vec3, v.C as Vec3),
    'midpoint of BC₁': mid(v.B1 as Vec3, v.C1 as Vec3),
  });
  // The bases, through AM : MA₁ = 1 : 2; then the top face clicked instead: the same plane.
  await clearBuilderConditions(page);
  await builderCondition(page, 'f:ABC', 'Паралельна грані');
  await builderEdgePoint(page, 'A-A1', 'A', ['1', '2']);
  await through(page);
  await page.getByRole('button', { name: 'Видалити умову «Паралельна грані ABC»' }).click();
  await click(page, await middleOf(page, ['A1', 'B1', 'C1']));
  await expect(list(page)).toHaveValue('f:A1B1C1');
  await page.getByRole('button', { name: 'Паралельна грані', exact: true }).click();
  const top = await builderExport(page);
  expectOnPlane(top.plane, {
    M: along(v.A as Vec3, v.A1 as Vec3, 1, 2),
    'CK : KC₁ = 1 : 2': along(v.C as Vec3, v.C1 as Vec3, 1, 2),
  });
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  const two = await builderExport(page);
  expect(two.section.secondPositionPercent).toEqual(expect.any(Number));
  expect(two.names).toEqual(
    expect.arrayContaining(['prism-3-sided-lower-part', 'prism-3-sided-middle-part', 'prism-3-sided-upper-part']),
  );
  expect(errors).toEqual([]);
});

test('an oblique prism: the upper base’s median from B₁ along the lateral edges; perpendicular to them by a click', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await prism(page, '0,5');
  // The median of the upper base from B₁, by its face picked and its vertex clicked.
  await (await shown(page, page.getByRole('button', { name: 'Медіана', exact: true }))).click();
  await page.locator('#prism-builder-helper-face').selectOption('A1B1C1');
  await click(page, await vertexOnScreen(page, 'B1'));
  await expect(page.locator('[data-helper]')).toContainText('Медіана B₁M трикутника A₁B₁C₁');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await expect(page.locator('svg.overlay line.in-plane[data-line^="helper:"]')).toHaveCount(1);
  const median = await builderExport(page);
  const { v } = median;
  expectOnPlane(median.plane, { B: v.B as Vec3, 'midpoint of AC': mid(v.A as Vec3, v.C as Vec3), B1: v.B1 as Vec3 });
  expect(smallerShare(median.volumes)).toBeCloseTo(0.5, 3);
  await clearBuilderConditions(page);
  await click(page, await edgeOnScreen(page, 'C-C1', 0.4));
  await expect(list(page)).toHaveValue('s:C-C1');
  await page.getByRole('button', { name: 'Перпендикулярна до нього', exact: true }).click();
  await page.getByLabel('Положення', { exact: true }).fill('50');
  const normal = await builderExport(page);
  const lateral = [0, 1, 2].map((i) => ((v.A1 as Vec3)[i] as number) - ((v.A as Vec3)[i] as number));
  expect(Math.abs(dot(normal.plane.normal, lateral)) / Math.hypot(...lateral)).toBeCloseTo(1, 9);
  // No body diagonals to offer.
  const groups = await list(page)
    .locator('optgroup')
    .evaluateAll((found) => found.map((group) => group.getAttribute('label')));
  expect(groups).toEqual(['Вершини', 'Точки побудов', 'Ребра', 'Діагоналі бічних граней', 'Допоміжні відрізки', 'Грані']);
  expect(errors).toEqual([]);
});

/** The overlay's section outlines, the first plane's and the second's, as screen points. */
const outlines = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.overlay polygon.section'), (polygon) => {
      const frame = ((polygon as SVGPolygonElement).ownerSVGElement as SVGSVGElement).getBoundingClientRect();
      return {
        second: polygon.classList.contains('second'),
        points: (polygon.getAttribute('points') ?? '')
          .trim()
          .split(/\s+/)
          .map((pair) => {
            const [x, y] = pair.split(',').map(Number) as [number, number];
            return [frame.left + x, frame.top + y] as [number, number];
          }),
      };
    }),
  );
const near = (points: readonly [number, number][], { x, y }: { x: number; y: number }) =>
  points.some(([px, py]) => Math.hypot(px - x, py - y) < 3);

test('an oblique pentagonal prism: its five base diagonals, one by two vertices across a turn; a lateral face up to DD₁', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await prism(page, '0,4', 'Правильний п’ятикутник');
  const lower = (
    await page.locator('#prism-builder-element-list optgroup[label="Діагоналі основ"] option').allTextContents()
  ).filter((text) => !text.includes('₁'));
  expect(lower).toEqual([
    'Діагональ основи AC',
    'Діагональ основи AD',
    'Діагональ основи BD',
    'Діагональ основи BE',
    'Діагональ основи CE',
  ]);
  // A, then B refused as an edge, A kept; turned by a drag in between, which picks nothing; then D.
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await click(page, await vertexOnScreen(page, 'A'));
  await click(page, await vertexOnScreen(page, 'B'));
  await expect(page.getByText('AB — ребро призми, а не діагональ.').first()).toBeVisible();
  const box = await previewViewport(page).boundingBox();
  if (box === null) throw new Error('No preview.');
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85 - 80, box.y + box.height * 0.8 - 15, { steps: 8 });
  await page.mouse.up();
  await click(page, await vertexOnScreen(page, 'D'));
  await expect(list(page)).toHaveValue('s:A-D');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  const section = await builderExport(page);
  const { v } = section;
  expectOnPlane(section.plane, { A: v.A as Vec3, D: v.D as Vec3, A1: v.A1 as Vec3, D1: v.D1 as Vec3 });
  // The upper base's copy, by its ends: the same plane.
  await page.getByRole('button', { name: 'Видалити умову «Містить діагональ основи AD»' }).click();
  await pickDiagonal(page, 'D1', 'A1');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  expectOnPlane((await builderExport(page)).plane, { A: v.A as Vec3, D: v.D as Vec3 });
  // A lateral face has no parallel one: its far side is the edge DD₁. At a third of the way the plane is 1 : 2 from ABB₁A₁.
  await clearBuilderConditions(page);
  await builderCondition(page, 'f:ABB1A1', 'Паралельна грані');
  await page.getByLabel('Положення', { exact: true }).fill('33,333333333333');
  let parallel = await builderExport(page);
  const split = (file: typeof parallel) =>
    Math.abs(dot(file.plane.normal, v.A as Vec3) - file.plane.offset) /
    Math.abs(dot(file.plane.normal, v.D as Vec3) - file.plane.offset);
  if (Math.abs(split(parallel) - 0.5) > 1e-6) {
    await page.getByLabel('Положення', { exact: true }).fill('66,666666666667');
    parallel = await builderExport(page);
  }
  expect(split(parallel)).toBeCloseTo(0.5, 9);
  expect(errors).toEqual([]);
});

test('a hexagonal prism: the short diagonal AC with a second plane in its own colour; the square prism’s AC and M at 1 : 2', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await prism(page, undefined, 'Правильний шестикутник');
  await pickDiagonal(page, 'C', 'A');
  await expect(list(page)).toHaveValue('s:A-C');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  const first = await builderExport(page);
  expectOnPlane(first.plane, { A: first.v.A as Vec3, C: first.v.C as Vec3, C1: first.v.C1 as Vec3 });
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  const two = await builderExport(page);
  expect(two.section.secondPositionPercent).toEqual(expect.any(Number));
  expect(two.names.filter((name) => !name.includes('dowel'))).toHaveLength(3);
  expectOnPlane(two.plane, { A: first.v.A as Vec3, C: first.v.C as Vec3 });
  // In the construction view, back on the section's screen after the connector's: the first plane's outline, orange, runs
  // through A and C; the second's, green, does not.
  await openSectionScreen(page);
  await sectionBar(page).getByRole('button', { name: 'Обирати на моделі' }).click();
  await expect.poll(async () => (await outlines(page)).length).toBe(2);
  const [a, c] = [await vertexOnScreen(page, 'A'), await vertexOnScreen(page, 'C')];
  const drawn = await outlines(page);
  const orange = drawn.find(({ second }) => !second)?.points ?? [];
  const green = drawn.find(({ second }) => second)?.points ?? [];
  expect(near(orange, a) && near(orange, c)).toBe(true);
  expect(near(green, a) || near(green, c)).toBe(false);
  // A square prism, leaning: its base diagonal AC by two vertices, and M on BB₁ at 1 : 2.
  await prism(page, '0,3', 'Квадрат');
  await pickDiagonal(page, 'A', 'C');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await builderEdgePoint(page, 'B-B1', 'B', ['1', '2']);
  await through(page);
  const point = await builderExport(page);
  expectOnPlane(point.plane, {
    A: point.v.A as Vec3,
    C: point.v.C as Vec3,
    M: along(point.v.B as Vec3, point.v.B1 as Vec3, 1, 2),
  });
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a lateral face tapped, and two vertices of a lateral face tapped', async ({ page }) => {
    const errors = collectErrors(page);
    await prism(page);
    const middle = await middleOf(page, ['A', 'B', 'B1', 'A1']);
    await page.touchscreen.tap(middle.x, middle.y);
    await expect(list(page)).toHaveValue('f:ABB1A1');
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).tap();
    const [a, b1] = [await vertexOnScreen(page, 'A'), await vertexOnScreen(page, 'B1')];
    await page.touchscreen.tap(a.x, a.y);
    await page.touchscreen.tap(b1.x, b1.y);
    await expect(list(page)).toHaveValue('s:A-B1');
    expect(errors).toEqual([]);
  });

  test('a hexagonal prism’s long diagonal tapped by its two ends', async ({ page }) => {
    const errors = collectErrors(page);
    await prism(page, '0,3', 'Правильний шестикутник');
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).tap();
    const [b, e] = [await vertexOnScreen(page, 'B'), await vertexOnScreen(page, 'E')];
    await page.touchscreen.tap(b.x, b.y);
    await page.touchscreen.tap(e.x, e.y);
    await expect(list(page)).toHaveValue('s:B-E');
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).tap();
    await builderCondition(page, 's:A-A1', 'Паралельна до нього');
    const file = await builderExport(page);
    expectOnPlane(file.plane, { B: file.v.B as Vec3, E: file.v.E as Vec3, B1: file.v.B1 as Vec3 });
    expect(smallerShare(file.volumes)).toBeCloseTo(0.5, 3);
    expect(errors).toEqual([]);
  });
});
