/**
 * The section builder on triangular pyramids and the regular tetrahedron, through ordinary interactions: helpers made from the
 * common catalog (median, altitude and bisector of a face, midline, the pyramid's height), elements chosen on the model or from
 * the list, conditions added and removed, and the parts downloaded. Every case checks the exported specification with the
 * engine's own plane on the solid at the export's scale, and the exported parts as meshes: closed, as many as the planes make,
 * their volumes adding up to the pyramid's.
 *
 * Tolerance: the builder passes its planes as exact doubles; the engine's plane holds the required points within roundoff of an
 * 80 mm solid, far below 1e-6 mm. Volumes come from Float32 meshes: within a thousandth of the whole.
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
  openAllSections,
  openSection,
  openSectionScreen,
  previewViewport,
  shapeSelect,
  shown,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const TOLERANCE_MM = 1e-6;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3) => Math.hypot(...a);
/** The point dividing PQ as PM : MQ = m : n. */
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;
const mid = (p: Vec3, q: Vec3) => along(p, q, 1, 1);
/** The foot of the perpendicular from P to the line QR, wherever on the line it falls. */
const foot = (p: Vec3, q: Vec3, r: Vec3): Vec3 => {
  const u = minus(r, q);
  const t = dot(minus(p, q), u) / dot(u, u);
  return [q[0] + t * u[0], q[1] + t * u[1], q[2] + t * u[2]];
};
const triangleArea = (a: Vec3, b: Vec3, c: Vec3) => length(cross(minus(b, a), minus(c, a))) / 2;
const polygonArea = (corners: readonly Vec3[]) =>
  corners
    .slice(1, -1)
    .reduce((sum, corner, index) => sum + triangleArea(corners[0] as Vec3, corner, corners[index + 2] as Vec3), 0);

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));

/** The regular tetrahedron, or a scalene triangular pyramid AC = 1,5·AB, ∠BAC = 70° with its apex moved off the centroid. */
async function solid(page: Page, kind: 'tetrahedron' | 'scalene' | 'obtuse', apex: readonly [string, string] = ['0,25', '0,1']) {
  await page.goto('/');
  if (kind === 'tetrahedron') {
    await shapeSelect(page).selectOption({ label: 'Правильний тетраедр' });
  } else {
    await shapeSelect(page).selectOption({ label: 'Піраміда' });
    await openAllSections(page);
    await (await entry(page, 'Тип основи')).selectOption({ label: 'Трикутник' });
    await (await entry(page, 'Сторона AC')).fill(kind === 'obtuse' ? '1' : '1,5');
    await (await entry(page, 'Кут BAC')).fill(kind === 'obtuse' ? '120' : '70');
    await (await entry(page, 'Зміщення X')).fill(apex[0]);
    await (await entry(page, 'Зміщення Y')).fill(apex[1]);
  }
  await openAllSections(page);
  await page.getByRole('button', { name: 'Додати переріз' }).click();
}

const prefix = (page: Page) => shown(page, page.locator('[id$="-builder-status"]').first());
const status = prefix;
const builderId = async (page: Page) => ((await (await prefix(page)).getAttribute('id')) as string).replace('-status', '');

async function condition(page: Page, key: string | { label: string }, relation: string): Promise<void> {
  await page.locator(`#${await builderId(page)}-element-list`).selectOption(key);
  await page.getByRole('button', { name: relation, exact: true }).click();
}

/** A triangle's helper by the catalog and the named lists: the face, then the vertex or, for a midline, the side as `V-W`. */
async function helper(page: Page, tool: string, face: string, end: string): Promise<void> {
  const id = await builderId(page);
  await page.getByRole('button', { name: tool, exact: true }).click();
  await page.locator(`#${id}-helper-face`).selectOption(face);
  await page.locator(`#${id}-helper-end`).selectOption(end);
  await page.getByRole('button', { name: 'Побудувати', exact: true }).click();
}

