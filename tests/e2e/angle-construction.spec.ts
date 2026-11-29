/**
 * A plane through a segment at an angle to a face, on the cube, the parallelepipeds and a prism, through the section builder:
 * «Містить відрізок» and «Під кутом до грані», both positions offered among «Положення N». The cases and their assertions are
 * those of the earlier construction by an angle, which the builder replaced for these solids at stage 4.
 */
import { expect, type Page, test } from '@playwright/test';
import {
  builderCondition,
  builderEdgePoint,
  builderExport,
  clearBuilderConditions,
  collectErrors,
  modelViewer,
  openAllSections,
  openSection,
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
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
/** A face's unit normal from three of its corners. */
const faceNormal = (v: Record<string, Vec3>, [a, b, c]: readonly [string, string, string]) =>
  unit(cross(minus(v[b] as Vec3, v[a] as Vec3), minus(v[c] as Vec3, v[a] as Vec3)));
const angleTo = (normal: readonly number[], face: Vec3) => (Math.acos(Math.min(1, Math.abs(dot(normal, face)))) * 180) / Math.PI;
const onPlane = (plane: { normal: readonly number[]; offset: number }, point: Vec3) =>
  Math.abs(dot(plane.normal, point) - plane.offset) < 1e-6;

const partsButton = (page: Page) => page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ });
const status = (page: Page) => shown(page, page.locator('[id$="-builder-status"]').first());
const angle = (page: Page) => page.locator('[data-condition]').last().getByRole('textbox', { name: 'Кут між площинами, °' });
const position = (page: Page, index: number) => page.getByRole('radio', { name: new RegExp(`^Положення ${index}:`) });

async function expectLoaded(page: Page): Promise<void> {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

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
  await expectLoaded(page);
}

/** A segment the plane contains and an angle to a face, typed. */
async function segmentAtAngle(page: Page, segment: string, face: string, degrees: string): Promise<void> {
  await builderCondition(page, segment, 'Містить відрізок');
  await builderCondition(page, face, 'Під кутом до грані');
  await angle(page).fill(degrees);
}

/** Waits until the plane chosen is built or refused at the print's scale; whether its parts can be downloaded. */
async function settledUsable(page: Page): Promise<boolean> {
  const limit = page.locator('[id$="-builder-limit"]');
  await expect
    .poll(async () => (await limit.count()) > 0 || (await partsButton(page).isEnabled()), { timeout: 30_000 })
    .toBe(true);
  return (await limit.count()) === 0;
}

/** Of the positions offered, the one whose exported plane has this normal, chosen; fails if none has. */
async function choosePlane(page: Page, normal: readonly number[]) {
  const radios = page.getByRole('radio', { name: /^Положення \d:/ });
  const count = await radios.count();
  for (let index = 0; index < Math.max(count, 1); index += 1) {
    if (count > 0) await radios.nth(index).check();
    if (!(await settledUsable(page))) continue;
    const file = await builderExport(page);
    if (Math.abs(Math.abs(dot(file.plane.normal, normal)) - 1) < 1e-6) return file;
  }
  throw new Error('No position has that plane.');
}

/** The first section's outline as drawn. */
const outline = (page: Page) =>
  page.evaluate(() => document.querySelector('.overlay .section:not(.second)')?.getAttribute('points') ?? null);

/** Two outlines alike to within a pixel at each corner, whichever corner they start from: the same plane from the same camera. */
function expectSameOutline(actual: string | null, expected: string | null): void {
  const points = (text: string | null) => (text ?? '').split(' ').map((pair) => pair.split(',').map(Number) as [number, number]);
  const [a, b] = [points(actual), points(expected)];
  expect(actual).not.toBeNull();
  expect(a).toHaveLength(b.length);
  for (const [x, y] of a) expect(Math.min(...b.map(([ox, oy]) => Math.hypot(x - ox, y - oy)))).toBeLessThan(1);
}

test('cube A–B: AC at 45° to ABCD has two planes, the other one chosen explicitly; at 90° one plane, through A, C, A₁, C₁', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  await segmentAtAngle(page, 's:A-C', 'f:ABCD', '45');
  await expect(await status(page)).toContainText('2 різні площини');
  const first = await builderExport(page);
  const base = faceNormal(first.v, ['A', 'B', 'C']);
  expect(angleTo(first.plane.normal, base)).toBeCloseTo(45, 9);
  expect(onPlane(first.plane, first.v.A as Vec3) && onPlane(first.plane, first.v.C as Vec3)).toBe(true);
  const chosen = (await position(page, 1).isChecked()) ? 2 : 1;
  await position(page, chosen).check();
  await expectLoaded(page);
  const second = await builderExport(page);
  expect(angleTo(second.plane.normal, base)).toBeCloseTo(45, 9);
  expect(Math.abs(Math.abs(dot(first.plane.normal, second.plane.normal)) - 1)).toBeGreaterThan(1e-3);
  // At 90° both are one plane: no positions to choose among; through A, C, A₁, C₁.
  await angle(page).fill('90');
  await expect(position(page, 1)).toHaveCount(0);
  const upright = await builderExport(page);
  for (const name of ['A', 'C', 'A1', 'C1']) expect(onPlane(upright.plane, upright.v[name] as Vec3)).toBe(true);
  // The way back to 45° keeps the plane nearest the one shown: one of the two, as positions again.
  await angle(page).fill('45');
  await expect(await status(page)).toContainText('2 різні площини');
  expect(angleTo((await builderExport(page)).plane.normal, base)).toBeCloseTo(45, 9);
  expect(errors).toEqual([]);
});

