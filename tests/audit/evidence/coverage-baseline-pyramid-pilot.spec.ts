/**
 * The coverage audit's verification cases, V01–V34, referenced by tests/audit/baseline-a80b200.json. Each one builds a solid and
 * a section through the ordinary interface, downloads the parts' 3MF and checks the plane the file records: computed by the
 * engine from the exported specification, it must pass through the points the construction requires.
 */
import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { boxPlane, boxVertices } from '../../packages/engine/src/connectors/box.ts';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  builderEdgePoint,
  builderHelper,
  clearBuilderConditions,
  collectErrors,
  openAllSections,
  previewViewport,
  selectSolid,
  startBuilder,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
type Plane = { readonly normal: Vec3; readonly offset: number };
type Exported = {
  readonly objects: readonly string[];
  readonly section: Record<string, unknown> & { readonly type: string };
  readonly v: Record<string, Vec3>;
  readonly first: Plane | undefined;
  readonly second: Plane | undefined;
};

const entry = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const partsButton = (page: Page) => page.getByRole('button', { name: /^Завантажити частини/ });
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3) => Math.hypot(...a);
/** The point dividing PQ as PM : MQ = m : n. */
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;
const mid = (p: Vec3, q: Vec3) => along(p, q, 1, 1);
const mean = (...points: Vec3[]): Vec3 =>
  [0, 1, 2].map((i) => points.reduce((sum, point) => sum + (point[i] as number), 0) / points.length) as unknown as Vec3;
/** The foot of the perpendicular from P to the line QR. */
const foot = (p: Vec3, q: Vec3, r: Vec3): Vec3 => {
  const u = minus(r, q);
  const t = dot(minus(p, q), u) / dot(u, u);
  return along(q, r, t, 1 - t);
};

// Float32 meshes are not compared: the plane comes from the exported specification, in double precision.
const TOLERANCE_MM = 1e-6;

async function expectLoaded(page: Page): Promise<void> {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

/** The parts' file: its objects, closed meshes, the recorded section and the plane(s) the engine makes of it on that solid. */
async function exported(page: Page): Promise<Exported> {
  await expectLoaded(page);
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string).sourceModel;
  const { inclinationInput: _input, ratioReference: _reference, ...shape } = settings.shape;
  const section = settings.section;
  const boxLike = ['cube', 'cuboid', 'parallelepiped', 'prism', 'pyramid', 'tetrahedron'].includes(shape.kind);
  if (!boxLike) {
    return { objects: model.objects.map(({ name }) => name), section, v: {}, first: undefined, second: undefined };
  }
  const v = boxVertices(shape, { longestDimensionMm: settings.longestDimensionMm }) as unknown as Record<string, Vec3>;
  const first = boxPlane(v as never, section);
  const second =
    section.secondPositionPercent === undefined
      ? undefined
      : {
          normal: first.normal,
          offset: first.extent.min + (section.secondPositionPercent / 100) * (first.extent.max - first.extent.min),
        };
  return { objects: model.objects.map(({ name }) => name), section, v, first, second };
}

function expectOnPlane(plane: Plane | undefined, points: Record<string, Vec3>): void {
  if (plane === undefined) throw new Error('No plane.');
  for (const [name, point] of Object.entries(points)) {
    expect.soft(Math.abs(dot(plane.normal, point) - plane.offset), `${name} on the plane`).toBeLessThan(TOLERANCE_MM);
  }
}

/** The angle between the plane and the base plane z = 0, in degrees. */
const baseAngle = (plane: Plane | undefined) =>
  (Math.acos(Math.abs((plane?.normal[2] ?? Number.NaN) / length(plane?.normal ?? [0, 0, 1]))) * 180) / Math.PI;

/**
 * A solid chosen. Since the cube's section became its builder (cube-builder.spec.ts), "Куб" here is the rectangular parallelepiped
 * with every ratio 1 — the cube's geometry under the section modes these cases verify; tests/audit/evidence/ keeps the a80b200 text.
 */
async function solid(page: Page, label: string): Promise<void> {
  await page.goto('/');
  await selectSolid(page, label);
  await openAllSections(page);
}

async function fill(page: Page, fields: Record<string, string>): Promise<void> {
  for (const [label, value] of Object.entries(fields)) await entry(page, label).fill(value);
}

async function cut(page: Page, label: string): Promise<void> {
  await entry(page, 'Тип перерізу').selectOption({ label });
  await openAllSections(page);
}

/** Opens a construction's field by its button unless the list inside is shown already. */
async function opened(page: Page, button: RegExp, list: Locator): Promise<Locator> {
  if (!(await list.isVisible())) await page.getByRole('button', { name: button }).first().click();
  await expect(list).toBeVisible();
  return list;
}

/** A segment of a named list by its two ends, in whichever order the list names them. */
async function chooseSegment(list: Locator, [first, second]: readonly [string, string]): Promise<void> {
  const values = await list
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  const value = values.find((candidate) => candidate === `${first}-${second}` || candidate === `${second}-${first}`);
  if (value === undefined) throw new Error(`No ${first}${second} among ${values.join(', ')}`);
  await list.selectOption(value);
}

const shown = (vertex: string) => vertex.replace('1', '₁');

/**
 * A ratio typed into a construction's own two fields, found by their keys. With `from`, it is PM : MQ for M on an edge from P: the
 * fields are named by the edge's ends, such as «CM» and «MC₁», and the one starting at P takes m, whichever order they come in.
 */
