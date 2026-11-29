/**
 * The cylinder in the unified section builder (stage 7): its elements — O, O₁, the axis, the base planes, points of the base
 * circles, generatrices, chords and diameters — and the routes school problems take, through the parts' file. The common
 * generatrix's sections are in shared-generatrix.spec.ts.
 */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  collectErrors,
  hasNoHorizontalOverflow,
  openAllSections,
  openSection,
  previewViewport,
  shapeSelect,
  shown,
  startBuilder,
} from './helpers.ts';

const ID = 'cylinder-builder';
// The polygonal cylinder's parts against the round one's shares: well within 1 %.
const TESSELLATION_SHARE = 1e-2;

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const status = (page: Page) => shown(page, page.locator(`#${ID}-status`));
const anyDownload = (page: Page) => page.getByRole('button', { name: /^Завантажити (частини · )?3MF$/ });

async function openCylinder(page: Page, offset?: string): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  if (offset !== undefined) {
    await openSection(page, 'Нахил');
    await (await entry(page, 'Зміщення верхньої основи')).fill(offset);
  }
  await startBuilder(page);
  await openAllSections(page);
}

async function rimPoint(page: Page, angle: string): Promise<void> {
  await (await shown(page, page.getByRole('button', { name: 'Точка на колі основи', exact: true }))).click();
  await page.locator(`#${ID}-azimuth`).fill(angle);
  await page.getByRole('button', { name: 'Поставити точку', exact: true }).click();
}

/** The parts' file: closed objects, their names, the parts' shares of their total volume, and the section recorded. */
async function exported(page: Page) {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const button = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  expect(model.unit).toBe('millimeter');
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string).sourceModel;
  const volumes = model.objects.filter(({ name }) => name.includes('part')).map(({ mesh }) => measureMesh(mesh).volume);
  const total = volumes.reduce((sum, volume) => sum + volume, 0);
  return { names: model.objects.map(({ name }) => name), section: settings.section, shares: volumes.map((v) => v / total) };
}

test('starts parallel to the bases halfway up, a pose; the helpers wait in one place, nothing unfolded', async ({ page }) => {
  const errors = collectErrors(page);
  await openCylinder(page);
  await expect(page.locator(`#${ID}-conditions ~ p, #${ID}-conditions + p`).first()).toContainText('Умов ще немає');
  await expect(await entry(page, 'Від нижньої основи')).toHaveValue('50');
  for (const tool of ['Точка на колі основи', 'Твірна', 'Діаметр основи', 'Хорда чи відрізок', 'Точка на відрізку']) {
    await expect(page.getByRole('button', { name: tool, exact: true })).toBeVisible();
  }
  await expect(page.locator(`#${ID}-sphere-tool`)).toHaveCount(0);
  expect(await page.locator(`#${ID}-element-list option`).allTextContents()).toEqual([
    'Не вибрано',
    'Точка O (центр нижньої основи)',
    'Точка O₁ (центр верхньої основи)',
    'Вісь OO₁',
    'Площина нижньої основи',
    'Площина верхньої основи',
  ]);
  const file = await exported(page);
  expect(file.section).toEqual({ type: 'parallel-to-bases', positionPercent: 50 });
  expect(errors).toEqual([]);
});

for (const [name, offset] of [
  ['right', undefined],
  ['oblique', '0,8'],
] as const) {
  test(`A, B: ${name}: parallel to the lower base at h/3, parts 1/3 and 2/3; axial, two equal halves`, async ({ page }) => {
    await openCylinder(page, offset);
    await builderCondition(page, 'r:lower-base', 'Паралельна площині');
    await (await entry(page, 'Від нижньої основи')).fill(String(Math.round((100 / 3) * 1e6) / 1e6).replace('.', ','));
    const third = await exported(page);
    expect(third.section).toMatchObject({ type: 'parallel-to-bases' });
    expect(third.section.positionPercent).toBeCloseTo(100 / 3, 4);
    expect(Math.abs((third.shares[0] as number) - 1 / 3)).toBeLessThan(TESSELLATION_SHARE);
    await page.getByRole('button', { name: /^Видалити умову/ }).click();
    await builderCondition(page, 'a:axis', 'Містить вісь');
    await expect(await status(page)).toContainText('обертання навколо прямої OO₁');
    const axial = await exported(page);
    // A right cylinder's axial section is a rectangle, an oblique one's a parallelogram through its leaning axis: through the
    // axis, offset 0, whichever way it turned about it.
    expect(['vertical', 'axis-parallel']).toContain(axial.section.type);
    expect(axial.section.offsetPercent).toBe(0);
    for (const share of axial.shares) expect(Math.abs(share - 0.5)).toBeLessThan(TESSELLATION_SHARE);
  });
}