test('cube C–D: AB at 30° to ABCD is at 60° to ABB₁A₁, clicked on the model, the plane kept; at 90° to ABCD a face, said', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  await segmentAtAngle(page, 's:A-B', 'f:ABCD', '30');
  // The other plane at 30° leans out of the cube: offered, but said not to cut it.
  await expect(page.getByRole('radio', { name: /не розтинає куб/ })).toHaveCount(1);
  await page.getByRole('radio', { name: /^Положення \d: [^—]*$/ }).check();
  await expectLoaded(page);
  const before = await outline(page);
  const thirty = await builderExport(page);
  const front = faceNormal(thirty.v, ['A', 'B', 'B1']);
  expect(angleTo(thirty.plane.normal, front)).toBeCloseTo(60, 9);
  // A face picked on the model, its hover shown first: the upper face, which faces the default camera.
  await page.getByRole('button', { name: 'Видалити умову «Під кутом 30° до грані ABCD»' }).click();
  const corners = await Promise.all(['A1', 'B1', 'C1', 'D1'].map((id) => vertexOnScreen(page, id)));
  const middle = { x: corners.reduce((sum, { x }) => sum + x / 4, 0), y: corners.reduce((sum, { y }) => sum + y / 4, 0) };
  await page.mouse.move(middle.x, middle.y);
  await expect(page.locator('.overlay .face.hover')).toHaveAttribute('data-face', 'A1B1C1D1');
  await page.mouse.click(middle.x, middle.y);
  await expect(page.locator('#cube-builder-element-list')).toHaveValue('f:A1B1C1D1');
  // The same plane by the front face ABB₁A₁, by name: AB at 60° to it.
  await builderCondition(page, 'f:ABB1A1', 'Під кутом до грані');
  await angle(page).fill('60');
  await choosePlane(page, thirty.plane.normal);
  await expectLoaded(page);
  expectSameOutline(await outline(page), before);
  // D: 90° to ABCD is the face ABB₁A₁ itself: said, nothing to download, the angle kept as typed.
  await clearBuilderConditions(page);
  await segmentAtAngle(page, 's:A-B', 'f:ABCD', '90');
  await expect(await status(page)).toContainText('збігається з гранню ABB₁A₁');
  // Said beside the builder and among the problems, never as a message over the model.
  await expect(page.locator('.viewport-status')).toHaveCount(0);
  await expect(partsButton(page)).toBeDisabled();
  expect(await outline(page)).toBeNull();
  await expect(angle(page)).toHaveValue('90');
  expect(errors).toEqual([]);
});

test('E: AB₁ and the midpoint of DD₁, then the point’s condition taken away: the plane stays, free to turn about AB₁', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  await builderCondition(page, 's:A-B1', 'Містить відрізок');
  await builderEdgePoint(page, 'D-D1', 'D');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await expectLoaded(page);
  const through = await outline(page);
  const pointed = await builderExport(page);
  const angleToFront = angleTo(pointed.plane.normal, faceNormal(pointed.v, ['A', 'B', 'B1']));
  await page.getByRole('button', { name: /^Видалити умову «Через точку M/ }).click();
  await expect(await status(page)).toContainText('обертання навколо прямої AB₁');
  await expectLoaded(page);
  expectSameOutline(await outline(page), through);
  // The same plane as an angle to ABB₁A₁, typed from the one measured: among its positions, the one through M again.
  await builderCondition(page, 'f:ABB1A1', 'Під кутом до грані');
  await angle(page).fill(angleToFront.toFixed(10).replace('.', ','));
  const again = await choosePlane(page, pointed.plane.normal);
  const [d, d1] = [again.v.D as Vec3, again.v.D1 as Vec3];
  expect(onPlane(again.plane, [(d[0] + d1[0]) / 2, (d[1] + d1[1]) / 2, (d[2] + d1[2]) / 2])).toBe(true);
  expect(errors).toEqual([]);
});