async function ratio(page: Page, key: string, [m, n]: readonly [string, string], from?: string): Promise<void> {
  const radio = page.getByRole('radio', { name: 'За відношенням' }).filter({ visible: true }).first();
  await radio.check();
  const [first, second] = [page.locator(`#${key}RatioFirst`), page.locator(`#${key}RatioSecond`)];
  const name = await first.evaluate(
    (element) => (element as HTMLInputElement).labels?.[0]?.textContent?.trim() ?? element.getAttribute('aria-label') ?? '',
  );
  const swapped = from !== undefined && !name.startsWith(shown(from));
  await first.fill(swapped ? n : m);
  await second.fill(swapped ? m : n);
}

/** The angle of a plane through a segment to the face it is measured from, its field opened if it is not shown. */
async function angleTo(page: Page, face: string, degrees: string): Promise<void> {
  const field = entry(page, `Кут до ${face}`);
  if (!(await field.isVisible()))
    await page
      .getByRole('button', { name: /^Кут до/ })
      .first()
      .click();
  await field.fill(degrees);
}

const segmentList = (page: Page, kind: string) => page.locator(`#${kind}-through-point-segment-list`);
const pointList = (page: Page, kind: string) => page.locator(`#${kind}-through-point-point-list`);

/** The plane through a segment and the point M of an edge, by name; M at its ratio, or the midpoint. */
async function throughPoint(
  page: Page,
  kind: string,
  segment: readonly [string, string],
  edge: readonly [string, string],
  at?: readonly [string, string],
): Promise<void> {
  await entry(page, 'Спосіб').selectOption({ label: 'Через точку ребра' });
  await chooseSegment(await opened(page, /^(Відрізок|Ребро основи)/, segmentList(page, kind)), segment);
  await chooseSegment(await opened(page, /^Точка M/, pointList(page, kind)), edge);
  if (at === undefined) await page.getByRole('radio', { name: 'Середина' }).filter({ visible: true }).first().check();
  else await ratio(page, `${kind}Point`, at, edge[0]);
}

/** A plane parallel to a face, by name, at the ratio of its distances to the face and to the opposite side. */
async function parallelToFace(page: Page, kind: string, face: string, at: readonly [string, string]): Promise<void> {
  const faces = await opened(page, /^Грань/, page.locator(`#${kind}-face-construction-face-list`));
  await faces.selectOption(face);
  await page.getByRole('button', { name: /^Положення/ }).click();
  await ratio(page, `${kind}Face`, at);
}

test.describe.configure({ mode: 'parallel' });

test('V01–V03, V18: diagonal sections of a cube, an oblique parallelepiped and quadrilateral prisms; a cube’s second parallel plane', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  // V01: the cube, through AC: A, C, A₁, C₁.
  console.log('STEP V01: the cube, through AC: A, C, A\u2081, C\u2081.');
  await solid(page, 'Куб');
  await cut(page, 'Поздовжній');
  await entry(page, 'Слід на основі').selectOption({ label: 'Через діагональ' });
  let file = await exported(page);
  expect(file.section).toMatchObject({ type: 'longitudinal', trace: 'diagonal', through: true });
  expectOnPlane(file.first, { A: file.v.A as Vec3, C: file.v.C as Vec3, A1: file.v.A1 as Vec3, C1: file.v.C1 as Vec3 });
  // V18: a second plane parallel to it at 25 %: through the midpoint of AB or of BC, whichever side 0 % lies; three parts.
  console.log('STEP V18: a second plane parallel to it at 25');
  await page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }).click();
  await entry(page, 'Другий переріз: положення').fill('25');
  file = await exported(page);
  expect(file.objects.filter((name) => name.includes('part'))).toHaveLength(3);
  expectOnPlane(file.first, { A: file.v.A as Vec3, C1: file.v.C1 as Vec3 });
  const v = file.v as Record<string, Vec3>;
  const nearB = [mid(v.A as Vec3, v.B as Vec3), mid(v.C as Vec3, v.B as Vec3)];
  const nearD = [mid(v.A as Vec3, v.D as Vec3), mid(v.C as Vec3, v.D as Vec3)];
  const side =
    Math.abs(dot(file.second?.normal as Vec3, nearB[0] as Vec3) - (file.second?.offset as number)) < TOLERANCE_MM ? nearB : nearD;
  expectOnPlane(file.second, { 'midpoint of a base edge': side[0] as Vec3, 'midpoint of the adjacent edge': side[1] as Vec3 });

  // V02: an oblique parallelepiped, b = 0,75·AB, ∠BAD = 50°, the top moved by (0,5; 0,25)·AB: AC, then BD.
  console.log('STEP V02: an oblique parallelepiped, b = 0,75');
  await solid(page, 'Паралелепіпед');
  await fill(page, { 'Сторона AD': '0,75', 'Кут BAD': '50', 'Зміщення X': '0,5', 'Зміщення Y': '0,25' });
  await cut(page, 'Поздовжній');
  await entry(page, 'Слід на основі').selectOption({ label: 'Через діагональ' });
  file = await exported(page);
  expectOnPlane(file.first, { A: file.v.A as Vec3, C: file.v.C as Vec3, A1: file.v.A1 as Vec3, C1: file.v.C1 as Vec3 });
  await (await opened(page, /^Діагональ/, page.locator('#parallelepiped-diagonal-list'))).selectOption('B-D');
  file = await exported(page);
  expectOnPlane(file.first, { B: file.v.B as Vec3, D: file.v.D as Vec3, B1: file.v.B1 as Vec3, D1: file.v.D1 as Vec3 });

  // V03: a square prism, and an oblique trapezoidal prism, through AC.
  console.log('STEP V03: a square prism, and an oblique trap');
  for (const base of ['square', 'trapezoid'] as const) {
    await solid(page, 'Призма');
    if (base === 'square') await entry(page, 'Багатокутник').selectOption({ label: 'Квадрат' });
    else {
      await entry(page, 'Тип основи').selectOption({ label: 'Трапеція' });
      await fill(page, { 'Зміщення X': '0,5' });
    }
    await cut(page, 'Поздовжній');
    await entry(page, 'Слід на основі').selectOption({ label: 'Через діагональ' });
    file = await exported(page);
    expectOnPlane(file.first, { A: file.v.A as Vec3, C: file.v.C as Vec3, A1: file.v.A1 as Vec3, C1: file.v.C1 as Vec3 });
  }
  expect(errors).toEqual([]);
});