test('C: in an oblique cylinder, through the diameter AB: parallel to OO₁, perpendicular to the base; perpendicular to OO₁', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openCylinder(page, '0,8');
  // A at 90°, B opposite it: AB along Y, across the lean along X.
  await rimPoint(page, '90');
  await (await shown(page, page.getByRole('button', { name: 'Діаметр основи', exact: true }))).click();
  await page.locator(`#${ID}-diameter-through`).selectOption({ label: 'A' });
  await page.getByRole('button', { name: 'Побудувати діаметр', exact: true }).click();
  await builderCondition(page, { label: 'Діаметр основи BA' }, 'Містить відрізок');
  await builderCondition(page, 'a:axis', 'Паралельна до осі');
  const along = await exported(page);
  // Holds AB and the direction v = (0,8; 0; 2)·r: leaning with the axis, n ∝ (B − A) × v.
  expect(along.section).toMatchObject({ type: 'axis-parallel', offsetPercent: 0, directionDeg: 180 });
  await page.getByRole('button', { name: /^Видалити умову «Паралельна до прямої OO₁/ }).click();
  await builderCondition(page, 'r:lower-base', 'Перпендикулярна до площини');
  const upright = await exported(page);
  // Upright through AB: the plane x = 0, a different plane, which holds only the axis's lower point; vertical, it rises
  // along ±X alike.
  expect(upright.section).toMatchObject({ type: 'oblique', inclinationDeg: 90, positionPercent: 0 });
  expect([0, 180]).toContain(upright.section.directionDeg);
  // Perpendicular to the axis: n ∥ v, at the angle atan(0,8/2) to the base, not parallel to it.
  await page
    .getByRole('button', { name: /^Видалити умову/ })
    .first()
    .click();
  await page
    .getByRole('button', { name: /^Видалити умову/ })
    .first()
    .click();
  await builderCondition(page, 'a:axis', 'Перпендикулярна до осі');
  const across = await exported(page);
  expect(across.section.type).toBe('oblique');
  expect(across.section.inclinationDeg).toBeCloseTo((Math.atan(0.8 / 2) * 180) / Math.PI, 6);
  expect(across.section.directionDeg).toBeCloseTo(180, 6);
});

test('D: through the chord AB of the lower base at 30° to it: two positions, the sliver refused at the print scale, the other cut', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openCylinder(page);
  await rimPoint(page, '60');
  await rimPoint(page, '120');
  await (await shown(page, page.getByRole('button', { name: 'Хорда чи відрізок', exact: true }))).click();
  await page.locator(`#${ID}-chord-from`).selectOption({ label: 'A' });
  await page.locator(`#${ID}-chord-to`).selectOption({ label: 'B' });
  await page.getByRole('button', { name: 'Побудувати відрізок', exact: true }).click();
  await builderCondition(page, { label: 'Відрізок AB — хорда основи' }, 'Містить відрізок');
  await builderCondition(page, 'r:lower-base', 'Під кутом до площини');
  await (await entry(page, 'Кут між площинами, °')).fill('30');
  const positions = page.getByRole('radio', { name: /^Положення [12]:/ });
  await expect(positions).toHaveCount(2);
  // Both positions hold the chord in the lower base, a section bounded by that chord, not a whole ellipse. One rises over the
  // cylinder's middle and cuts it; the other over the small segment beyond AB, a sliver the print scale refuses: said beside
  // the builder, kept, and recovered by choosing the other position.
  const parts = page.getByRole('button', { name: /^Завантажити частини/ });
  const limit = page.locator(`#${ID}-limit`);
  const refused: boolean[] = [];
  for (const index of [0, 1]) {
    await positions.nth(index).check();
    await expect
      .poll(async () => (await limit.count()) > 0 || ((await parts.count()) > 0 && (await parts.isEnabled())), {
        timeout: 30_000,
      })
      .toBe(true);
    refused.push((await limit.count()) > 0);
  }
  expect(refused.filter(Boolean)).toHaveLength(1);
  await positions.nth(refused.indexOf(false)).check();
  await expect(limit).toHaveCount(0);
  const file = await exported(page);
  expect(file.section).toMatchObject({ type: 'oblique', inclinationDeg: 30 });
  expect(file.shares).toHaveLength(2);
});

