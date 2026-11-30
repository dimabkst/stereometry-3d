import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { boxPlane, boxVertices } from '../../packages/engine/src/connectors/box.ts';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  builderEdgePoint,
  builderHelper,
  clearBuilderConditions,
  collectErrors,
  figureField,
  openAllSections,
  openSection,
  previewViewport,
  shapeSelect,
  shown,
  startBuilder,
} from './helpers.ts';

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });

async function expectLoaded(page: Page): Promise<void> {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

const click = async (page: Page, point: { x: number; y: number }) => page.mouse.click(point.x, point.y);

/** The file's section and the volumes of its parts, connectors aside. */
async function download(page: Page): Promise<{ section: Record<string, unknown>; volumes: number[] }> {
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  return {
    section: JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string).sourceModel.section,
    volumes: model.objects.filter(({ name }) => !name.includes('dowel')).map(({ mesh }) => measureMesh(mesh).volume),
  };
}

const share = (volumes: readonly number[]) => Math.min(...volumes) / volumes.reduce((sum, volume) => sum + volume, 0);

type Point = readonly [number, number, number];
const minusOf = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dotOf = (a: readonly number[], b: Point) => (a[0] as number) * b[0] + (a[1] as number) * b[1] + (a[2] as number) * b[2];
const along = (p: Point, q: Point, t: number): Point => [
  p[0] + t * (q[0] - p[0]),
  p[1] + t * (q[1] - p[1]),
  p[2] + t * (q[2] - p[2]),
];

/** The parts' file read as by `download`, with the engine's plane of its section on the exported solid. */
async function downloadWithPlane(page: Page) {
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string).sourceModel;
  const { inclinationInput: _input, ratioReference: _reference, ...shape } = settings.shape;
  const v = boxVertices(shape, { longestDimensionMm: settings.longestDimensionMm }) as unknown as Record<
    'A' | 'B' | 'C' | 'D' | 'S',
    Point
  >;
  const plane = boxPlane(v as never, settings.section);
  return {
    v,
    plane,
    volumes: model.objects.map(({ mesh }) => measureMesh(mesh).volume),
    expectOn(points: Record<string, Point>) {
      for (const [name, at] of Object.entries(points)) {
        expect.soft(Math.abs(dotOf(plane.normal, at) - plane.offset), `${name} on the plane`).toBeLessThan(1e-6);
      }
    },
  };
}

/** The regular tetrahedron, or a triangular pyramid leaning where asked, with its builder's section added. */
async function triangularWithBuilder(page: Page, apexX?: string): Promise<void> {
  await page.goto('/');
  if (apexX === undefined) {
    await shapeSelect(page).selectOption({ label: 'Правильний тетраедр' });
  } else {
    await shapeSelect(page).selectOption({ label: 'Піраміда' });
    await openAllSections(page);
    await openSection(page, 'Основа');
    await page.getByLabel('Багатокутник', { exact: true }).selectOption({ label: 'Рівносторонній трикутник' });
    await openSection(page, 'Вершина');
    await page.getByLabel('Зміщення X', { exact: true }).fill(apexX);
  }
  await openAllSections(page);
  await startBuilder(page);
  await expectLoaded(page);
}

/** A point along an edge as the construction draws it, by the edge's key (A-B, A-S, …), at t from its first end. */
async function onEdge(page: Page, key: string, t = 0.5): Promise<{ x: number; y: number }> {
  await expectLoaded(page);
  const line = page.locator(`svg.overlay line[data-edge="${key}"]`);
  await expect(line).toHaveCount(1);
  const box = await page.locator('model-viewer').boundingBox();
  const [x1, y1, x2, y2] = await Promise.all(['x1', 'y1', 'x2', 'y2'].map(async (name) => Number(await line.getAttribute(name))));
  return {
    x: (box?.x ?? 0) + (x1 as number) + t * ((x2 as number) - (x1 as number)),
    y: (box?.y ?? 0) + (y1 as number) + t * ((y2 as number) - (y1 as number)),
  };
}

const elementList = (page: Page, kind: string) => page.locator(`#${kind}-builder-element-list`);
const relation = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