test('V04: regular pentagonal and hexagonal prisms, their short and long diagonals', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  for (const [polygon, ends] of [
    ['Правильний п’ятикутник', ['A', 'C']],
    ['Правильний шестикутник', ['A', 'C']],
    ['Правильний шестикутник', ['A', 'D']],
  ] as const) {
    await solid(page, 'Призма');
    await entry(page, 'Багатокутник').selectOption({ label: polygon });
    await cut(page, 'Поздовжній');
    await entry(page, 'Слід на основі').selectOption({ label: 'Через діагональ' });
    await (await opened(page, /^Діагональ/, page.locator('#prism-diagonal-list'))).selectOption(`${ends[0]}-${ends[1]}`);
    const file = await exported(page);
    const [p, q] = ends;
    expectOnPlane(file.first, {
      [p]: file.v[p] as Vec3,
      [q]: file.v[q] as Vec3,
      [`${p}1`]: file.v[`${p}1`] as Vec3,
      [`${q}1`]: file.v[`${q}1`] as Vec3,
    });
  }
  expect(errors).toEqual([]);
});

/** A scalene triangular prism, AC = 1,5·AB, ∠BAC = 70°, leaning by 0,5·AB along X. */
async function trianglePrism(page: Page): Promise<void> {
  await solid(page, 'Призма');
  await entry(page, 'Тип основи').selectOption({ label: 'Трикутник' });
  await fill(page, { 'Сторона AC': '1,5', 'Кут BAC': '70', 'Зміщення X': '0,5' });
}

test('V05–V07, V09, V10: a scalene oblique triangular prism through AB at 30°, along its base lines, through AB and a point, perpendicular to its lateral edges, parallel to faces', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  // V05: through AB at 30° to ABC.
  console.log('STEP V05: through AB at 30\u00b0 to ABC.');
  await trianglePrism(page);
  await cut(page, 'Через ребро або діагональ');
  await entry(page, 'Спосіб').selectOption({ label: 'За кутом' });
  await angleTo(page, 'ABC', '30');
  let file = await exported(page);
  expectOnPlane(file.first, { A: file.v.A as Vec3, B: file.v.B as Vec3 });
  expect(baseAngle(file.first)).toBeCloseTo(30, 9);

  // V06: longitudinal through the altitude, the median and the bisector from A, and the midline parallel to BC.
  console.log('STEP V06: longitudinal through the altitude, ');
  await cut(page, 'Поздовжній');
  const trace = async (label: string, value: string) => {
    await entry(page, 'Слід на основі').selectOption({ label });
    await (await opened(page, /^(З вершини|Паралельно стороні)/, page.locator('#prism-trace-list'))).selectOption(value);
    return exported(page);
  };
  file = await trace('Через висоту основи', 'A');
  const [A, B, C] = [file.v.A as Vec3, file.v.B as Vec3, file.v.C as Vec3];
  expect(file.section).toMatchObject({ trace: 'height', traceVertex: 'A', through: true });
  expectOnPlane(file.first, { A, A1: file.v.A1 as Vec3, 'foot of the altitude on BC': foot(A, B, C) });
  file = await trace('Через медіану', 'A');
  expectOnPlane(file.first, { A, A1: file.v.A1 as Vec3, 'midpoint of BC': mid(B, C) });
  file = await trace('Через бісектрису', 'A');
  // The bisector meets BC at BL : LC = AB : AC.
  expectOnPlane(file.first, { A, 'bisector’s foot': along(B, C, length(minus(B, A)), length(minus(C, A))) });
  file = await trace('Через середню лінію', 'B-C');
  expectOnPlane(file.first, {
    'midpoint of AB': mid(A, B),
    'midpoint of AC': mid(A, C),
    'midpoint of A₁B₁': mid(file.v.A1 as Vec3, file.v.B1 as Vec3),
  });

  // V07: through AB and M on CC₁: the midpoint, C₁ itself (1 : 0) and CM : MC₁ = 1 : 2.
  console.log('STEP V07: through AB and M on CC\u2081: the midpoi');
  await cut(page, 'Через ребро або діагональ');
  for (const at of [undefined, ['1', '0'], ['1', '2']] as const) {
    await throughPoint(page, 'prism', ['A', 'B'], ['C', 'C1'], at);
    file = await exported(page);
    const [m, n] = at === undefined ? [1, 1] : [Number(at[0]), Number(at[1])];
    expectOnPlane(file.first, { A, B, M: along(file.v.C as Vec3, file.v.C1 as Vec3, m, n) });
  }

  // V09: perpendicular to the lateral edges.
  console.log('STEP V09: perpendicular to the lateral edges.');
  await cut(page, 'Похилий');
  await (await opened(page, /^Перпендикулярно до/, page.locator('#prism-normal-list'))).selectOption('A-A1');
  file = await exported(page);
  expect(length(cross(file.first?.normal as Vec3, minus(file.v.A1 as Vec3, file.v.A as Vec3)))).toBeLessThan(
    1e-9 * length(minus(file.v.A1 as Vec3, file.v.A as Vec3)),
  );

  // V10: parallel to the bases at 1 : 2 from ABC, and to ABB₁A₁ halfway to C.
  console.log('STEP V10: parallel to the bases at 1 : 2 from');
  await cut(page, 'Паралельно грані');
  await parallelToFace(page, 'prism', 'ABC', ['1', '2']);
  file = await exported(page);
  expectOnPlane(file.first, {
    'AM : MA₁ = 1 : 2': along(file.v.A as Vec3, file.v.A1 as Vec3, 1, 2),
    'CM : MC₁ = 1 : 2': along(file.v.C as Vec3, file.v.C1 as Vec3, 1, 2),
  });
  await parallelToFace(page, 'prism', 'ABB1A1', ['1', '1']);
  file = await exported(page);
  expectOnPlane(file.first, {
    'midpoint of AC': mid(A, C),
    'midpoint of BC': mid(B, C),
    'midpoint of A₁C₁': mid(file.v.A1 as Vec3, file.v.C1 as Vec3),
  });
  expect(errors).toEqual([]);
});