/** A point of an edge by its value in the list (as the solid names the edge), turned to start at `from`, at a ratio or midway. */
async function edgePoint(page: Page, edge: string, from: string, ratio?: readonly [string, string]): Promise<void> {
  const id = await builderId(page);
  await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі', exact: true }))).click();
  await page.locator(`#${id}-point-edge`).selectOption(edge);
  if (!edge.startsWith(`${from}-`)) await page.getByRole('button', { name: 'Поміняти кінці' }).click();
  if (ratio === undefined) await page.getByRole('radio', { name: 'Середина' }).check();
  else {
    await page.getByRole('radio', { name: 'За відношенням' }).check();
    await page.locator(`#${id}-ratio-first`).fill(ratio[0]);
    await page.locator(`#${id}-ratio-second`).fill(ratio[1]);
  }
  await page.getByRole('button', { name: 'Додати точку' }).click();
}

const through = (page: Page) => page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();

async function exported(page: Page) {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const button = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  const parts = model.objects.filter(({ name }) => !name.includes('dowel'));
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string).sourceModel;
  const { inclinationInput: _input, ratioReference: _reference, ...shape } = settings.shape;
  const size = settings.longestDimensionMm as number;
  const v = boxVertices(shape, { longestDimensionMm: size }) as unknown as Record<'A' | 'B' | 'C' | 'S', Vec3>;
  const plane = boxPlane(v as never, settings.section);
  const second =
    settings.section.secondPositionPercent === undefined
      ? undefined
      : {
          normal: plane.normal,
          offset: plane.extent.min + (settings.section.secondPositionPercent / 100) * (plane.extent.max - plane.extent.min),
        };
  const whole = Math.abs(dot(cross(minus(v.B, v.A), minus(v.C, v.A)), minus(v.S, v.A))) / 6;
  const volumes = parts.map(({ mesh }) => meshVolume(mesh));
  if (settings.connector === undefined) expect(volumes.reduce((sum, value) => sum + value, 0) / whole).toBeCloseTo(1, 3);
  return { settings, section: settings.section, shape, size, v, plane, second, volumes, whole, objects: model.objects };
}

function expectOn(plane: { normal: readonly number[]; offset: number }, points: Record<string, Vec3>): void {
  for (const [name, point] of Object.entries(points)) {
    expect
      .soft(Math.abs(dot(plane.normal as unknown as Vec3, point) - plane.offset), `${name} on the plane`)
      .toBeLessThan(TOLERANCE_MM);
  }
}

const shares = (file: { volumes: number[]; whole: number }) => file.volumes.map((volume) => volume / file.whole).sort();

/** A vertex's place on screen, from the construction's own drawing of an edge ending there. */
async function vertexOnScreen(page: Page, vertex: string): Promise<{ x: number; y: number }> {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const edges = page.locator('svg.overlay line[data-edge]');
  await expect(edges).toHaveCount(6);
  const viewer = await modelViewer(page).boundingBox();
  for (let index = 0; index < (await edges.count()); index += 1) {
    const line = edges.nth(index);
    const [a, b] = ((await line.getAttribute('data-edge')) as string).split('-');
    if (a !== vertex && b !== vertex) continue;
    const [x, y] = a === vertex ? ['x1', 'y1'] : ['x2', 'y2'];
    return {
      x: (viewer?.x ?? 0) + Number(await line.getAttribute(x as string)),
      y: (viewer?.y ?? 0) + Number(await line.getAttribute(y as string)),
    };
  }
  throw new Error(`No edge drawn at ${vertex}`);
}

/** The middle of a line drawn in the overlay, on the page. */
async function lineMiddle(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const line = page.locator(selector).first();
  await expect(line).toBeVisible();
  const viewer = await modelViewer(page).boundingBox();
  const [x1, y1, x2, y2] = await Promise.all(['x1', 'y1', 'x2', 'y2'].map(async (name) => Number(await line.getAttribute(name))));
  return {
    x: (viewer?.x ?? 0) + ((x1 as number) + (x2 as number)) / 2,
    y: (viewer?.y ?? 0) + ((y1 as number) + (y2 as number)) / 2,
  };
}

const removeAll = async (page: Page) => {
  await openSectionScreen(page);
  const removals = page.getByRole('button', { name: /^Видалити умову/ });
  while ((await removals.count()) > 0) await removals.first().click();
};

