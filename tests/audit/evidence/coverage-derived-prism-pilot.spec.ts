/**
 * Verification cases V35–V40 of the corrected audit baseline (tests/audit/baseline-a80b200-r2.json): constructions whose inputs
 * are derived by a documented calculation and typed into the ordinary fields. Each case computes the inputs from the solid's
 * named points, types them with twelve decimals, and checks in the exported specification that the typed values were kept
 * exactly and that the plane the engine makes of them passes through the required points.
 *
 * Tolerance: twelve decimals of a degree or a percent move a point of an 80 mm solid by less than 1e-11 mm, and double-precision
 * geometry adds about 1e-13 mm; 1e-6 mm is far above both and far below any print resolution (about 0,05 mm).
 */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { boxPlane, boxVertices } from '../../packages/engine/src/connectors/box.ts';
import { obliqueAxes } from '../../packages/engine/src/connectors/frame.ts';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  builderEdgePoint,
  clearBuilderConditions,
  collectErrors,
  openAllSections,
  previewViewport,
  shapeSelect,
  startBuilder,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const TOLERANCE_MM = 1e-6;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
/** The point dividing PQ as PM : MQ = m : n. */
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;
/** A value as the fields take it: twelve decimals with the Ukrainian comma, no exponent. */
const typed = (value: number) => value.toFixed(12).replace('.', ',');
const parsed = (text: string) => Number(text.replace(',', '.'));
const entry = (page: Page, label: string) => page.getByLabel(label, { exact: true });

/** The inclination and direction of a plane with normal n, as obliqueAxes defines them: n = (−sin α cos φ, −sin α sin φ, cos α). */
function anglesOf(normal: Vec3): { inclination: number; direction: number } {
  const n = normal[2] < 0 ? (normal.map((c) => -c) as unknown as Vec3) : normal;
  const inclination = (Math.acos(Math.min(1, n[2])) * 180) / Math.PI;
  const direction = ((((Math.atan2(-n[1], -n[0]) * 180) / Math.PI) % 360) + 360) % 360;
  return { inclination, direction };
}

async function solid(page: Page, label: string, fields: Record<string, string> = {}): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label });
  await openAllSections(page);
  for (const [field, value] of Object.entries(fields)) await entry(page, field).fill(value);
}

async function cut(page: Page, label: string): Promise<void> {
  await entry(page, 'Тип перерізу').selectOption({ label });
  await openAllSections(page);
}

async function exported(page: Page) {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const button = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string).sourceModel;
  const { inclinationInput: _input, ratioReference: _reference, ...shape } = settings.shape;
  return { settings, shape, section: settings.section };
}

const verticesOf = (shape: unknown, longestDimensionMm: number) =>
  boxVertices(shape as never, { longestDimensionMm }) as unknown as Record<string, Vec3>;

function expectOn(normal: Vec3, offset: number, points: Record<string, Vec3>): void {
  for (const [name, point] of Object.entries(points)) {
    expect.soft(Math.abs(dot(normal, point) - offset), `${name} on the plane`).toBeLessThan(TOLERANCE_MM);
  }
}