test('V08: a square prism through the base diagonal AC and B₁, and through AB and C₁, which holds D₁', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await solid(page, 'Призма');
  await entry(page, 'Багатокутник').selectOption({ label: 'Квадрат' });
  await cut(page, 'Через ребро або діагональ');
  await throughPoint(page, 'prism', ['A', 'C'], ['B', 'B1'], ['1', '0']);
  let file = await exported(page);
  expectOnPlane(file.first, { A: file.v.A as Vec3, C: file.v.C as Vec3, B1: file.v.B1 as Vec3 });
  await throughPoint(page, 'prism', ['A', 'B'], ['C', 'C1'], ['1', '0']);
  file = await exported(page);
  expectOnPlane(file.first, { A: file.v.A as Vec3, B: file.v.B as Vec3, C1: file.v.C1 as Vec3, D1: file.v.D1 as Vec3 });
  expect(errors).toEqual([]);
});

/** The oblique parallelepiped of V02. */
async function obliqueParallelepiped(page: Page): Promise<void> {
  await solid(page, 'Паралелепіпед');
  await fill(page, { 'Сторона AD': '0,75', 'Кут BAD': '50', 'Зміщення X': '0,5', 'Зміщення Y': '0,25' });
}

test('V11–V15: an oblique parallelepiped through a vertex and the opposite diagonal, a diagonal and a point, an edge and a point; parallel to faces and to a diagonal section', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await obliqueParallelepiped(page);
  await cut(page, 'Через ребро або діагональ');
  // V11: A and the opposite diagonal B₁D₁ of the other base, A as M at the end of AA₁ (0 : 1).
  console.log('STEP V11: A and the opposite diagonal B\u2081D\u2081 of');
  await throughPoint(page, 'parallelepiped', ['B1', 'D1'], ['A', 'A1'], ['0', '1']);
  let file = await exported(page);
  const v = file.v as Record<string, Vec3>;
  expectOnPlane(file.first, { A: v.A as Vec3, B1: v.B1 as Vec3, D1: v.D1 as Vec3 });
  // V12: the base diagonal BD and M on the opposite lateral edge AA₁ at 1 : 2, then CC₁'s midpoint.
  console.log('STEP V12: the base diagonal BD and M on the o');
  await throughPoint(page, 'parallelepiped', ['B', 'D'], ['A', 'A1'], ['1', '2']);
  file = await exported(page);
  expectOnPlane(file.first, { B: v.B as Vec3, D: v.D as Vec3, M: along(v.A as Vec3, v.A1 as Vec3, 1, 2) });
  await throughPoint(page, 'parallelepiped', ['B', 'D'], ['C', 'C1']);
  file = await exported(page);
  expectOnPlane(file.first, { B: v.B as Vec3, D: v.D as Vec3, 'midpoint of CC₁': mid(v.C as Vec3, v.C1 as Vec3) });
  // V13: the base edge AB and M on the opposite lateral edge CC₁ at 1 : 3; the section also holds DD₁'s point at 1 : 3.
  console.log('STEP V13: the base edge AB and M on the oppos');
  await throughPoint(page, 'parallelepiped', ['A', 'B'], ['C', 'C1'], ['1', '3']);
  file = await exported(page);
  expectOnPlane(file.first, {
    A: v.A as Vec3,
    B: v.B as Vec3,
    M: along(v.C as Vec3, v.C1 as Vec3, 1, 3),
    N: along(v.D as Vec3, v.D1 as Vec3, 1, 3),
  });

  // V14: parallel to the bases at 2 : 3, and to ABB₁A₁ through the point of AD at 1 : 3.
  console.log('STEP V14: parallel to the bases at 2 : 3, and');
  await cut(page, 'Паралельно грані');
  await parallelToFace(page, 'parallelepiped', 'ABCD', ['2', '3']);
  file = await exported(page);
  expectOnPlane(file.first, {
    'AM : MA₁ = 2 : 3': along(v.A as Vec3, v.A1 as Vec3, 2, 3),
    'CM : MC₁ = 2 : 3': along(v.C as Vec3, v.C1 as Vec3, 2, 3),
  });
  await parallelToFace(page, 'parallelepiped', 'ABB1A1', ['1', '3']);
  file = await exported(page);
  expectOnPlane(file.first, {
    'AM : MD = 1 : 3': along(v.A as Vec3, v.D as Vec3, 1, 3),
    'BM : MC = 1 : 3': along(v.B as Vec3, v.C as Vec3, 1, 3),
  });

  // V15: parallel to the diagonal section through BD, moved to 25 %: A at 0 %, B and D at 50 %, so through the midpoint of AB
  console.log('STEP V15: parallel to the diagonal section th');
  // or, measured from C, of CB; position = 50·t % for the point at t of AB from A.
  await cut(page, 'Поздовжній');
  await entry(page, 'Слід на основі').selectOption({ label: 'Через діагональ' });
  await (await opened(page, /^Діагональ/, page.locator('#parallelepiped-diagonal-list'))).selectOption('B-D');
  await entry(page, 'Положення').fill('25');
  file = await exported(page);
  expect(file.section).toMatchObject({ trace: 'diagonal', positionPercent: 25 });
  expect(file.section.through).not.toBe(true);
  const plane = file.first as Plane;
  const onPlane = (point: Vec3) => Math.abs(dot(plane.normal, point) - plane.offset) < TOLERANCE_MM;
  const ab = mid(v.A as Vec3, v.B as Vec3);
  const cb = mid(v.C as Vec3, v.B as Vec3);
  expect(onPlane(ab) || onPlane(cb)).toBe(true);
  expectOnPlane(
    plane,
    onPlane(ab)
      ? { 'midpoint of AB': ab, 'midpoint of AD': mid(v.A as Vec3, v.D as Vec3) }
      : { 'midpoint of CB': cb, 'midpoint of CD': mid(v.C as Vec3, v.D as Vec3) },
  );
  expect(errors).toEqual([]);
});