test('a tetrahedron: parallel to ABC at 1 : 1 to S, an eighth at the apex; AB and M on CS picked on the model, a third at 1 : 2', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await triangularWithBuilder(page);
  // The faces listed are the tetrahedron's four, each its own orientation.
  expect(await elementList(page, 'tetrahedron').locator('optgroup[label="Грані"] option').allTextContents()).toEqual([
    'Грань ABC',
    'Грань SAB',
    'Грань SBC',
    'Грань SCA',
  ]);
  await builderCondition(page, 'f:ABC', 'Паралельна грані');
  await page.getByLabel('Положення', { exact: true }).fill('50');
  const eighth = await download(page);
  expect(eighth.section).toMatchObject({ type: 'inclined' });
  expect(eighth.section.inclinationDeg as number).toBeCloseTo(0, 9);
  expect(eighth.section.positionPercent as number).toBeCloseTo(50, 9);
  expect(share(eighth.volumes)).toBeCloseTo(1 / 8, 3);
  await clearBuilderConditions(page);
  // The base edge AB clicked on the model, M's edge CS clicked too, then 1 : 2.
  await click(page, await onEdge(page, 'A-B'));
  await expect(elementList(page, 'tetrahedron')).toHaveValue('s:A-B');
  await relation(page, 'Містить відрізок');
  await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі', exact: true }))).click();
  await click(page, await onEdge(page, 'C-S', 0.4));
  // The edge tapped runs from C, as its name CS has it.
  await expect(page.locator('#tetrahedron-builder-point-edge')).toHaveValue('S-C');
  await expect(page.getByText('Відлік від C до S').first()).toBeVisible();
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await relation(page, 'Площина проходить через точку');
  await expect(page.locator('[data-condition]').last()).toContainText('середина CS');
  const half = await download(page);
  expect(share(half.volumes)).toBeCloseTo(1 / 2, 3);
  await page.getByRole('button', { name: 'Змінити', exact: true }).click();
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  await page.locator('#tetrahedron-builder-ratio-first').fill('1');
  await page.locator('#tetrahedron-builder-ratio-second').fill('2');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('[data-condition]').last()).toContainText('CM : MS = 1 : 2');
  const third = await download(page);
  expect(share(third.volumes)).toBeCloseTo(1 / 3, 3);
  // M at C: the base itself, said, the solid kept as it is.
  await page.getByRole('button', { name: 'Змінити', exact: true }).click();
  await page.locator('#tetrahedron-builder-ratio-first').fill('0');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('#tetrahedron-builder-status')).toContainText('збігається з гранню ABC');
  await expect(partsButton(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an oblique pyramid: SA clicked with M on BC at 1 : 2; SB with the height through its actual foot', async ({ page }) => {
  const errors = collectErrors(page);
  await triangularWithBuilder(page, '0,2');
  await click(page, await onEdge(page, 'A-S'));
  await expect(elementList(page, 'pyramid')).toHaveValue('s:A-S');
  await relation(page, 'Містить відрізок');
  await builderEdgePoint(page, 'B-C', 'B', ['1', '2']);
  await relation(page, 'Площина проходить через точку');
  const point = await downloadWithPlane(page);
  point.expectOn({ S: point.v.S, A: point.v.A, M: along(point.v.B, point.v.C, 1 / 3) });
  // M at B: the face SAB, said; back to 1 : 2.
  await page.getByRole('button', { name: 'Змінити', exact: true }).click();
  await page.locator('#pyramid-builder-ratio-first').fill('0');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('#pyramid-builder-status')).toContainText('збігається з гранню SAB');
  await page.getByRole('button', { name: 'Змінити', exact: true }).click();
  await page.locator('#pyramid-builder-ratio-first').fill('1');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  // Through SB and the height SH: the foot drawn where the apex projects.
  await clearBuilderConditions(page);
  await (await shown(page, page.getByRole('button', { name: 'Висота піраміди', exact: true }))).click();
  await expect(page.locator('svg.overlay line[data-line^="helper:"]')).toHaveCount(1);
  await relation(page, 'Містить відрізок');
  await click(page, await onEdge(page, 'B-S'));
  await expect(elementList(page, 'pyramid')).toHaveValue('s:B-S');
  await relation(page, 'Містить відрізок');
  const height = await downloadWithPlane(page);
  height.expectOn({ S: height.v.S, B: height.v.B, H: [height.v.S[0], height.v.S[1], 0] });
  expect(errors).toEqual([]);
});