test('V35: a free plane through three points of edges with unequal ratios: its angles and position typed, and the points as conditions', async ({
  page,
}) => {
  const errors = collectErrors(page);
  // A cuboid with all ratios 1 is a cube; since stage 4 its builder is the one every box solid's free plane uses.
  await solid(page, 'Прямокутний паралелепіпед', { 'Ширина AD': '1', 'Висота AA₁': '1' });
  await startBuilder(page);
  const v = verticesOf({ kind: 'cuboid', widthRatio: 1, heightRatio: 1 }, 80);
  // M on AB at AM : MB = 1 : 2, N on AD at 1 : 3, P on AA₁ at 2 : 1; in a unit cube at A the plane 6x + 8y + 3z = 2.
  const M = along(v.A as Vec3, v.B as Vec3, 1, 2);
  const N = along(v.A as Vec3, v.D as Vec3, 1, 3);
  const P = along(v.A as Vec3, v.A1 as Vec3, 2, 1);
  const normal = unit(cross(minus(N, M), minus(P, M)));
  const { inclination, direction } = anglesOf(normal);
  // The engine's own normal for these angles, and the solid's extent along it, which the position is a percentage of.
  const measured = boxPlane(v as never, {
    type: 'inclined',
    inclinationDeg: inclination,
    directionDeg: direction,
    positionPercent: 50,
  });
  const position = (100 * (dot(measured.normal as Vec3, M) - measured.extent.min)) / (measured.extent.max - measured.extent.min);
  // The typed route: the builder's three numbers, with no condition, keep the plane as typed.
  const texts = { 'Кут до площини основи': typed(inclination), 'Напрям нахилу': typed(direction), Положення: typed(position) };
  for (const [field, value] of Object.entries(texts)) await entry(page, field).fill(value);
  let { section } = await exported(page);
  expect(section.inclinationDeg as number).toBeCloseTo(parsed(texts['Кут до площини основи']), 9);
  expect(section.directionDeg as number).toBeCloseTo(parsed(texts['Напрям нахилу']), 9);
  let plane = boxPlane(v as never, section);
  expectOn(plane.normal as Vec3, plane.offset, { M, N, P });
  // The direct route: the three points as conditions.
  await builderEdgePoint(page, 'A-B', 'A', ['1', '2']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await builderEdgePoint(page, 'D-A', 'A', ['1', '3']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await builderEdgePoint(page, 'A-A1', 'A', ['2', '1']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  ({ section } = await exported(page));
  plane = boxPlane(v as never, section);
  expectOn(plane.normal as Vec3, plane.offset, { M, N, P });
  // The unit-cube oracle: 6x + 8y + 3z = 2 with x, y, z from A along AB, AD, AA₁, in units of the edge.
  const local = (point: Vec3) =>
    [0, 1, 2].map((i) => ((point[i] as number) - ((v.A as Vec3)[i] as number)) / 80) as unknown as Vec3;
  const corner = local(v.C1 as Vec3);
  expect(corner).toEqual([1, 1, 1]);
  const sample = local(along(M, N, 1, 1));
  expect(6 * sample[0] + 8 * sample[1] + 3 * sample[2]).toBeCloseTo(2, 12);
  expect(errors).toEqual([]);
});

test('V36: a trapezoidal prism through AB and C₁, which holds D₁, through AC and B₁; a trapezoidal pyramid’s diagonal section', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await solid(page, 'Призма');
  await entry(page, 'Тип основи').selectOption({ label: 'Трапеція' });
  await entry(page, 'Зміщення X').fill('0,5');
  await startBuilder(page);
  const choose = async (segment: string, edge: string, from: string) => {
    await clearBuilderConditions(page);
    await builderCondition(page, segment, 'Містить відрізок');
    await builderEdgePoint(page, edge, from, ['1', '0']);
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  };
  await choose('s:A-B', 'C-C1', 'C');
  let file = await exported(page);
  let v = verticesOf(file.shape, file.settings.longestDimensionMm);
  let plane = boxPlane(v as never, file.section);
  expectOn(plane.normal as Vec3, plane.offset, { A: v.A as Vec3, B: v.B as Vec3, C1: v.C1 as Vec3, D1: v.D1 as Vec3 });
  await choose('s:A-C', 'B-B1', 'B');
  file = await exported(page);
  plane = boxPlane(v as never, file.section);
  expectOn(plane.normal as Vec3, plane.offset, { A: v.A as Vec3, C: v.C as Vec3, B1: v.B1 as Vec3 });

  // The trapezoidal pyramid keeps its own section types (stage 4 leaves pyramids other than triangular ones as they were).
  await solid(page, 'Піраміда');
  await entry(page, 'Тип основи').selectOption({ label: 'Трапеція' });
  await entry(page, 'Зміщення X').fill('0,25');
  await cut(page, 'Через вершину піраміди');
  await entry(page, 'Слід на основі').selectOption({ label: 'Через діагональ' });
  file = await exported(page);
  v = verticesOf(file.shape, file.settings.longestDimensionMm);
  plane = boxPlane(v as never, file.section);
  const [p, q] = file.section.traceSegment as [string, string];
  expectOn(plane.normal as Vec3, plane.offset, { S: v.S as Vec3, [p]: v[p] as Vec3, [q]: v[q] as Vec3 });
  expect(errors).toEqual([]);
});

test('V37: a cone through its apex and the chord at half the radius from the centre, its inclination derived', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await solid(page, 'Конус');
  await cut(page, 'Через вершину');
  // Default cone: h = 2r, at 80 mm r = 40, h = 80, base centred at the origin in z = 0. The chord x = d = r/2: the plane rises
  // from it towards the apex, along −X (180°), at atan(h/d) to the base.
  const [r, h, d] = [40, 80, 20];
  const inclination = (Math.atan2(h, d) * 180) / Math.PI;
  await entry(page, 'Кут до площини основи').fill(typed(inclination));
  await entry(page, 'Напрям нахилу').fill(typed(180));
  const { section, settings } = await exported(page);
  expect(settings.bodyDimensions).toMatchObject({ baseRadiusMm: r, heightMm: h });
  expect(section).toMatchObject({ type: 'oblique-apex', inclinationDeg: parsed(typed(inclination)), directionDeg: 180 });
  const { n } = obliqueAxes(section.inclinationDeg, section.directionDeg);
  const apex: Vec3 = [0, 0, h];
  const offset = dot(n as Vec3, apex);
  const half = Math.sqrt(r * r - d * d);
  expectOn(n as Vec3, offset, { 'chord end 1': [d, half, 0], 'chord end 2': [d, -half, 0] });
  expect(errors).toEqual([]);
});

test('V38, V39: a parallelepiped perpendicular to AA₁ through its point at 1 : 3, and parallel to the lateral edges through points of AB and AD', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await solid(page, 'Паралелепіпед', { 'Сторона AD': '0,75', 'Кут BAD': '50', 'Зміщення X': '0,5', 'Зміщення Y': '0,25' });
  await startBuilder(page);
  // V38: perpendicular to AA₁ through the point at AM : MA₁ = 1 : 3, as a condition.
  await builderCondition(page, 's:A-A1', 'Перпендикулярна до нього');
  await builderEdgePoint(page, 'A-A1', 'A', ['1', '3']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  let file = await exported(page);
  const v = verticesOf(file.shape, file.settings.longestDimensionMm);
  const P = along(v.A as Vec3, v.A1 as Vec3, 1, 3);
  let measured = boxPlane(v as never, file.section);
  expectOn(measured.normal as Vec3, measured.offset, { P });
  const lateral = minus(v.A1 as Vec3, v.A as Vec3);
  expect(Math.abs(dot(measured.normal as Vec3, unit(lateral)))).toBeCloseTo(1, 9);

  // V39: through M on AB at 1 : 2 and N on AD at 1 : 3, parallel to the lateral edges: by the points themselves, and by the
  // trace's angle to AB in the base, computed and typed, with the position through M.
  await clearBuilderConditions(page);
  const M = along(v.A as Vec3, v.B as Vec3, 1, 2);
  const N = along(v.A as Vec3, v.D as Vec3, 1, 3);
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await builderEdgePoint(page, 'A-B', 'A', ['1', '2']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await builderEdgePoint(page, 'D-A', 'A', ['1', '3']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  file = await exported(page);
  measured = boxPlane(v as never, file.section);
  expectOn(measured.normal as Vec3, measured.offset, {
    M,
    N,
    'M + AA₁': [M[0] + lateral[0], M[1] + lateral[1], M[2] + lateral[2]],
  });
  // The trace's angle to AB in the base, counter-clockwise seen from above, typed into «Слід у грані під кутом до ребра».
  const ab = minus(v.B as Vec3, v.A as Vec3);
  const mn = minus(N, M);
  const angle = (((((Math.atan2(mn[1], mn[0]) - Math.atan2(ab[1], ab[0])) * 180) / Math.PI) % 180) + 180) % 180;
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await builderCondition(page, 'f:ABCD', 'Слід у грані під кутом до ребра');
  await page.locator('[data-condition]').last().getByRole('textbox', { name: 'Кут сліду до ребра, °' }).fill(typed(angle));
  await builderCondition(page, { label: 'Точка N (AN : NB = 1 : 2)' }, 'Площина проходить через точку');
  file = await exported(page);
  measured = boxPlane(v as never, file.section);
  expectOn(measured.normal as Vec3, measured.offset, {
    M,
    N,
    'M + AA₁': [M[0] + lateral[0], M[1] + lateral[1], M[2] + lateral[2]],
  });
  expect(errors).toEqual([]);
});

test('V40: a triangular pyramid parallel to SC and AB through the point of SA at AM : MS = 1 : 2', async ({ page }) => {
  const errors = collectErrors(page);
  await solid(page, 'Піраміда');
  await entry(page, 'Тип основи').selectOption({ label: 'Трикутник' });
  for (const [field, value] of Object.entries({
    'Сторона AC': '1,5',
    'Кут BAC': '70',
    'Зміщення X': '0,25',
    'Зміщення Y': '0,1',
  })) {
    await entry(page, field).fill(value);
  }
  // Since the triangular pyramid's builder (stage 3), the point is a condition, not a position computed and typed in;
  // tests/audit/evidence/coverage-derived-r2.spec.ts keeps the typed route of the r2 baseline.
  await startBuilder(page);
  await builderCondition(page, 's:C-S', 'Паралельна до нього');
  await builderCondition(page, 's:A-B', 'Паралельна до нього');
  await builderEdgePoint(page, 'S-A', 'A', ['1', '2']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  const file = await exported(page);
  const v = verticesOf(file.shape, file.settings.longestDimensionMm);
  const measured = boxPlane(v as never, file.section);
  const M = along(v.A as Vec3, v.S as Vec3, 1, 2);
  expectOn(measured.normal as Vec3, measured.offset, { M, 'BM : MS = 1 : 2': along(v.B as Vec3, v.S as Vec3, 1, 2) });
  expect(errors).toEqual([]);
});