test('V16, V17, V19, V31, V32: a cube through BD and the midpoint of A₁B₁, through CD₁ and the midpoint of AB; parallel to ABC₁D₁; three midpoints at A; free angles; parallel to ABCD at 1 : 2', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await solid(page, 'Куб');
  await cut(page, 'Через ребро або діагональ');
  // V16: BD and the midpoint of A₁B₁ hold the midpoint of A₁D₁ and the centre of ABCD.
  console.log('STEP V16: BD and the midpoint of A\u2081B\u2081 hold th');
  await throughPoint(page, 'cuboid', ['B', 'D'], ['A1', 'B1']);
  let file = await exported(page);
  const v = file.v as Record<string, Vec3>;
  expectOnPlane(file.first, {
    'midpoint of A₁B₁': mid(v.A1 as Vec3, v.B1 as Vec3),
    'midpoint of A₁D₁': mid(v.A1 as Vec3, v.D1 as Vec3),
    'centre of ABCD': mean(v.A as Vec3, v.B as Vec3, v.C as Vec3, v.D as Vec3),
  });
  // CD₁ and the midpoint of AB hold the midpoint of AA₁ and the centre of DCC₁D₁.
  await throughPoint(page, 'cuboid', ['C', 'D1'], ['A', 'B']);
  file = await exported(page);
  expectOnPlane(file.first, {
    'midpoint of AB': mid(v.A as Vec3, v.B as Vec3),
    'midpoint of AA₁': mid(v.A as Vec3, v.A1 as Vec3),
    'centre of DCC₁D₁': mean(v.D as Vec3, v.C as Vec3, v.C1 as Vec3, v.D1 as Vec3),
  });

  // V17: perpendicular to A₁D, which is perpendicular to the plane ABC₁D₁, at 25 %: parallel to ABC₁D₁ through a lateral edge's
  console.log('STEP V17: perpendicular to A\u2081D, which is perp');
  // midpoint, AA₁'s or CC₁'s depending on which side 0 % lies.
  await cut(page, 'Похилий');
  const normals = await opened(page, /^Перпендикулярно до/, page.locator('#cuboid-normal-list'));
  await chooseSegment(normals, ['A1', 'D']);
  await entry(page, 'Положення').fill('25');
  file = await exported(page);
  const plane = file.first as Plane;
  for (const [p, q] of [
    ['A', 'B'],
    ['A', 'D1'],
  ] as const) {
    expect(Math.abs(dot(plane.normal, minus(v[q] as Vec3, v[p] as Vec3)))).toBeLessThan(TOLERANCE_MM);
  }
  const aa1 = mid(v.A as Vec3, v.A1 as Vec3);
  const cc1 = mid(v.C as Vec3, v.C1 as Vec3);
  expect([aa1, cc1].some((point) => Math.abs(dot(plane.normal, point) - plane.offset) < TOLERANCE_MM)).toBe(true);

  // V19: perpendicular to the body diagonal AC₁ at 1/6 of the way: through the midpoints of AB, AD and AA₁ (16,6666666667 %).
  console.log('STEP V19: perpendicular to the body diagonal ');
  await chooseSegment(await opened(page, /^Перпендикулярно до/, page.locator('#cuboid-normal-list')), ['A', 'C1']);
  await entry(page, 'Положення').fill('16,6666666667');
  file = await exported(page);
  const atA = {
    'midpoint of AB': mid(v.A as Vec3, v.B as Vec3),
    'midpoint of AD': mid(v.A as Vec3, v.D as Vec3),
    'midpoint of AA₁': aa1,
  };
  const nearA = Object.values(atA).every(
    (point) => Math.abs(dot(file.first?.normal as Vec3, point) - (file.first?.offset as number)) < 1e-6,
  );
  if (!nearA) {
    await entry(page, 'Положення').fill('83,3333333333');
    file = await exported(page);
  }
  for (const [name, point] of Object.entries(atA)) {
    expect.soft(Math.abs(dot(file.first?.normal as Vec3, point) - (file.first?.offset as number)), name).toBeLessThan(1e-6);
  }

  // V31: any plane by its angles: 30° to the base, rising along 45°, at 50 %.
  console.log('STEP V31: any plane by its angles: 30\u00b0 to the');
  await page.getByRole('button', { name: 'Змінити нахил', exact: true }).click();
  await fill(page, { 'Кут до площини основи': '30', 'Напрям нахилу': '45', Положення: '50' });
  file = await exported(page);
  expect(file.section).toMatchObject({ type: 'inclined', inclinationDeg: 30, directionDeg: 45, positionPercent: 50 });
  expect(baseAngle(file.first)).toBeCloseTo(30, 9);

  // V32: parallel to ABCD at 1 : 2 from it: z = a/3.
  console.log('STEP V32: parallel to ABCD at 1 : 2 from it: ');
  await cut(page, 'Паралельно грані');
  await parallelToFace(page, 'cuboid', 'ABCD', ['1', '2']);
  file = await exported(page);
  expectOnPlane(file.first, {
    'AM : MA₁ = 1 : 2': along(v.A as Vec3, v.A1 as Vec3, 1, 2),
    'CM : MC₁ = 1 : 2': along(v.C as Vec3, v.C1 as Vec3, 1, 2),
  });
  expect(errors).toEqual([]);
});