test('a tetrahedron: parallel to SA and BC by clicks on both; then perpendicular to SA, and the plane kept as conditions go', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await triangularWithBuilder(page);
  // Opposite edges cross on screen near their middles: each is clicked nearer an end.
  await click(page, await onEdge(page, 'A-S', 0.3));
  await expect(elementList(page, 'tetrahedron')).toHaveValue('s:A-S');
  await relation(page, 'Паралельна до нього');
  await click(page, await onEdge(page, 'B-C', 0.3));
  await expect(elementList(page, 'tetrahedron')).toHaveValue('s:B-C');
  await relation(page, 'Паралельна до нього');
  await page.getByLabel('Положення', { exact: true }).fill('50');
  const pair = await downloadWithPlane(page);
  expect(Math.abs(dotOf(pair.plane.normal, minusOf(pair.v.S, pair.v.A)))).toBeLessThan(1e-9);
  expect(Math.abs(dotOf(pair.plane.normal, minusOf(pair.v.C, pair.v.B)))).toBeLessThan(1e-9);
  expect(share(pair.volumes)).toBeCloseTo(1 / 2, 3);
  await clearBuilderConditions(page);
  await click(page, await onEdge(page, 'A-S', 0.3));
  await expect(elementList(page, 'tetrahedron')).toHaveValue('s:A-S');
  await relation(page, 'Перпендикулярна до нього');
  const normal = await downloadWithPlane(page);
  const sa = minusOf(normal.v.S, normal.v.A);
  expect(Math.abs(dotOf(normal.plane.normal, sa)) / Math.hypot(...sa)).toBeCloseTo(1, 9);
  // Removing the condition leaves the plane where it is, now free: the same parts.
  await clearBuilderConditions(page);
  const kept = await download(page);
  kept.volumes.forEach((volume, index) => {
    expect(Math.abs(volume / (normal.volumes[index] as number) - 1)).toBeLessThan(1e-6);
  });
  expect(errors).toEqual([]);
});

test('a tetrahedron cut by AB and the midpoint of CS takes dowels; a plane through the apex takes a second, parallel one', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await triangularWithBuilder(page);
  await builderCondition(page, 's:A-B', 'Містить відрізок');
  await builderEdgePoint(page, 'S-C', 'C');
  await relation(page, 'Площина проходить через точку');
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const { model } = readThreeMf(new Uint8Array(await readFile(await file.path())));
  expect(model.objects.map(({ name }) => name)).toEqual(expect.arrayContaining(['tetrahedron-dowel-1']));
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Без кріплення' });
  // Through the apex and the median from C, then a second plane parallel to it, which does not pass through S.
  await clearBuilderConditions(page);
  await builderHelper(page, 'Медіана', 'ABC', 'C');
  await relation(page, 'Містить відрізок');
  await builderCondition(page, 'v:S', 'Площина проходить через точку');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  const two = await download(page);
  expect(two.section).toMatchObject({ type: 'inclined', secondPositionPercent: expect.any(Number) });
  expect(two.volumes).toHaveLength(3);
  expect(errors).toEqual([]);
});

/** A pyramid over a polygon, leaning where asked, with its builder's section added. */
async function pyramidBuilder(page: Page, polygon: string, apexX = '0'): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Піраміда' });
  await openAllSections(page);
  await page.getByLabel('Багатокутник', { exact: true }).selectOption({ label: polygon });
  await page.getByLabel('Зміщення X', { exact: true }).fill(apexX);
  await startBuilder(page);
  await expectLoaded(page);
}

test('a leaning hexagonal pyramid: AC by two clicks with S cuts off a sixth, AD halves it; the apex is no diagonal’s end', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await pyramidBuilder(page, 'Правильний шестикутник', '0,2');
  expect(await page.locator('#pyramid-builder-element-list optgroup[label="Діагоналі основ"] option').count()).toBe(9);
  // S with C: SC is a lateral edge, refused with the reason; then C and A.
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await click(page, await onEdge(page, 'C-S', 1));
  await click(page, await onEdge(page, 'C-S', 0));
  await expect(page.getByText('CS — ребро піраміди, а не діагональ.').first()).toBeVisible();
  // Started anew: the editor cancelled and opened again, the first vertex dropped.
  await page.getByRole('button', { name: 'Скасувати', exact: true }).click();
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await click(page, await onEdge(page, 'C-D', 0));
  await click(page, await onEdge(page, 'A-B', 0));
  await expect(elementList(page, 'pyramid')).toHaveValue('s:A-C');
  await relation(page, 'Містить відрізок');
  await builderCondition(page, 'v:S', 'Площина проходить через точку');
  const short = await downloadWithPlane(page);
  short.expectOn({ S: short.v.S, A: short.v.A, C: short.v.C });
  expect(share(short.volumes)).toBeCloseTo(1 / 6, 3);
  await page.getByRole('button', { name: 'Видалити умову «Містить діагональ основи AC»' }).click();
  await builderCondition(page, 's:A-D', 'Містить відрізок');
  const long = await downloadWithPlane(page);
  expect(share(long.volumes)).toBeCloseTo(1 / 2, 3);
  // A second plane, parallel and displaced, not through S: three parts.
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  const two = await download(page);
  expect(two.section).toMatchObject({ type: 'inclined', secondPositionPercent: expect.any(Number) });
  expect(two.volumes).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('a square pyramid: parallel to SAB halfway to CD; SA with M at C the diagonal section, at B the face; AB and the midpoint of CS', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await pyramidBuilder(page, 'Квадрат');
  await builderCondition(page, 'f:SAB', 'Паралельна грані');
  await page.getByLabel('Положення', { exact: true }).fill('50');
  const parallel = await downloadWithPlane(page);
  const { v } = parallel as unknown as { v: Record<string, Point> };
  parallel.expectOn({
    'midpoint of AD': along(v.A as Point, v.D as Point, 0.5),
    'midpoint of BC': along(v.B as Point, v.C as Point, 0.5),
    'midpoint of CS': along(v.C as Point, v.S as Point, 0.5),
    'midpoint of DS': along(v.D as Point, v.S as Point, 0.5),
  });
  // SA, clicked, and M on BC: at C the diagonal section SAC, at B the face SAB, said.
  await clearBuilderConditions(page);
  await click(page, await onEdge(page, 'A-S', 0.5));
  await expect(elementList(page, 'pyramid')).toHaveValue('s:A-S');
  await relation(page, 'Містить відрізок');
  await builderEdgePoint(page, 'B-C', 'B', ['1', '0']);
  await relation(page, 'Площина проходить через точку');
  const diagonal = await downloadWithPlane(page);
  diagonal.expectOn({ S: v.S as Point, A: v.A as Point, C: v.C as Point });
  await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
  await page.locator('#pyramid-builder-ratio-first').fill('0');
  await page.locator('#pyramid-builder-ratio-second').fill('1');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('#pyramid-builder-status')).toContainText('збігається з гранню SAB');
  await expect(partsButton(page)).toHaveCount(0);
  // AB and the midpoint of CS: the section through the midpoint of DS too.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-B', 'Містить відрізок');
  await builderEdgePoint(page, 'S-C', 'C');
  await relation(page, 'Площина проходить через точку');
  const edge = await downloadWithPlane(page);
  edge.expectOn({ A: v.A as Point, B: v.B as Point, 'midpoint of DS': along(v.D as Point, v.S as Point, 0.5) });
  expect(errors).toEqual([]);
});