test('a segment picked from either end, quick steps of the angle, and the other parallelepipeds keep one coherent plane', async ({
  page,
}) => {
  const errors = collectErrors(page);
  for (const shape of ['Прямокутний паралелепіпед', 'Паралелепіпед']) {
    await start(page, shape);
    // C₁ first, then B: the diagonal BC₁, as by name.
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
    await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'C1')) as [number, number]));
    await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'B')) as [number, number]));
    await expect(page.locator('[id$="-builder-element-list"]')).toHaveValue('s:B-C1');
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await builderCondition(page, 'f:BCC1B1', 'Під кутом до грані');
    await angle(page).fill('40');
    const up = page.getByRole('button', { name: 'Кут між площинами, °: збільшити на 1', exact: true });
    for (let step = 0; step < 4; step += 1) await up.click();
    await expect(angle(page)).toHaveValue('44');
    const file = await builderExport(page);
    expect(angleTo(file.plane.normal, faceNormal(file.v, ['B', 'C', 'C1']))).toBeCloseTo(44, 9);
    expect(onPlane(file.plane, file.v.B as Vec3) && onPlane(file.plane, file.v.C1 as Vec3)).toBe(true);
  }
  expect(errors).toEqual([]);
});

/** The trapezoidal prism at a height, B₁D₁ at 45° to A₁B₁C₁D₁: not symmetric about B₁D₁, so the two planes differ. */
async function trapezoidB1D1(page: Page, height: string): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  await openSection(page, 'Основа');
  await page.getByLabel('Тип основи', { exact: true }).selectOption({ label: 'Трапеція' });
  await openSection(page, 'Висота');
  await page.getByLabel('Висота AA₁', { exact: true }).fill(height);
  await startBuilder(page);
  await segmentAtAngle(page, 's:B1-D1', 'f:A1B1C1D1', '45');
}

test('B₁D₁ at 45°: a position that leaves a part too thin is said, the other one a click away; the height changes which', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await trapezoidB1D1(page, '2');
  // Each position is offered; one leaves a part too thin to print at h = 2, said beside the builder, and the other is one click away.
  const limit = page.locator('#prism-builder-limit');
  const usable: number[] = [];
  for (const index of [1, 2]) {
    await position(page, index).check();
    if (await settledUsable(page)) usable.push(index);
  }
  expect(usable).toHaveLength(1);
  await position(page, usable[0] as number).check();
  const valid = await builderExport(page);
  const top = faceNormal(valid.v, ['A1', 'B1', 'C1']);
  expect(angleTo(valid.plane.normal, top)).toBeCloseTo(45, 9);
  const thin = usable[0] === 1 ? 2 : 1;
  await position(page, thin).check();
  await expect(limit).toContainText('Обмеження друку');
  await expect(partsButton(page)).toBeDisabled();
  // The segment and the angle are kept; lower, the thin plane is usable too.
  await expect(angle(page)).toHaveValue('45');
  await openSection(page, 'Висота');
  await page.getByLabel('Висота AA₁', { exact: true }).fill('1,5');
  await expect(limit).toHaveCount(0);
  const lower = await builderExport(page);
  expect(angleTo(lower.plane.normal, faceNormal(lower.v, ['A1', 'B1', 'C1']))).toBeCloseTo(45, 9);
  expect(errors).toEqual([]);
});

test('quick switches between the two positions come back to the first plane', async ({ page }) => {
  const errors = collectErrors(page);
  await start(page);
  await segmentAtAngle(page, 's:A-C', 'f:ABCD', '45');
  const first = await builderExport(page);
  const at = (await position(page, 1).isChecked()) ? 1 : 2;
  const otherIndex = at === 1 ? 2 : 1;
  await position(page, otherIndex).check();
  await position(page, at).check();
  await position(page, otherIndex).check();
  await position(page, at).check();
  await expectLoaded(page);
  const back = await builderExport(page);
  expect(Math.abs(Math.abs(dot(first.plane.normal, back.plane.normal)) - 1)).toBeLessThan(1e-12);
  expect(Math.abs(Math.abs(first.plane.offset) - Math.abs(back.plane.offset))).toBeLessThan(1e-6);
  await expect(modelViewer(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the angle set by finger, the other position by a tap', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page);
    await segmentAtAngle(page, 's:B-D', 'f:ABCD', '45');
    await page.getByRole('button', { name: 'Кут між площинами, °: збільшити на 1', exact: true }).tap();
    await expect(angle(page)).toHaveValue('46');
    const at = (await position(page, 1).isChecked()) ? 2 : 1;
    await position(page, at).tap();
    const file = await builderExport(page);
    expect(angleTo(file.plane.normal, faceNormal(file.v, ['A', 'B', 'C']))).toBeCloseTo(46, 9);
    expect(errors).toEqual([]);
  });
});