test('V33: a cube through AC at 45° to ABCD in both positions, and through AB and the midpoint of CC₁, which holds that of DD₁', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await solid(page, 'Куб');
  await cut(page, 'Через ребро або діагональ');
  await entry(page, 'Спосіб').selectOption({ label: 'За кутом' });
  await chooseSegment(await opened(page, /^Відрізок/, segmentList(page, 'cuboid')), ['A', 'C']);
  await angleTo(page, 'ABCD', '45');
  const one = await exported(page);
  const v = one.v as Record<string, Vec3>;
  expectOnPlane(one.first, { A: v.A as Vec3, C: v.C as Vec3 });
  expect(baseAngle(one.first)).toBeCloseTo(45, 9);
  await page.getByRole('button', { name: 'Інше положення перерізу', exact: true }).click();
  const other = await exported(page);
  expectOnPlane(other.first, { A: v.A as Vec3, C: v.C as Vec3 });
  expect(baseAngle(other.first)).toBeCloseTo(45, 9);
  // Distinct planes: their normals are not parallel.
  expect(length(cross(one.first?.normal as Vec3, other.first?.normal as Vec3))).toBeGreaterThan(0.5);
  await throughPoint(page, 'cuboid', ['A', 'B'], ['C', 'C1']);
  const file = await exported(page);
  expectOnPlane(file.first, {
    A: v.A as Vec3,
    B: v.B as Vec3,
    'midpoint of CC₁': mid(v.C as Vec3, v.C1 as Vec3),
    'midpoint of DD₁': mid(v.D as Vec3, v.D1 as Vec3),
  });
  expect(errors).toEqual([]);
});

/** A scalene triangular pyramid, AC = 1,5·AB, ∠BAC = 70°, its apex moved by (0,25; 0,1)·AB from the centroid. */
async function trianglePyramid(page: Page): Promise<void> {
  await solid(page, 'Піраміда');
  await entry(page, 'Тип основи').selectOption({ label: 'Трикутник' });
  await fill(page, { 'Сторона AC': '1,5', 'Кут BAC': '70', 'Зміщення X': '0,25', 'Зміщення Y': '0,1' });
}

