/**
 * The cube's section builder through ordinary interactions: elements chosen on the model or from the list, conditions added,
 * edited and removed, the plane moved by its handles and numbers, and the parts downloaded. Every case checks the exported
 * specification with the engine's own plane at the export's scale, and the exported parts as meshes: closed, as many as the
 * planes make, their volumes adding up to the cube's.
 *
 * Tolerance: the builder passes its planes as exact doubles; the engine's plane from them holds the required points within
 * roundoff of an 80 mm solid, far below 1e-6 mm.
 */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { boxPlane, boxSection, boxVertices } from '../../packages/engine/src/connectors/box.ts';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, meshVolume } from '../../packages/engine/src/mesh.ts';
import {
  collectErrors,
  figureField,
  hasNoHorizontalOverflow,
  modelViewer,
  openSection,
  previewViewport,
  shown,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const TOLERANCE_MM = 1e-6;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minusOf = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;

async function start(page: Page): Promise<void> {
  await page.goto('/');
  await openSection(page, 'Переріз');
  await page.getByRole('button', { name: 'Додати переріз' }).click();
}

const status = (page: Page) => shown(page, page.locator('#cube-builder-status'));

async function condition(page: Page, key: string, relation: string): Promise<void> {
  await page.locator('#cube-builder-element-list').selectOption(key);
  await page.getByRole('button', { name: relation, exact: true }).click();
}

/** A point of an edge, oriented from its first vertex, at the midpoint or at a ratio; returns nothing, it is selected after. */
async function edgePoint(page: Page, edge: string, ratio?: readonly [string, string], swap = false): Promise<void> {
  await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі' }))).click();
  await page.locator('#cube-builder-point-edge').selectOption(edge);
  if (swap) await page.getByRole('button', { name: 'Поміняти кінці' }).click();
  if (ratio !== undefined) {
    await page.getByRole('radio', { name: 'За відношенням' }).check();
    await page.locator('#cube-builder-ratio-first').fill(ratio[0]);
    await page.locator('#cube-builder-ratio-second').fill(ratio[1]);
  } else {
    await page.getByRole('radio', { name: 'Середина' }).check();
  }
  await page.getByRole('button', { name: 'Додати точку' }).click();
}

async function exported(page: Page) {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const button = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  const meshes = model.objects.map(({ mesh }) => mesh);
  for (const mesh of meshes) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string).sourceModel;
  const { inclinationInput: _input, ratioReference: _reference, ...shape } = settings.shape;
  const edge = settings.longestDimensionMm as number;
  const v = boxVertices(shape, { longestDimensionMm: edge }) as unknown as Record<string, Vec3>;
  const plane = boxPlane(v as never, settings.section);
  // The parts are the cube cut apart: their volumes add up to a³ (Float32 vertices: within a millionth).
  const volumes = meshes.map((mesh) => meshVolume(mesh));
  // Without a connector the parts add up to a³; pockets take volume out of both.
  const whole = volumes.reduce((sum, value) => sum + value, 0);
  if (settings.connector === undefined) expect(whole).toBeCloseTo(edge ** 3, -1);
  else expect(whole).toBeLessThan(edge ** 3);
  return { settings, section: settings.section, v, plane, volumes, edge, shape };
}

function expectOn(plane: { normal: readonly number[]; offset: number }, points: Record<string, Vec3>): void {
  for (const [name, point] of Object.entries(points)) {
    expect
      .soft(Math.abs(dot(plane.normal as unknown as Vec3, point) - plane.offset), `${name} on the plane`)
      .toBeLessThan(TOLERANCE_MM);
  }
}

/** A vertex's place on screen, from the construction's own drawing of an edge ending there. */
async function vertexOnScreen(page: Page, vertex: string): Promise<{ x: number; y: number }> {
  // The overlay is drawn over a model shown: none before the first one loads.
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const edges = page.locator('svg.overlay line[data-edge]');
  await expect(edges).toHaveCount(12);
  const count = await edges.count();
  const viewer = await modelViewer(page).boundingBox();
  for (let index = 0; index < count; index += 1) {
    const line = edges.nth(index);
    const key = (await line.getAttribute('data-edge')) as string;
    const [a, b] = key.split('-');
    if (a !== vertex && b !== vertex) continue;
    const end = a === vertex ? ['x1', 'y1'] : ['x2', 'y2'];
    const x = Number(await line.getAttribute(end[0] as string));
    const y = Number(await line.getAttribute(end[1] as string));
    return { x: (viewer?.x ?? 0) + x, y: (viewer?.y ?? 0) + y };
  }
  throw new Error(`No edge drawn at ${vertex}`);
}