test.describe('pyramid section builder', () => {
  // Several downloads a case, each rebuilt and read back.
  test.describe.configure({ timeout: 120_000 });
  test('median AM and S in either order give SAM, which halves a pyramid with a displaced apex; removing either restores its freedom', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'scalene');
    await expect(page.locator('[data-condition]')).toHaveCount(0);
    // Every helper is offered at once, from the common place; no section type is chosen first.
    for (const label of ['Точка на ребрі', 'Медіана', 'Висота грані', 'Бісектриса', 'Середня лінія', 'Висота піраміди']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
    await helper(page, 'Медіана', 'ABC', 'A');
    await expect(page.locator('[data-helper]')).toContainText('Медіана AM трикутника ABC');
    await expect(page.locator('[data-helper]')).toContainText('M — середина BC');
    // Making it adds no condition: AM is selected, ready for one.
    await expect(page.locator('[data-condition]')).toHaveCount(0);
    await expect(page.locator('#pyramid-builder-element-list')).toHaveValue(/^h:/);
    // The overlay is drawn over a model shown.
    await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
    await expect(page.locator('svg.overlay line[data-line^="helper:"]')).toHaveCount(1);
    await expect(page.locator('svg.overlay circle[data-point]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await expect(await status(page)).toContainText('обертання навколо прямої AM');
    await condition(page, 'v:S', 'Площина проходить через точку');
    await expect(await status(page)).toContainText('однозначно');
    const first = await exported(page);
    const { v } = first;
    expectOn(first.plane, { S: v.S, A: v.A, M: mid(v.B, v.C) });
    expect(shares(first)).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
    // S removed: the plane turns about AM again; AM removed instead: it turns about S.
    await page.getByRole('button', { name: 'Видалити умову «Через вершину S»' }).click();
    await expect(await status(page)).toContainText('обертання навколо прямої AM');
    await condition(page, 'v:S', 'Площина проходить через точку');
    await page.getByRole('button', { name: 'Видалити умову «Містить медіану AM»' }).click();
    await expect(await status(page)).toContainText('обертання навколо точки S');
    // The other order, S chosen first by a tap on the model and AM's vertex A tapped too.
    await removeAll(page);
    await page.getByRole('button', { name: /^Видалити побудову/ }).click();
    const at = await vertexOnScreen(page, 'S');
    await page.mouse.click(at.x, at.y);
    await expect(page.locator('#pyramid-builder-element-list')).toHaveValue('v:S');
    await through(page);
    await (await shown(page, page.getByRole('button', { name: 'Медіана', exact: true }))).click();
    await page.locator('#pyramid-builder-helper-face').selectOption('ABC');
    const a = await vertexOnScreen(page, 'A');
    await page.mouse.click(a.x, a.y);
    await expect(page.locator('[data-helper]')).toContainText('Медіана AM трикутника ABC');
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await expect(await status(page)).toContainText('однозначно');
    const second = await exported(page);
    const sign = Math.sign(dot(first.plane.normal as unknown as Vec3, second.plane.normal as unknown as Vec3));
    for (const [index, value] of first.plane.normal.entries()) {
      expect(value).toBeCloseTo(sign * (second.plane.normal[index] as number), 9);
    }
    expect(first.plane.offset).toBeCloseTo(sign * second.plane.offset, 6);
    // The helper's segment is picked on the model like any other segment.
    await page.locator('#pyramid-builder-element-list').selectOption('v:A');
    const middle = await lineMiddle(page, 'svg.overlay line[data-line^="helper:"]');
    await page.mouse.click(middle.x, middle.y);
    await expect(page.locator('#pyramid-builder-element-list')).toHaveValue(/^h:/);
    expect(errors).toEqual([]);
  });

  test('F1: through S and the base median, altitude and bisector from A, each its own plane with its defining point', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'scalene');
    await condition(page, 'v:S', 'Площина проходить через точку');
    const normals: Vec3[] = [];
    for (const [tool, title] of [
      ['Медіана', 'Містить медіану'],
      ['Висота грані', 'Містить висоту'],
      ['Бісектриса', 'Містить бісектрису'],
    ] as const) {
      await helper(page, tool, 'ABC', 'A');
      await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
      await expect(await status(page)).toContainText('однозначно');
      const file = await exported(page);
      const { v } = file;
      const defining =
        tool === 'Медіана'
          ? mid(v.B, v.C)
          : tool === 'Висота грані'
            ? foot(v.A, v.B, v.C)
            : along(v.B, v.C, length(minus(v.B, v.A)), length(minus(v.C, v.A)));
      expectOn(file.plane, { S: v.S, A: v.A, [tool]: defining });
      normals.push(file.plane.normal as unknown as Vec3);
      await page.getByRole('button', { name: new RegExp(`^Видалити умову «${title}`) }).click();
    }
    for (const [index, normal] of normals.entries()) {
      for (const other of normals.slice(index + 1)) expect(Math.abs(dot(normal, other))).toBeLessThan(0.99999);
    }
    expect(errors).toEqual([]);
  });

  test('F2: a median of the lateral face SBC; an altitude whose foot falls on the extension of its side', async ({ page }) => {
    const errors = collectErrors(page);
    await solid(page, 'obtuse', ['0', '0']);
    await helper(page, 'Медіана', 'SBC', 'S');
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await condition(page, 'v:A', 'Площина проходить через точку');
    const lateral = await exported(page);
    expectOn(lateral.plane, { S: lateral.v.S, A: lateral.v.A, 'midpoint of BC': mid(lateral.v.B, lateral.v.C) });
    await removeAll(page);
    // ∠BAC = 120°: the altitude from B meets CA's line beyond A, drawn with the side extended, not clamped to it.
    await helper(page, 'Висота грані', 'ABC', 'B');
    await expect(page.locator('[data-helper]').last()).toContainText('на продовженні CA');
    await expect(page.locator('svg.overlay line.guide')).toHaveCount(1);
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    // Through S too, the plane holds SB and the line BN outside the base: it only touches the pyramid, and says so.
    await condition(page, 'v:S', 'Площина проходить через точку');
    await expect(await status(page)).toContainText('лише дотикається до піраміди');
    await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
    await page.getByRole('button', { name: 'Видалити умову «Через вершину S»' }).click();
    await edgePoint(page, 'S-A', 'S');
    await through(page);
    const outside = await exported(page);
    const { v } = outside;
    const n = foot(v.B, v.C, v.A);
    expect(dot(minus(n, v.A), minus(v.C, v.A))).toBeLessThan(0);
    expectOn(outside.plane, { B: v.B, 'foot N beyond A': n, 'midpoint of SA': mid(v.S, v.A) });
    expect(errors).toEqual([]);
  });

  test('F3: AB and M on CS at 1 : 2 — a genuine section; M at C is the base, at S the face SAB, both recoverable', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'scalene');
    await condition(page, 's:A-B', 'Містить відрізок');
    await edgePoint(page, 'S-C', 'C', ['1', '2']);
    await through(page);
    await expect(page.locator('[data-condition]')).toHaveText([/Містить ребро AB/, /Через точку M: CM : MS = 1 : 2/]);
    const file = await exported(page);
    expectOn(file.plane, { A: file.v.A, B: file.v.B, M: along(file.v.C, file.v.S, 1, 2) });
    // The part at C is the pyramid ABCM: a third of the whole, as CM is a third of CS.
    expect(shares(file)).toEqual([expect.closeTo(1 / 3, 3), expect.closeTo(2 / 3, 3)]);
    await page.getByRole('button', { name: 'Змінити', exact: true }).click();
    await page.locator('#pyramid-builder-ratio-first').fill('0');
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expect(await status(page)).toContainText('збігається з гранню ABC');
    await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
    await page.getByRole('button', { name: 'Змінити', exact: true }).click();
    await page.locator('#pyramid-builder-ratio-first').fill('1');
    await page.locator('#pyramid-builder-ratio-second').fill('0');
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expect(await status(page)).toContainText('збігається з гранню SAB');
    await page.getByRole('button', { name: 'Змінити', exact: true }).click();
    await page.locator('#pyramid-builder-ratio-second').fill('2');
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expect(await status(page)).toContainText('однозначно');
    expectOn((await exported(page)).plane, { M: along(file.v.C, file.v.S, 1, 2) });
    expect(errors).toEqual([]);
  });

  test('F4, F5: through A and P on SB, Q on SC at unequal ratios; through three points of SA, SB, SC', async ({ page }) => {
    const errors = collectErrors(page);
    await solid(page, 'scalene');
    await condition(page, 'v:A', 'Площина проходить через точку');
    await edgePoint(page, 'S-B', 'S', ['1', '2']);
    await through(page);
    await edgePoint(page, 'S-C', 'S', ['3', '1']);
    await through(page);
    await expect(await status(page)).toContainText('однозначно');
    const four = await exported(page);
    const { v } = four;
    expectOn(four.plane, { A: v.A, P: along(v.S, v.B, 1, 2), Q: along(v.S, v.C, 3, 1) });
    await removeAll(page);
    await edgePoint(page, 'S-A', 'S', ['1', '1']);
    await through(page);
    // The points of SB and SC made before, M and N, are kept: the new one on SA is P.
    await page.locator('#pyramid-builder-element-list').selectOption({ label: 'Точка M (SM : MB = 1 : 2)' });
    await through(page);
    await page.locator('#pyramid-builder-element-list').selectOption({ label: 'Точка N (SN : NC = 3 : 1)' });
    await through(page);
    await expect(await status(page)).toContainText('однозначно');
    const five = await exported(page);
    expectOn(five.plane, { P: mid(v.S, v.A), M: along(v.S, v.B, 1, 2), N: along(v.S, v.C, 3, 1) });
    // Not parallel to the base: the unequal ratios tilt it.
    expect(Math.abs(five.plane.normal[2] as number)).toBeLessThan(0.999);
    expect(errors).toEqual([]);
  });

  test('F6: parallel to SA and BC, then through the actual foot H of the height; too near an edge to print, said so', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    // With the apex at (0,25; 0,1) the plane through H lies at 4,9 % of the extent, under the 10 % a printed part needs.
    await solid(page, 'scalene');
    await condition(page, 's:A-S', 'Паралельна до нього');
    await condition(page, 's:B-C', 'Паралельна до нього');
    await (await shown(page, page.getByRole('button', { name: 'Висота піраміди', exact: true }))).click();
    await page.locator('#pyramid-builder-element-list').selectOption({ label: 'Точка H (основа висоти піраміди)' });
    await through(page);
    await expect(page.locator('#pyramid-builder-limit')).toContainText('Обмеження друку');
    await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
    // Above the base's centroid, a valid configuration: the same conditions, solved again on the new solid.
    await (await entry(page, 'Зміщення X')).fill('0');
    await (await entry(page, 'Зміщення Y')).fill('0');
    await expect(page.locator('#pyramid-builder-limit')).toHaveCount(0);
    await removeAll(page);
    await condition(page, 's:A-S', 'Паралельна до нього');
    await condition(page, 's:B-C', 'Паралельна до нього');
    await expect(await status(page)).toContainText('лишається зсув');
    await (await shown(page, page.getByRole('button', { name: 'Висота піраміди', exact: true }))).click();
    await expect(page.locator('[data-helper]')).toContainText('Висота піраміди SH');
    await page.locator('#pyramid-builder-element-list').selectOption({ label: 'Точка H (основа висоти піраміди)' });
    await through(page);
    await expect(await status(page)).toContainText('однозначно');
    const file = await exported(page);
    const { v, plane } = file;
    expect(dot(plane.normal as unknown as Vec3, minus(v.S, v.A))).toBeCloseTo(0, 9);
    expect(dot(plane.normal as unknown as Vec3, minus(v.C, v.B))).toBeCloseTo(0, 9);
    expectOn(plane, { H: [v.S[0], v.S[1], 0] });
    expect(errors).toEqual([]);
  });

  test('F7: parallel to each face of the tetrahedron halfway to its opposite vertex — a quarter of the face, an eighth at the vertex', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'tetrahedron');
    const opposite = { ABC: 'S', SAB: 'C', SBC: 'A', SCA: 'B' } as const;
    const normals: Vec3[] = [];
    for (const [face, vertex] of Object.entries(opposite)) {
      await condition(page, `f:${face}`, 'Паралельна грані');
      await (await entry(page, 'Положення')).fill('50');
      const file = await exported(page);
      const { v, plane } = file;
      const corners = face.split('').map((name) => v[name as keyof typeof v]);
      expect(dot(plane.normal as unknown as Vec3, corners[0] as Vec3) - plane.offset).toBeCloseTo(
        -(dot(plane.normal as unknown as Vec3, v[vertex]) - plane.offset),
        6,
      );
      const { contour } = boxSection(file.shape, { longestDimensionMm: file.size }, { box: file.section });
      expect(polygonArea(contour) / triangleArea(...(corners as [Vec3, Vec3, Vec3]))).toBeCloseTo(1 / 4, 6);
      expect(shares(file)).toEqual([expect.closeTo(1 / 8, 3), expect.closeTo(7 / 8, 3)]);
      normals.push(plane.normal as unknown as Vec3);
      await removeAll(page);
    }
    for (const [index, normal] of normals.entries()) {
      for (const other of normals.slice(index + 1)) expect(Math.abs(dot(normal, other))).toBeLessThan(0.999);
    }
    expect(errors).toEqual([]);
  });

  test('F8: parallel to SA and BC of the regular tetrahedron halfway between them — a square', async ({ page }) => {
    const errors = collectErrors(page);
    await solid(page, 'tetrahedron');
    await condition(page, 's:A-S', 'Паралельна до нього');
    await condition(page, 's:B-C', 'Паралельна до нього');
    await (await entry(page, 'Положення')).fill('50');
    const file = await exported(page);
    const { contour } = boxSection(file.shape, { longestDimensionMm: file.size }, { box: file.section });
    expect(contour).toHaveLength(4);
    const sides = contour.map((corner, index) => minus(contour[(index + 1) % 4] as Vec3, corner));
    for (const side of sides) expect(length(side)).toBeCloseTo(length(sides[0] as Vec3), 6);
    for (const [index, side] of sides.entries()) expect(dot(side, sides[(index + 1) % 4] as Vec3)).toBeCloseTo(0, 6);
    expectOn(file.plane, { 'midpoint of SB': mid(file.v.S, file.v.B), 'midpoint of AC': mid(file.v.A, file.v.C) });
    expect(errors).toEqual([]);
  });

  test('F9: SAM and a displaced parallel plane — three parts; the second plane passes neither through S nor AM', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'scalene');
    await helper(page, 'Медіана', 'ABC', 'A');
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await condition(page, 'v:S', 'Площина проходить через точку');
    await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
    await expect(await entry(page, 'Другий переріз: положення')).toBeVisible();
    const file = await exported(page);
    expect(file.volumes).toHaveLength(3);
    const { v, plane, second } = file;
    expectOn(plane, { S: v.S, A: v.A, M: mid(v.B, v.C) });
    if (second === undefined) throw new Error('No second plane.');
    expect(Math.abs(dot(second.normal as unknown as Vec3, v.S) - second.offset)).toBeGreaterThan(1);
    expect(Math.abs(dot(second.normal as unknown as Vec3, mid(v.B, v.C)) - second.offset)).toBeGreaterThan(1);
    // Orange and green planes drawn, both in the construction view, which picking keeps open.
    await expect(await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).toBeVisible();
    await expect(page.locator('svg.overlay polygon[data-plane="first"]')).toHaveCount(1);
    await expect(page.locator('svg.overlay polygon[data-plane="second"]')).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('F10: the base and apex changed after the construction — SAM follows; newly incompatible conditions are named', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'scalene');
    await helper(page, 'Медіана', 'ABC', 'A');
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await condition(page, 'v:S', 'Площина проходить через точку');
    await (await entry(page, 'Кут BAC')).fill('55');
    await (await entry(page, 'Зміщення X')).fill('-0,6');
    await expect(await status(page)).toContainText('однозначно');
    const moved = await exported(page);
    expect(moved.shape).toMatchObject({ baseAngleDeg: 55, apexXRatio: -0.6 });
    expectOn(moved.plane, { S: moved.v.S, A: moved.v.A, M: mid(moved.v.B, moved.v.C) });
    expect(shares(moved)).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
    // Parallel to SA too: consistent only while SA lies in SAM, which it does; a plane holding SH and parallel to SA, through
    // M, holds S, A and M only while H lies on AM; moving the apex off that line makes them incompatible.
    await removeAll(page);
    await (await shown(page, page.getByRole('button', { name: 'Висота піраміди', exact: true }))).click();
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await condition(page, 's:A-S', 'Паралельна до нього');
    await page.locator('#pyramid-builder-element-list').selectOption({ label: 'Точка M (середина BC)' });
    await through(page);
    await expect(await status(page)).toContainText('Умови несумісні');
    await expect(page.locator('[data-condition].conflicting')).toHaveCount(3);
    await expect(page.locator('[data-condition]')).toHaveText([
      /Містить висоту піраміди SH/,
      /Паралельна до прямої AS/,
      /Через точку M/,
    ]);
    expect(errors).toEqual([]);
  });

  test('earlier constructions: through a segment at an angle to a face with alternatives; perpendicular to a median; dowels', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'tetrahedron');
    await condition(page, 's:A-B', 'Містить відрізок');
    await condition(page, 'f:ABC', 'Під кутом до грані');
    await expect(await status(page)).toContainText('2 різні площини');
    await page.locator('[id^="tetrahedron-builder-angle-"]').fill('30');
    // The planes through AB at 30° to ABC: each one that cuts the tetrahedron is chosen and exported.
    const cutting = page.getByRole('radio', { name: /^Положення \d: [^—]*$/ });
    expect(await cutting.count()).toBeGreaterThan(0);
    for (let index = 0; index < (await cutting.count()); index += 1) {
      await cutting.nth(index).check();
      const { plane, v } = await exported(page);
      expect(Math.abs(plane.normal[2] as number)).toBeCloseTo(Math.cos(Math.PI / 6), 9);
      expectOn(plane, { A: v.A, B: v.B });
    }
    await removeAll(page);
    await helper(page, 'Медіана', 'SBC', 'S');
    await page.getByRole('button', { name: 'Перпендикулярна до нього', exact: true }).click();
    await condition(page, 'v:A', 'Площина проходить через точку');
    const normal = await exported(page);
    const direction = minus(mid(normal.v.B, normal.v.C), normal.v.S);
    expect(Math.abs(dot(normal.plane.normal as unknown as Vec3, direction)) / length(direction)).toBeCloseTo(1, 9);
    // AB and the midpoint of CS, joined by dowels: the dowel objects alongside the parts.
    await removeAll(page);
    await condition(page, 's:A-B', 'Містить відрізок');
    await edgePoint(page, 'S-C', 'C');
    await through(page);
    await openSection(page, 'Кріплення');
    await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
    const joined = await exported(page);
    expect(joined.objects.map(({ name }) => name)).toEqual(expect.arrayContaining(['tetrahedron-dowel-1']));
    expectOn(joined.plane, { A: joined.v.A, B: joined.v.B, 'midpoint of CS': mid(joined.v.C, joined.v.S) });
    expect(errors).toEqual([]);
  });

  test('every pyramid base takes the builder: no section type to choose, «Додати переріз» from the start', async ({ page }) => {
    await page.goto('/');
    await shapeSelect(page).selectOption({ label: 'Піраміда' });
    await openAllSections(page);
    for (const base of ['Квадрат', 'Правильний п’ятикутник', 'Правильний шестикутник', 'Правильний восьмикутник']) {
      await (await entry(page, 'Багатокутник')).selectOption({ label: base });
      await expect(page.getByRole('button', { name: 'Додати переріз' })).toBeVisible();
      await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
    }
    for (const base of ['Трикутник', 'Паралелограм', 'Трапеція']) {
      await (await entry(page, 'Тип основи')).selectOption({ label: base });
      await expect(page.getByRole('button', { name: 'Додати переріз' })).toBeVisible();
      await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
    }
  });
});

test.describe('pyramid section builder on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the helper catalog and its lists fit without horizontal scrolling', async ({ page }) => {
    const errors = collectErrors(page);
    await solid(page, 'tetrahedron');
    await (await shown(page, page.getByRole('button', { name: 'Бісектриса', exact: true }))).click();
    await page.locator('#tetrahedron-builder-helper-face').selectOption('SAB');
    await expect(page.locator('#tetrahedron-builder-helper-end')).toBeVisible();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    await page.locator('#tetrahedron-builder-helper-end').selectOption('S');
    await page.getByRole('button', { name: 'Побудувати', exact: true }).click();
    await expect(page.locator('[data-helper]')).toContainText('тут збігається з медіаною і висотою');
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    expect(errors).toEqual([]);
  });
});