test('V20–V25: a scalene oblique triangular pyramid through its apex and base lines, a lateral edge and a point, a base edge and a point; parallel to faces and to two skew edges', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await trianglePyramid(page);
  // Since stage 3 every construction here goes through the pyramid's builder; the a80b200 menus are kept in tests/audit/evidence.
  await startBuilder(page);
  const containing = async (element: string | { label: string }) => {
    await clearBuilderConditions(page);
    await builderCondition(page, 'v:S', 'Площина проходить через точку');
    await builderCondition(page, element, 'Містить відрізок');
    return exported(page);
  };
  // V20: the height SH and the lateral edge SA, H the actual foot under S.
  await page.getByRole('button', { name: 'Висота піраміди', exact: true }).click();
  await containing('s:A-S');
  await builderCondition(page, { label: 'Точка H (основа висоти піраміди)' }, 'Площина проходить через точку');
  let file = await exported(page);
  const v = file.v as Record<string, Vec3>;
  const [S, A, B, C] = [v.S as Vec3, v.A as Vec3, v.B as Vec3, v.C as Vec3];
  expectOnPlane(file.first, { S, A, H: [S[0], S[1], 0] });
  // V21: the median, the altitude and the bisector from A, and the midline parallel to BC.
  await builderHelper(page, 'Медіана', 'ABC', 'A');
  // The feet are named in turn, M, N, P, then K and L for the midline's ends; H stays the height's.
  file = await containing({ label: 'Медіана AM трикутника ABC' });
  expectOnPlane(file.first, { S, A, 'midpoint of BC': mid(B, C) });
  await builderHelper(page, 'Висота грані', 'ABC', 'A');
  file = await containing({ label: 'Висота AN трикутника ABC' });
  expectOnPlane(file.first, { S, A, 'foot of the altitude on BC': foot(A, B, C) });
  await builderHelper(page, 'Бісектриса', 'ABC', 'A');
  file = await containing({ label: 'Бісектриса AP трикутника ABC' });
  expectOnPlane(file.first, { S, A, 'bisector’s foot': along(B, C, length(minus(B, A)), length(minus(C, A))) });
  await builderHelper(page, 'Середня лінія', 'ABC', 'B-C');
  file = await containing({ label: 'Середня лінія KL трикутника ABC, ∥ BC' });
  expectOnPlane(file.first, { S, 'midpoint of AB': mid(A, B), 'midpoint of AC': mid(A, C) });
  // V22: the lateral edge SA and Q on BC at BQ : QC = 1 : 2.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-S', 'Містить відрізок');
  await builderEdgePoint(page, 'B-C', 'B', ['1', '2']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  file = await exported(page);
  expectOnPlane(file.first, { S, A, M: along(B, C, 1, 2) });

  // V23: the base edge BC and a point of SA at SR : RA = 2 : 1, and the midpoint.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:B-C', 'Містить відрізок');
  await builderEdgePoint(page, 'S-A', 'S', ['2', '1']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  file = await exported(page);
  expectOnPlane(file.first, { B, C, M: along(S, A, 2, 1) });
  await clearBuilderConditions(page);
  await builderCondition(page, 's:B-C', 'Містить відрізок');
  await builderEdgePoint(page, 'S-A', 'A');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  file = await exported(page);
  expectOnPlane(file.first, { B, C, 'midpoint of SA': mid(S, A) });

  // V24: parallel to ABC through AM : MS = 1 : 2, and to SAB through the midpoint of CS.
  await clearBuilderConditions(page);
  await builderCondition(page, 'f:ABC', 'Паралельна грані');
  await builderEdgePoint(page, 'S-A', 'A', ['1', '2']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  file = await exported(page);
  expectOnPlane(file.first, {
    'AM : MS = 1 : 2': along(A, S, 1, 2),
    'BM : MS = 1 : 2': along(B, S, 1, 2),
    'CM : MS = 1 : 2': along(C, S, 1, 2),
  });
  await clearBuilderConditions(page);
  await builderCondition(page, 'f:SAB', 'Паралельна грані');
  await entry(page, 'Положення').fill('50');
  file = await exported(page);
  expectOnPlane(file.first, { 'midpoint of CA': mid(C, A), 'midpoint of CB': mid(C, B), 'midpoint of CS': mid(C, S) });

  // V25: parallel to the skew edges SC and AB at 50 %: through the midpoints of SA, SB, CA, CB; then through the height's foot.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:C-S', 'Паралельна до нього');
  await builderCondition(page, 's:A-B', 'Паралельна до нього');
  await entry(page, 'Положення').fill('50');
  file = await exported(page);
  expectOnPlane(file.first, {
    'midpoint of SA': mid(S, A),
    'midpoint of SB': mid(S, B),
    'midpoint of CA': mid(C, A),
    'midpoint of CB': mid(C, B),
  });
  await builderCondition(page, { label: 'Точка H (основа висоти піраміди)' }, 'Площина проходить через точку');
  file = await exported(page);
  expectOnPlane(file.first, { H: [S[0], S[1], 0] });
  expect(errors).toEqual([]);
});

test('V26, V27: diagonal sections of square, parallelogram and hexagonal pyramids; planes parallel to a square pyramid’s base, two at once', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  for (const [base, ends] of [
    ['Квадрат', ['A', 'C']],
    ['Паралелограм', ['B', 'D']],
    ['Правильний шестикутник', ['A', 'D']],
  ] as const) {
    await solid(page, 'Піраміда');
    if (base === 'Паралелограм') await entry(page, 'Тип основи').selectOption({ label: base });
    else await entry(page, 'Багатокутник').selectOption({ label: base });
    await fill(page, { 'Зміщення X': '0,25' });
    await cut(page, 'Через вершину піраміди');
    await entry(page, 'Слід на основі').selectOption({ label: 'Через діагональ' });
    await (await opened(page, /^Діагональ/, page.locator('#pyramid-diagonal-list'))).selectOption(`${ends[0]}-${ends[1]}`);
    const file = await exported(page);
    expectOnPlane(file.first, { S: file.v.S as Vec3, [ends[0]]: file.v[ends[0]] as Vec3, [ends[1]]: file.v[ends[1]] as Vec3 });
  }
  // V27: a square pyramid parallel to its base at 1 : 1 and a second plane at 1 : 3.
  console.log('STEP V27: a square pyramid parallel to its ba');
  await solid(page, 'Піраміда');
  await entry(page, 'Багатокутник').selectOption({ label: 'Квадрат' });
  await cut(page, 'Паралельно грані');
  await parallelToFace(page, 'pyramid', 'ABCD', ['1', '1']);
  await page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }).click();
  await page.getByRole('button', { name: /^Другий переріз/ }).click();
  await ratio(page, 'pyramidSecond', ['1', '3']);
  const file = await exported(page);
  const v = file.v as Record<string, Vec3>;
  expect(file.objects.filter((name) => name.includes('part'))).toHaveLength(3);
  expectOnPlane(file.first, { 'midpoint of SA': mid(v.A as Vec3, v.S as Vec3), 'midpoint of SC': mid(v.C as Vec3, v.S as Vec3) });
  expectOnPlane(file.second, { 'AM : MS = 1 : 3': along(v.A as Vec3, v.S as Vec3, 1, 3) });
  expect(errors).toEqual([]);
});