test('E: a second parallel section: three parts, also inclined on an oblique cylinder; the identities kept', async ({ page }) => {
  test.setTimeout(90_000);
  await openCylinder(page, '0,8');
  await (await entry(page, 'Кут до площини основи')).fill('20');
  await (await entry(page, 'Напрям нахилу')).fill('60');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  const file = await exported(page);
  expect(file.section).toMatchObject({ type: 'oblique', inclinationDeg: 20, directionDeg: 60 });
  expect(file.section.secondPositionPercent).toBeDefined();
  expect(file.shares).toHaveLength(3);
  expect(file.shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 9);
  await (await shown(page, page.getByRole('button', { name: 'Прибрати другий переріз', exact: true }))).click();
  expect((await exported(page)).shares).toHaveLength(2);
});

test('G: coincident points, a base’s own plane and a tangent plane are named; nothing dropped, recoverable', async ({ page }) => {
  await openCylinder(page);
  await rimPoint(page, '30');
  await rimPoint(page, '30');
  await expect(page.getByText('Таку побудову вже додано; її вибрано.').first()).toBeVisible();
  await expect(page.locator('[data-helper]')).toHaveCount(1);
  // The lower base's own plane cuts nothing.
  await builderCondition(page, 'r:lower-base', 'Паралельна площині');
  await (await entry(page, 'Від нижньої основи')).fill('0');
  await expect(await status(page)).toContainText('збігається з площиною нижньої основи');
  await expect(anyDownload(page)).toBeDisabled();
  // At 5 % of h the lower part is too thin for the print scale: said beside the builder, the plane kept, recovered inward.
  await (await entry(page, 'Від нижньої основи')).fill('5');
  await expect(page.locator(`#${ID}-limit`)).toContainText('від 10 % до 90 %');
  await expect(await entry(page, 'Від нижньої основи')).toHaveValue('5');
  await expect(anyDownload(page)).toBeDisabled();
  await (await entry(page, 'Від нижньої основи')).fill('40');
  await expect(anyDownload(page)).toBeEnabled({ timeout: 30_000 });
  // Parallel to the axis at r from it: tangent along a generatrix.
  await page.getByRole('button', { name: /^Видалити умову/ }).click();
  await builderCondition(page, 'a:axis', 'Паралельна до осі');
  await (await entry(page, 'Зміщення від осі')).fill('100');
  await expect(await status(page)).toContainText('лише дотикається до циліндра');
  await expect(anyDownload(page)).toBeDisabled();
  await (await entry(page, 'Зміщення від осі')).fill('30');
  await expect(anyDownload(page)).toBeEnabled({ timeout: 30_000 });
});

for (const [name, width] of [
  ['narrow phone', 360],
  ['desktop', 1366],
] as const) {
  test(`the cylinder's builder fits without horizontal scrolling with a tool open (${name}), in both themes`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await openCylinder(page);
    await (await shown(page, page.getByRole('button', { name: 'Точка на колі основи', exact: true }))).click();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    await page.getByRole('button', { name: /^(Темна|Світла) тема$/ }).click();
    await expect(page.locator(`#${ID}-sphere-tool`)).toBeVisible();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
  });
}

test('a tap on a base circle places a point there, at a whole degree, and does not move the camera', async ({ page }) => {
  await openCylinder(page);
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await (await shown(page, page.getByRole('button', { name: 'Точка на колі основи', exact: true }))).click();
  const target = () =>
    page.locator('model-viewer').evaluate((element) => {
      const viewer = element as unknown as { getCameraTarget(): { x: number; y: number; z: number } };
      const { x, y, z } = viewer.getCameraTarget();
      return [x, y, z].map((value) => value.toFixed(6)).join(' ');
    });
  const before = await target();
  // The φ = 0° arrow's end lies just beyond the lower circle's point at 0°: a tap at the circle there picks it.
  const circle = page.locator('svg.overlay line[data-guide-plane="lower-base"]').first();
  const box = await circle.boundingBox();
  if (box === null) throw new Error('no circle on screen');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('[data-helper]').first()).toContainText(/^Точка A на колі (нижньої|верхньої) основи \(φ = \d+°\)/);
  expect(await target()).toBe(before);
  // Shared with the polyhedra's builder: a sphere's no longer, nothing of the polygon is offered.
  await expect(page.locator('svg.overlay circle.builder-point')).toHaveCount(3);
});

/** The overlay's section outlines: their corners on screen, as the drawing has them. */
const outlinePoints = async (page: Page) =>
  page.locator('svg.overlay polygon.section').evaluateAll((polygons) =>
    polygons.map((polygon) =>
      (polygon.getAttribute('points') ?? '')
        .trim()
        .split(/\s+/)
        .filter((pair) => pair !== '')
        .map((pair) => pair.split(',').map(Number) as [number, number]),
    ),
  );