const orbit = (page: Page) =>
  modelViewer(page).evaluate((element) => {
    const viewer = element as unknown as {
      getCameraOrbit(): { theta: number; phi: number; radius: number };
      getCameraTarget(): { x: number; y: number; z: number };
    };
    const { theta, phi, radius } = viewer.getCameraOrbit();
    const { x, y, z } = viewer.getCameraTarget();
    return [theta, phi, radius, x, y, z];
  });

/**
 * The same view: the same direction exactly and the same centre of rotation within a millimetre; the distance alone may change,
 * as a rebuilt model is framed again (the camera spec's REFITTED).
 */
function expectSameCamera(after: readonly number[], before: readonly number[]): void {
  for (const [index, value] of after.entries()) {
    if (index !== 2) expect(value).toBeCloseTo(before[index] as number, index < 2 ? 6 : 3);
  }
}

test.describe('cube section builder', () => {
  test('1: parallel to ABCD through P on AA₁ at 1 : 2 — the plane at a third, parts a third and two thirds', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    // The initial plane is a pose, not a condition: none listed, the plane free.
    await expect(page.getByText('Умов ще немає').first()).toBeVisible();
    await expect(await status(page)).toContainText('ще не визначена');
    await condition(page, 'f:ABCD', 'Паралельна грані');
    await expect(await status(page)).toContainText('лишається зсув');
    await edgePoint(page, 'A-A1', ['1', '2']);
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    await expect(page.locator('[data-condition]')).toHaveText([
      /Паралельна грані ABCD/,
      /Через точку P: AP : PA₁ = 1 : 2|Через точку M: AM : MA₁ = 1 : 2/,
    ]);
    await expect(await status(page)).toContainText('однозначно');
    const { plane, v, volumes, edge } = await exported(page);
    expectOn(plane, { M: along(v.A as Vec3, v.A1 as Vec3, 1, 2), 'B + a/3': along(v.B as Vec3, v.B1 as Vec3, 1, 2) });
    expect(volumes.map((volume) => volume / edge ** 3).sort()).toEqual([expect.closeTo(1 / 3, 3), expect.closeTo(2 / 3, 3)]);
    expect(errors).toEqual([]);
  });

  test('2: through A, C, A₁ by the list and by picking on the model, in either order — the plane holds C₁', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    for (const key of ['v:A', 'v:C', 'v:A1']) await condition(page, key, 'Площина проходить через точку');
    await expect(await status(page)).toContainText('однозначно');
    const first = await exported(page);
    expectOn(first.plane, { A: first.v.A as Vec3, C: first.v.C as Vec3, A1: first.v.A1 as Vec3, C1: first.v.C1 as Vec3 });
    // Again by taps on the model, in the reverse order; a tap chooses, it does not move the camera.
    await (await shown(page, page.getByRole('button', { name: 'Прибрати переріз' }))).click();
    await page.getByRole('button', { name: 'Додати переріз' }).click();
    const before = await orbit(page);
    for (const vertex of ['A1', 'C', 'A']) {
      const at = await vertexOnScreen(page, vertex);
      await page.mouse.click(at.x, at.y);
      await expect(page.locator('#cube-builder-element-list')).toHaveValue(`v:${vertex}`);
      await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    }
    expectSameCamera(await orbit(page), before);
    const second = await exported(page);
    const sign = Math.sign(dot(first.plane.normal as unknown as Vec3, second.plane.normal as unknown as Vec3));
    for (const [index, value] of first.plane.normal.entries()) {
      expect(value).toBeCloseTo(sign * (second.plane.normal[index] as number), 9);
    }
    expect(first.plane.offset).toBeCloseTo(sign * second.plane.offset, 6);
    expect(errors).toEqual([]);
  });

  test('3: containing AB through the midpoint of CC₁ — the plane holds the midpoint of DD₁', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    await condition(page, 's:A-B', 'Містить відрізок');
    await expect(await status(page)).toContainText('обертання навколо прямої AB');
    await edgePoint(page, 'C-C1');
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    const { plane, v } = await exported(page);
    expectOn(plane, {
      A: v.A as Vec3,
      B: v.B as Vec3,
      'mid CC₁': along(v.C as Vec3, v.C1 as Vec3, 1, 1),
      'mid DD₁': along(v.D as Vec3, v.D1 as Vec3, 1, 1),
    });
    expect(errors).toEqual([]);
  });

  test('4: through AC at 45° to ABCD — both planes selectable; an angle edited and an alternative that does not cut', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page);
    await condition(page, 's:A-C', 'Містить відрізок');
    await condition(page, 'f:ABCD', 'Під кутом до грані');
    await expect(await status(page)).toContainText('2 різні площини');
    const normals: Vec3[] = [];
    for (const index of [1, 2]) {
      await page.getByRole('radio', { name: new RegExp(`^Положення ${index}:`) }).check();
      const { plane, v } = await exported(page);
      expect(Math.abs(plane.normal[2] as number)).toBeCloseTo(Math.SQRT1_2, 9);
      expectOn(plane, { A: v.A as Vec3, C: v.C as Vec3 });
      normals.push(plane.normal as unknown as Vec3);
    }
    expect(Math.abs(dot(normals[0] as Vec3, normals[1] as Vec3))).toBeLessThan(0.99);
    // The angle edited in place keeps the chosen alternative.
    const angle = page.locator('[id^="cube-builder-angle-"]');
    await angle.fill('60');
    await expect(page.getByRole('radio', { name: /^Положення 2:/ })).toBeChecked();
    const edited = await exported(page);
    expect(Math.abs(edited.plane.normal[2] as number)).toBeCloseTo(0.5, 9);
    // Through AB at 30°: one plane leans out of the cube; choosing it blocks the parts, choosing the other one restores them.
    const removals = page.getByRole('button', { name: /^Видалити умову/ });
    while ((await removals.count()) > 0) await removals.first().click();
    await expect(page.getByText('Умов ще немає').first()).toBeVisible();
    await condition(page, 's:A-B', 'Містить відрізок');
    await condition(page, 'f:ABCD', 'Під кутом до грані');
    await angle.fill('30');
    const outside = page.getByRole('radio', { name: /не розтинає куб/ });
    await outside.check();
    await expect(await status(page)).toContainText('не розтинає');
    await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
    await page.getByRole('radio', { name: /^Положення \d: [^—]*$/ }).check();
    const recovered = await exported(page);
    expectOn(recovered.plane, { A: recovered.v.A as Vec3, B: recovered.v.B as Vec3 });
    expect(errors).toEqual([]);
  });

  test('5: M on AB (1 : 2), N on AD (1 : 3), P on AA₁ (2 : 1) — the plane 6x + 8y + 3z = 2 of the unit cube at A', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page);
    await edgePoint(page, 'A-B', ['1', '2']);
    await edgePoint(page, 'D-A', ['1', '3'], true);
    await edgePoint(page, 'A-A1', ['2', '1']);
    await expect(await shown(page, page.locator('li[data-point]'))).toHaveText([
      /M на AB · AM : MB = 1 : 2/,
      /N на AD · AN : ND = 1 : 3/,
      /P на AA₁ · AP : PA₁ = 2 : 1/,
    ]);
    for (const label of ['Точка M (AM : MB = 1 : 2)', 'Точка N (AN : ND = 1 : 3)', 'Точка P (AP : PA₁ = 2 : 1)']) {
      await page.locator('#cube-builder-element-list').selectOption({ label });
      await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    }
    await expect(await status(page)).toContainText('однозначно');
    const { plane, v, edge } = await exported(page);
    const [M, N, P] = [
      along(v.A as Vec3, v.B as Vec3, 1, 2),
      along(v.A as Vec3, v.D as Vec3, 1, 3),
      along(v.A as Vec3, v.A1 as Vec3, 2, 1),
    ];
    expectOn(plane, { M, N, P });
    // 6x + 8y + 3z = 2 with x, y, z from A along AB, AD, AA₁ in edges: the plane's normal ∥ (6, 8, 3) and the centre's side.
    const n = plane.normal as unknown as Vec3;
    const scale = Math.hypot(6, 8, 3);
    for (const [index, value] of [6, 8, 3].entries()) expect(Math.abs(n[index] as number)).toBeCloseTo(value / scale, 9);
    const local = (point: Vec3) => [0, 1, 2].map((i) => ((point[i] as number) - ((v.A as Vec3)[i] as number)) / edge);
    const [x, y, z] = local(along(M, N, 1, 1)) as [number, number, number];
    expect(6 * x + 8 * y + 3 * z).toBeCloseTo(2, 9);
    expect(errors).toEqual([]);
  });

  test('6: perpendicular to AC₁ through the centre — a regular hexagon', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    await condition(page, 's:A-C1', 'Перпендикулярна до нього');
    await expect(page.getByLabel('Кут до площини основи', { exact: true })).toBeDisabled();
    await expect(page.locator('#cube-builder-inclination-lock')).toContainText('Нахил визначено умовами');
    await page.getByLabel('Положення', { exact: true }).fill('50');
    const { plane, v, section, shape, edge } = await exported(page);
    const centre = along(v.A as Vec3, v.C1 as Vec3, 1, 1);
    expectOn(plane, { centre });
    const { contour } = boxSection(shape, { longestDimensionMm: edge }, { box: section });
    expect(contour).toHaveLength(6);
    for (const [index, corner] of contour.entries()) {
      const next = contour[(index + 1) % contour.length] as Vec3;
      expect(Math.hypot(next[0] - corner[0], next[1] - corner[1], next[2] - corner[2])).toBeCloseTo((edge * Math.SQRT2) / 2, 6);
    }
    expect(errors).toEqual([]);
  });

  test('7: containing AC and parallel to AA₁ holds A₁C₁; parallel to AA₁ alone does not contain it', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    await condition(page, 's:A-A1', 'Паралельна до нього');
    await expect(page.locator('[data-condition]')).toHaveText([/Паралельна до прямої AA₁/]);
    const parallel = await exported(page);
    expect(Math.abs(parallel.plane.normal[2] as number)).toBeLessThan(1e-12);
    expect(Math.abs(dot(parallel.plane.normal as unknown as Vec3, parallel.v.A as Vec3) - parallel.plane.offset)).toBeGreaterThan(
      1,
    );
    await condition(page, 's:A-C', 'Містить відрізок');
    const { plane, v } = await exported(page);
    expectOn(plane, { A: v.A as Vec3, C: v.C as Vec3, A1: v.A1 as Vec3, C1: v.C1 as Vec3 });
    expect(errors).toEqual([]);
  });

  test('8: a displaced parallel section — three parts at one scale, the second plane not through A, C, A₁', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    for (const key of ['v:A', 'v:C', 'v:A1']) await condition(page, key, 'Площина проходить через точку');
    await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз' }))).click();
    await page.getByLabel('Другий переріз: положення', { exact: true }).fill('25');
    const { section, v, plane, volumes, edge, settings } = await exported(page);
    expect(volumes).toHaveLength(3);
    expect(section.secondPositionPercent).toBe(25);
    expectOn(plane, { A: v.A as Vec3, C: v.C as Vec3, A1: v.A1 as Vec3 });
    const second = plane.extent.min + 0.25 * (plane.extent.max - plane.extent.min);
    expect(Math.abs(dot(plane.normal as unknown as Vec3, v.A as Vec3) - second)).toBeGreaterThan(1);
    // B's corner, a quarter of the way: the smallest part; all three of one scale, adding up to the cube.
    const sorted = volumes.map((volume) => volume / edge ** 3).sort((a, b) => a - b);
    expect(sorted[0]).toBeCloseTo(0.125, 3);
    expect(sorted[1]).toBeCloseTo(0.375, 3);
    expect(sorted[2]).toBeCloseTo(0.5, 3);
    expect(settings.longestDimensionMm).toBe(80);
    expect(errors).toEqual([]);
  });

  test('conflicts, redundancy and removal: the plane stays, the conflict is named, removing one condition recovers', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page);
    await condition(page, 's:A-B', 'Містить відрізок');
    await condition(page, 'v:A', 'Площина проходить через точку');
    await expect(await status(page)).toContainText('обертання навколо прямої');
    await condition(page, 'v:A', 'Площина проходить через точку');
    await expect(page.getByText('Таку умову вже додано.').first()).toBeVisible();
    await condition(page, 'f:ABCD', 'Паралельна грані');
    // AB in ABCD's plane: the plane holds the face.
    await expect(await status(page)).toContainText('збігається з гранню ABCD');
    await condition(page, 's:A-B', 'Перпендикулярна до нього');
    await expect(await status(page)).toContainText('несумісні');
    await expect(page.locator('[data-condition].conflicting')).not.toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Завантажити/ })).toBeDisabled();
    await page.getByRole('button', { name: 'Видалити умову «Паралельна грані ABCD»' }).click();
    await page.getByRole('button', { name: 'Видалити умову «Перпендикулярна до прямої AB»' }).click();
    await expect(await status(page)).toContainText('обертання навколо прямої');
    const { plane, v } = await exported(page);
    expectOn(plane, { A: v.A as Vec3, B: v.B as Vec3 });
    expect(errors).toEqual([]);
  });

  test('numbers and handles move the plane only as the conditions allow; the camera stays', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    await page.getByLabel('Кут до площини основи', { exact: true }).fill('30');
    await page.getByLabel('Напрям нахилу', { exact: true }).fill('120');
    await page.getByLabel('Положення', { exact: true }).fill('40');
    let file = await exported(page);
    expect(file.section).toMatchObject({
      inclinationDeg: expect.closeTo(30, 9),
      directionDeg: expect.closeTo(120, 9),
      positionPercent: expect.closeTo(40, 9),
    });
    // A value outside its range is kept as typed, with its error; the plane stays.
    await page.getByLabel('Кут до площини основи', { exact: true }).fill('95');
    await expect(page.getByLabel('Кут до площини основи', { exact: true })).toHaveValue('95');
    await expect(page.getByText('Допустимі значення — від 0 до 90.').first()).toBeVisible();
    await page.getByLabel('Кут до площини основи', { exact: true }).fill('30');
    // Dragging the move handle changes the position, not the camera.
    const before = await orbit(page);
    const knob = page.locator('[data-handle="move"]');
    const box = (await knob.boundingBox()) as { x: number; y: number; width: number; height: number };
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 40, { steps: 5 });
    await page.mouse.up();
    expectSameCamera(await orbit(page), before);
    await expect(page.getByLabel('Положення', { exact: true })).not.toHaveValue('40');
    // Through a point the position is the point's: locked and said why; turning about the point keeps it.
    await condition(page, 'v:C1', 'Площина проходить через точку');
    await expect(page.getByLabel('Положення', { exact: true })).toBeDisabled();
    await expect(page.getByText('Положення визначають точки').first()).toBeVisible();
    await expect(page.locator('[data-handle="move"]')).toHaveCount(0);
    const tilt = page.locator('[data-handle="tilt"]');
    const tiltBox = (await tilt.boundingBox()) as { x: number; y: number; width: number; height: number };
    await page.mouse.move(tiltBox.x + tiltBox.width / 2, tiltBox.y + tiltBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(tiltBox.x + tiltBox.width / 2 + 25, tiltBox.y + tiltBox.height / 2 + 25, { steps: 5 });
    await page.mouse.up();
    file = await exported(page);
    expectOn(file.plane, { C1: file.v.C1 as Vec3 });
    expect(errors).toEqual([]);
  });

  test('a diagonal and a face picked on the model; a point edited keeps its orientation and values', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    // A face by a tap inside it, away from its edges: the upper face faces the default camera.
    const corners = await Promise.all(['A1', 'B1', 'C1', 'D1'].map((vertex) => vertexOnScreen(page, vertex)));
    const centre = corners.reduce((sum, at) => ({ x: sum.x + at.x / 4, y: sum.y + at.y / 4 }), { x: 0, y: 0 });
    await page.mouse.click(centre.x, centre.y);
    await expect(page.locator('#cube-builder-element-list')).toHaveValue('f:A1B1C1D1');
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
    for (const vertex of ['B', 'D1']) {
      const at = await vertexOnScreen(page, vertex);
      await page.mouse.click(at.x, at.y);
    }
    await expect(page.locator('#cube-builder-element-list')).toHaveValue('s:B-D1');
    await page.getByRole('button', { name: 'Перпендикулярна до нього', exact: true }).click();
    await expect(page.locator('[data-condition]')).toHaveText([/Перпендикулярна до прямої BD₁/]);
    // A point at B₁B 1 : 3, edited: its edge's orientation and its ratio come back as entered.
    await edgePoint(page, 'B-B1', ['1', '3'], true);
    await page.getByRole('button', { name: 'Змінити', exact: true }).click();
    await expect(page.getByText('Відлік від B₁ до B').first()).toBeVisible();
    await expect(page.locator('#cube-builder-ratio-first')).toHaveValue('1');
    await expect(page.locator('#cube-builder-ratio-second')).toHaveValue('3');
    await page.locator('#cube-builder-ratio-second').fill('2');
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expect(await shown(page, page.locator('li[data-point]'))).toHaveText([/M на B₁B · B₁M : MB = 1 : 2/]);
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    const { plane, v } = await exported(page);
    expectOn(plane, { M: along(v.B1 as Vec3, v.B as Vec3, 1, 2) });
    // The point is used: it is not removed with its condition left behind.
    await page.getByRole('button', { name: /^Видалити точку/ }).click();
    await expect(page.getByText('Спершу видаліть умову').first()).toBeVisible();
    await expect(await shown(page, page.locator('li[data-point]'))).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('connectors on a built plane: magnet pockets in both parts, the same plane in the file', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    for (const key of ['v:B', 'v:D', 'v:B1']) await condition(page, key, 'Площина проходить через точку');
    await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
    const plain = await exported(page);
    await openSection(page, 'Кріплення');
    await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
    const pocketed = await exported(page);
    expect(pocketed.settings.connector).toBeDefined();
    expectOn(pocketed.plane, {
      B: pocketed.v.B as Vec3,
      D: pocketed.v.D as Vec3,
      B1: pocketed.v.B1 as Vec3,
      D1: pocketed.v.D1 as Vec3,
    });
    // Two parts still, each less the pockets cut into it.
    expect(pocketed.volumes).toHaveLength(2);
    for (const [index, volume] of pocketed.volumes.entries()) expect(volume).toBeLessThan(plain.volumes[index] as number);
    expect(errors).toEqual([]);
  });

  /*
   * The cube's cases that stage 2 kept running on the cube-shaped rectangular parallelepiped's own menus (coverage-baseline V16–V19,
   * V33, and the angle, face and through-point specs): the same assertions, through the real cube's builder.
   */
  test('migrated: BD and the midpoint of A₁B₁; CD₁ and the midpoint of AB; perpendicular to A₁D and to AC₁ through midpoints', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await start(page);
    await condition(page, 's:B-D', 'Містить відрізок');
    await edgePoint(page, 'A1-B1');
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    let file = await exported(page);
    const v = file.v as Record<string, Vec3>;
    const centre = (...names: string[]) =>
      [0, 1, 2].map(
        (i) => names.reduce((sum, name) => sum + ((v[name] as Vec3)[i] as number), 0) / names.length,
      ) as unknown as Vec3;
    expectOn(file.plane, {
      'midpoint of A₁B₁': along(v.A1 as Vec3, v.B1 as Vec3, 1, 1),
      'midpoint of A₁D₁': along(v.A1 as Vec3, v.D1 as Vec3, 1, 1),
      'centre of ABCD': centre('A', 'B', 'C', 'D'),
    });
    await page
      .getByRole('button', { name: /^Видалити умову/ })
      .first()
      .click();
    await page
      .getByRole('button', { name: /^Видалити умову/ })
      .first()
      .click();
    await condition(page, 's:C-D1', 'Містить відрізок');
    await edgePoint(page, 'A-B');
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    file = await exported(page);
    expectOn(file.plane, {
      'midpoint of AB': along(v.A as Vec3, v.B as Vec3, 1, 1),
      'midpoint of AA₁': along(v.A as Vec3, v.A1 as Vec3, 1, 1),
      'centre of DCC₁D₁': centre('D', 'C', 'C1', 'D1'),
    });
    // V17: perpendicular to A₁D through the midpoint of AA₁: parallel to AB and AD₁, the plane ABC₁D₁'s direction.
    const removals = page.getByRole('button', { name: /^Видалити умову/ });
    while ((await removals.count()) > 0) await removals.first().click();
    await condition(page, 's:A1-D', 'Перпендикулярна до нього');
    await edgePoint(page, 'A-A1');
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    file = await exported(page);
    for (const [p, q] of [
      ['A', 'B'],
      ['A', 'D1'],
    ] as const) {
      expect(Math.abs(dot(file.plane.normal as unknown as Vec3, minusOf(v[q] as Vec3, v[p] as Vec3)))).toBeLessThan(TOLERANCE_MM);
    }
    expectOn(file.plane, { 'midpoint of AA₁': along(v.A as Vec3, v.A1 as Vec3, 1, 1) });
    // V19: perpendicular to AC₁ through the midpoint of AB: the midpoints of AD and AA₁ too, now as a condition, not 16,(6) %.
    while ((await removals.count()) > 0) await removals.first().click();
    await condition(page, 's:A-C1', 'Перпендикулярна до нього');
    await page.locator('#cube-builder-element-list').selectOption({ label: 'Точка N (середина AB)' });
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    file = await exported(page);
    expectOn(file.plane, {
      'midpoint of AB': along(v.A as Vec3, v.B as Vec3, 1, 1),
      'midpoint of AD': along(v.A as Vec3, v.D as Vec3, 1, 1),
      'midpoint of AA₁': along(v.A as Vec3, v.A1 as Vec3, 1, 1),
    });
    expect(errors).toEqual([]);
  });

  test('migrated: the diagonal section AA₁C₁C with a second plane at 25 % through two midpoints; AC and AB at 90° and 30°', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await start(page);
    // V01, V18: through AC and A₁, the plane AA₁C₁C; a second one at 25 % through the midpoints of two base edges at B or D.
    for (const key of ['v:A', 'v:C', 'v:A1']) await condition(page, key, 'Площина проходить через точку');
    await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
    await page.getByLabel('Другий переріз: положення', { exact: true }).fill('25');
    let file = await exported(page);
    expect(file.volumes).toHaveLength(3);
    const v = file.v as Record<string, Vec3>;
    expectOn(file.plane, { A: v.A as Vec3, C1: v.C1 as Vec3 });
    const { extent, normal } = file.plane;
    const second = {
      normal,
      offset: extent.min + ((file.section.secondPositionPercent as number) / 100) * (extent.max - extent.min),
    };
    const onSecond = (point: Vec3) => Math.abs(dot(normal as unknown as Vec3, point) - second.offset) < TOLERANCE_MM;
    const nearB = [along(v.A as Vec3, v.B as Vec3, 1, 1), along(v.C as Vec3, v.B as Vec3, 1, 1)];
    const nearD = [along(v.A as Vec3, v.D as Vec3, 1, 1), along(v.C as Vec3, v.D as Vec3, 1, 1)];
    expect(nearB.every(onSecond) || nearD.every(onSecond)).toBe(true);
    await (await shown(page, page.getByRole('button', { name: 'Прибрати другий переріз', exact: true }))).click();
    // AC at 90° to ABCD: one plane, through A, C, A₁, C₁.
    const removals = page.getByRole('button', { name: /^Видалити умову/ });
    while ((await removals.count()) > 0) await removals.first().click();
    await condition(page, 's:A-C', 'Містить відрізок');
    await condition(page, 'f:ABCD', 'Під кутом до грані');
    await page.locator('[id^="cube-builder-angle-"]').fill('90');
    await expect(await status(page)).toContainText('однозначно');
    file = await exported(page);
    expectOn(file.plane, { A: v.A as Vec3, C: v.C as Vec3, A1: v.A1 as Vec3, C1: v.C1 as Vec3 });
    // AB at 90° to ABCD is the face ABB₁A₁ itself, said; at 30° to ABCD the cutting plane is at 60° to ABB₁A₁.
    while ((await removals.count()) > 0) await removals.first().click();
    await condition(page, 's:A-B', 'Містить відрізок');
    await condition(page, 'f:ABCD', 'Під кутом до грані');
    await page.locator('[id^="cube-builder-angle-"]').fill('90');
    await expect(await status(page)).toContainText('збігається з гранню ABB₁A₁');
    await page.locator('[id^="cube-builder-angle-"]').fill('30');
    await page.getByRole('radio', { name: /^Положення \d: [^—]*$/ }).check();
    file = await exported(page);
    const n = file.plane.normal as unknown as Vec3;
    expect((Math.acos(Math.abs(n[2])) * 180) / Math.PI).toBeCloseTo(30, 9);
    expect((Math.acos(Math.abs(n[1])) * 180) / Math.PI).toBeCloseTo(60, 9);
    expect(errors).toEqual([]);
  });

  test('migrated: AB₁ and M on DD₁ at 1 : 2; AB and M on BB₁ give a face, said, and a new ratio restores the section; too near a face', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page);
    await condition(page, 's:A-B1', 'Містить відрізок');
    await edgePoint(page, 'D-D1', ['1', '2']);
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    let file = await exported(page);
    const v = file.v as Record<string, Vec3>;
    expectOn(file.plane, { A: v.A as Vec3, B1: v.B1 as Vec3, M: along(v.D as Vec3, v.D1 as Vec3, 1, 2) });
    const removals = page.getByRole('button', { name: /^Видалити умову/ });
    while ((await removals.count()) > 0) await removals.first().click();
    // AB and a point of BB₁ hold the face ABB₁A₁: said, the parts blocked; M moved onto CC₁ instead of BB₁ is a section again.
    await condition(page, 's:A-B', 'Містить відрізок');
    await edgePoint(page, 'B-B1', ['1', '1']);
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    await expect(await status(page)).toContainText('збігається з гранню ABB₁A₁');
    await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
    await (await shown(page, page.locator('li[data-point]'))).last().getByRole('button', { name: 'Змінити' }).click();
    await page.locator('#cube-builder-point-edge').selectOption('C-C1');
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expect(await status(page)).toContainText('однозначно');
    file = await exported(page);
    expectOn(file.plane, { A: v.A as Vec3, B: v.B as Vec3, 'midpoint of CC₁': along(v.C as Vec3, v.C1 as Vec3, 1, 1) });
    // Parallel to ABCD at 5 %: a part too thin to print, said beside the builder, never over the model.
    while ((await removals.count()) > 0) await removals.first().click();
    await condition(page, 'f:ABCD', 'Паралельна грані');
    await page.getByLabel('Положення', { exact: true }).fill('5');
    await expect(page.locator('#cube-builder-limit')).toContainText('Обмеження друку');
    await page.getByLabel('Положення', { exact: true }).fill('50');
    await expect(page.locator('#cube-builder-limit')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('narrow screen: every control reachable without horizontal scrolling', async ({ page }) => {
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page);
    await condition(page, 's:A-C', 'Містить відрізок');
    await condition(page, 'f:ABCD', 'Під кутом до грані');
    await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі' }))).click();
    await page.getByRole('radio', { name: 'За відношенням' }).check();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    // The editor in place of the overview: its last field, its own actions and the section's, each reachable.
    for (const control of [
      page.locator('#cube-builder-ratio-second'),
      page.getByRole('button', { name: 'Додати точку' }),
      await shown(page, page.getByRole('button', { name: 'Прибрати переріз' })),
    ]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
    }
    // Back in the overview, the plane's positions too.
    await page.getByRole('button', { name: 'До перерізу' }).click();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    const position = page.getByRole('radio', { name: /^Положення 2:/ });
    await position.scrollIntoViewIfNeeded();
    await expect(position).toBeInViewport();
    expect(errors).toEqual([]);
  });
});