test('V28–V30: a cylinder, a cone and a ball by their own controls', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  const round = async (section: string, fields: Record<string, string>, expected: Record<string, unknown>) => {
    await cut(page, section);
    await fill(page, fields);
    const file = await exported(page);
    expect(file.section).toMatchObject(expected);
    return file;
  };
  // V28: the axial section, a plane parallel to the axis at half the radius, one parallel to the bases, and three planes
  console.log('STEP V28: the axial section, a plane parallel');
  // through generatrices, two of them through one generatrix at 60° to each other.
  await solid(page, 'Циліндр');
  await round('Вертикальний', { 'Зміщення від осі': '0' }, { type: 'vertical', offsetPercent: 0 });
  await round('Вертикальний', { 'Зміщення від осі': '50' }, { type: 'vertical', offsetPercent: 50 });
  await round('Паралельно основам', { 'Від нижньої основи': '30' }, { type: 'parallel-to-bases', positionPercent: 30 });
  await cut(page, 'Через спільну твірну');
  const linked = await exported(page);
  expect(linked.section).toMatchObject({ type: 'shared-generatrix', dihedralDeg: 60 });
  // V29: a cone's axial section, a plane parallel to its base, and one through its apex at 75° to the base (h = 2r needs more than atan 2 ≈ 63,4°).
  await solid(page, 'Конус');
  await round('Вертикальний', { 'Зміщення від осі': '0' }, { type: 'vertical', offsetPercent: 0 });
  await round('Паралельно основі', { 'Від основи': '40' }, { type: 'parallel-to-bases', positionPercent: 40 });
  await round('Через вершину', { 'Кут до площини основи': '75' }, { type: 'oblique-apex', inclinationDeg: 75 });
  // V30: a ball cut at 30 % of the radius from its centre, then also at −40 %.
  console.log('STEP V30: a ball cut at 30 % of the radius fr');
  await solid(page, 'Куля');
  await round('Горизонтальний', { 'Зміщення від центра': '30' }, { type: 'horizontal', offsetPercent: 30 });
  await page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }).click();
  await fill(page, { 'Другий переріз: зміщення від центра': '-40' });
  const two = await exported(page);
  expect(two.section).toMatchObject({ type: 'horizontal', secondOffsetPercent: -40 });
  expect(two.objects.filter((name) => name.includes('part'))).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('V34: what the interface does not offer: lines between arbitrary points, a pyramid’s non-base lines, a perpendicular plane through a chosen point, a pair of skew edges outside the triangular pyramid', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const values = (list: Locator) =>
    list.locator('option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value).filter(Boolean));
  const isVertexPair = (value: string) => /^[A-HS]1?-[A-HS]1?$/.test(value);
  // A triangular prism's plane through a line: only its edges and face diagonals, segments between two vertices.
  await trianglePrism(page);
  await cut(page, 'Через ребро або діагональ');
  await entry(page, 'Спосіб').selectOption({ label: 'Через точку ребра' });
  const prismLines = await values(await opened(page, /^Відрізок/, segmentList(page, 'prism')));
  expect(prismLines).toHaveLength(15);
  expect(prismLines.every(isVertexPair)).toBe(true);
  // M lies on an edge only: the point list names edges, no point of a face.
  expect((await values(await opened(page, /^Точка M/, pointList(page, 'prism')))).every(isVertexPair)).toBe(true);
  // Perpendicular to a segment: the plane's position is a percentage only; there is no field for a point it passes through.
  await cut(page, 'Похилий');
  await (await opened(page, /^Перпендикулярно до/, page.locator('#prism-normal-list'))).selectOption('A-B');
  await expect(entry(page, 'Положення')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Точка/ })).toHaveCount(0);
  await expect(page.locator('#prism-pair-list')).toHaveCount(0);
  // A triangular pyramid's builder: its segments are its six edges, between two vertices; the lines it adds are the helpers' own,
  // made from named elements, never a line between two arbitrary points.
  await trianglePyramid(page);
  await startBuilder(page);
  const segments = (await values(page.locator('#pyramid-builder-element-list'))).filter((value) => value.startsWith('s:'));
  expect(segments).toEqual(['s:A-B', 's:A-C', 's:A-S', 's:B-C', 's:B-S', 's:C-S']);
  // A square pyramid has no pair of skew edges to be parallel to.
  await solid(page, 'Піраміда');
  await entry(page, 'Багатокутник').selectOption({ label: 'Квадрат' });
  await cut(page, 'Похилий');
  await expect(page.locator('#pyramid-pair-list')).toHaveCount(0);
  // A right cylinder's own sections: no separate mode parallel to its axis besides the vertical one.
  await solid(page, 'Циліндр');
  expect(await entry(page, 'Тип перерізу').locator('option').allTextContents()).toEqual([
    'Без перерізу',
    'Паралельно основам',
    'Вертикальний',
    'Похилий',
    'Через спільну твірну',
  ]);
  expect(errors).toEqual([]);
});