test('a pentagonal pyramid: perpendicular to the base diagonal AC by two clicks; edges and the base’s diagonals listed', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await pyramidBuilder(page, 'Правильний п’ятикутник', '0,2');
  expect(
    await elementList(page, 'pyramid')
      .locator('optgroup')
      .evaluateAll((groups) => groups.map((group) => group.getAttribute('label'))),
  ).toEqual(['Вершини', 'Ребра', 'Діагоналі основ', 'Грані']);
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await click(page, await onEdge(page, 'A-B', 0));
  await click(page, await onEdge(page, 'C-D', 0));
  await expect(elementList(page, 'pyramid')).toHaveValue('s:A-C');
  await relation(page, 'Перпендикулярна до нього');
  await page.getByLabel('Положення', { exact: true }).fill('50');
  const normal = await downloadWithPlane(page);
  const ac = minusOf(normal.v.C, normal.v.A);
  expect(Math.abs(dotOf(normal.plane.normal, ac)) / Math.hypot(...ac)).toBeCloseTo(1, 9);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a square pyramid’s diagonal BD by two taps, with the apex its diagonal section', async ({ page }) => {
    const errors = collectErrors(page);
    await pyramidBuilder(page, 'Квадрат');
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).tap();
    const [b, d] = [await onEdge(page, 'B-C', 0), await onEdge(page, 'A-D', 1)];
    await page.touchscreen.tap(b.x, b.y);
    await page.touchscreen.tap(d.x, d.y);
    await expect(elementList(page, 'pyramid')).toHaveValue('s:B-D');
    await relation(page, 'Містить відрізок');
    await builderCondition(page, 'v:S', 'Площина проходить через точку');
    const file = await downloadWithPlane(page);
    file.expectOn({ S: file.v.S, B: file.v.B, D: file.v.D });
    expect(errors).toEqual([]);
  });

  test('a tetrahedron’s base edge by a tap and a lateral edge to be parallel to by a tap', async ({ page }) => {
    const errors = collectErrors(page);
    await triangularWithBuilder(page);
    // Opposite edges cross on screen near their middles: each is tapped nearer an end.
    const ac = await onEdge(page, 'A-C', 0.3);
    await page.touchscreen.tap(ac.x, ac.y);
    await expect(elementList(page, 'tetrahedron')).toHaveValue('s:A-C');
    await relation(page, 'Містить відрізок');
    const sb = await onEdge(page, 'B-S', 0.3);
    await page.touchscreen.tap(sb.x, sb.y);
    await expect(elementList(page, 'tetrahedron')).toHaveValue('s:B-S');
    await relation(page, 'Паралельна до нього');
    await expect(page.locator('[data-condition]')).toHaveText([/Містить ребро AC/, /Паралельна до прямої BS/]);
    expect(errors).toEqual([]);
  });
});