for (const [name, offset] of [
  ['right', undefined],
  ['oblique', '0,8'],
] as const) {
  test(`O and O₁ (reported): ${name}: through A, O and O₁, by the list and on the model, is axial; again after a new height and lean`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await openCylinder(page, offset);
    await rimPoint(page, '90');
    await builderCondition(page, { label: 'Точка A (на колі нижньої основи, φ = 90°)' }, 'Площина проходить через точку');
    // O by the list: the lower base's centre, never «no centre».
    await builderCondition(page, 'p:lower-base-centre', 'Площина проходить через точку');
    await expect(page.getByText('Центра O в цього тіла немає.')).toHaveCount(0);
    await expect(await status(page)).toContainText('обертання навколо прямої');
    // O₁ by a tap on the model: the same element as «Точка O₁» in the list.
    const upper = page.locator('svg.overlay circle.builder-point[data-point="upper-base-centre"]');
    const box = await upper.boundingBox();
    if (box === null) throw new Error('O₁ is not drawn');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(`#${ID}-element-list`)).toHaveValue('p:upper-base-centre');
    await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
    await expect(await status(page)).toHaveText('Площину визначено однозначно.');
    const axial = await exported(page);
    expect(['vertical', 'axis-parallel']).toContain(axial.section.type);
    expect(axial.section.offsetPercent).toBe(0);
    for (const share of axial.shares) expect(Math.abs(share - 0.5)).toBeLessThan(TESSELLATION_SHARE);
    // A new height and lean: the centres are the new ones, the plane still axial.
    await openSection(page, 'Висота');
    await (await entry(page, 'Висота h')).fill('3');
    await openSection(page, 'Нахил');
    await (await entry(page, 'Зміщення верхньої основи')).fill('1,2');
    await expect(await status(page)).toHaveText('Площину визначено однозначно.');
    const again = await exported(page);
    expect(again.section.offsetPercent).toBe(0);
    for (const share of again.shares) expect(Math.abs(share - 0.5)).toBeLessThan(TESSELLATION_SHARE);
    expect(errors).toEqual([]);
  });
}

test('a point at the midpoint of OO₁ and the plane perpendicular to OO₁ through it: halves of a right cylinder', async ({
  page,
}) => {
  await openCylinder(page);
  await (await shown(page, page.getByRole('button', { name: 'Точка на відрізку', exact: true }))).click();
  await page.locator(`#${ID}-point-edge`).selectOption({ label: 'Вісь OO₁' });
  await page.getByRole('radio', { name: 'Середина' }).check();
  await page.getByRole('button', { name: 'Додати точку', exact: true }).click();
  await builderCondition(page, { label: 'Точка M (середина OO₁)' }, 'Площина проходить через точку');
  await builderCondition(page, 'a:axis', 'Перпендикулярна до осі');
  const file = await exported(page);
  expect(file.section).toEqual({ type: 'parallel-to-bases', positionPercent: 50 });
  for (const share of file.shares) expect(Math.abs(share - 0.5)).toBeLessThan(TESSELLATION_SHARE);
});

for (const [name, route] of [
  ['parallel to the lower base', 'base'],
  ['perpendicular to OO₁ of a right cylinder', 'axis'],
] as const) {
  test(`the section disk (reported): ${name}: drawn as a closed outline at each position, following it, in both themes`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await openCylinder(page);
    if (route === 'base') await builderCondition(page, 'r:lower-base', 'Паралельна площині');
    else await builderCondition(page, 'a:axis', 'Перпендикулярна до осі');
    const field = await entry(page, 'Від нижньої основи');
    let previous: number | undefined;
    for (const position of ['30', '50', '70']) {
      await field.fill(position);
      await previewViewport(page).scrollIntoViewIfNeeded();
      await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
      // One outline, not the plane's square: a closed polygon of the cut's many corners, an ellipse on screen.
      const [outline, ...rest] = await outlinePoints(page);
      expect(rest).toHaveLength(0);
      expect(outline?.length ?? 0).toBeGreaterThanOrEqual(32);
      const ys = (outline ?? []).map(([, y]) => y);
      const middle = (Math.min(...ys) + Math.max(...ys)) / 2;
      // Higher sections are drawn higher on screen: the outline moved with the position, none left behind.
      if (previous !== undefined) expect(middle).toBeLessThan(previous);
      previous = middle;
      const file = await exported(page);
      // The file is cut where the outline is drawn: at that height, a disc of the whole radius.
      expect(file.section).toEqual({ type: 'parallel-to-bases', positionPercent: Number(position) });
      expect(Math.abs((file.shares[0] as number) - Number(position) / 100)).toBeLessThan(TESSELLATION_SHARE);
    }
    await page.getByRole('button', { name: /^(Темна|Світла) тема$/ }).click();
    expect((await outlinePoints(page))[0]?.length ?? 0).toBeGreaterThanOrEqual(32);
  });
}
