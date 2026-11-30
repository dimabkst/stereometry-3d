import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, type MeshMeasurements, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  collectErrors,
  dimensionsLine,
  figureField,
  openAllSections,
  openSection,
  previewViewport,
  sectionStatus,
  shapeSelect,
  shown,
  startBuilder,
} from './helpers.ts';

/**
 * A cylinder's two sections through a shared generatrix, by its section builder (stage 7): points A, B, C of the lower base's
 * circle, the generatrix AA₁, the first section «Містить» AA₁ «через» B, «Додати переріз через ту саму твірну» «через» C or at
 * an exact angle to the first, and the closing plane through BB₁ and CC₁, which leaves the prism ABCA₁B₁C₁.
 */
const ID = 'cylinder-builder';
const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const anyDownload = (page: Page) => page.getByRole('button', { name: /^Завантажити (частини · )?3MF$/ });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const checkbox = (page: Page, label: RegExp) => page.getByRole('checkbox', { name: label });
const labels = (page: Page) => page.locator('model-viewer .point-label');
const action = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true });
const diagram = (page: Page) => page.getByRole('figure').filter({ hasText: 'Нижня основа згори' });
const readout = (page: Page) => page.locator(`#${ID}-linked-readout`);
const PRISM = (3 * Math.sqrt(3)) / (4 * Math.PI);

async function rimPoint(page: Page, angle: string): Promise<void> {
  await action(page, 'Точка на колі основи').click();
  await page.locator(`#${ID}-azimuth`).fill(angle);
  await action(page, 'Поставити точку').click();
}

/** A, B, C at 0°, 120°, 240°; AA₁; the first section through AA₁ and B; the second through AA₁, as yet free about it. */
async function chooseLinked(page: Page, leaning = false): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  if (leaning) {
    await openSection(page, 'Нахил');
    await (await entry(page, 'Зміщення верхньої основи')).fill('0,8');
  }
  await startBuilder(page);
  await openAllSections(page);
  for (const angle of ['0', '120', '240']) await rimPoint(page, angle);
  await action(page, 'Твірна').click();
  await page.locator(`#${ID}-diameter-through`).selectOption({ label: 'A' });
  await action(page, 'Побудувати твірну').click();
  await builderCondition(page, { label: 'Твірна AA₁' }, 'Містить відрізок');
  await builderCondition(page, { label: 'Точка B (на колі нижньої основи, φ = 120°)' }, 'Площина проходить через точку');
  await action(page, 'Додати переріз через ту саму твірну').click();
}

const throughC = (page: Page) =>
  builderCondition(page, { label: 'Точка C (на колі нижньої основи, φ = 240°)' }, 'Площина проходить через точку');

async function expectReady(page: Page): Promise<void> {
  await expect(dimensionsLine(page)).toContainText('Габарити в зборі:', { timeout: 30_000 });
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
}

/** The section as the file records it. */
async function sectionOf(page: Page): Promise<Record<string, unknown>> {
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  return JSON.parse(readThreeMfPart(new Uint8Array(await readFile(await file.path())), MODEL_SETTINGS_PATH) as string).sourceModel
    .section;
}

/** Downloads the print file: closed objects on the bed, in millimetres. */
async function download(page: Page, fileName: string): Promise<{ names: string[]; objects: MeshMeasurements[] }> {
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  expect(file.suggestedFilename()).toBe(fileName);
  const { model } = readThreeMf(new Uint8Array(await readFile(await file.path())));
  expect(model.unit).toBe('millimeter');
  const objects = model.objects.map(({ mesh }) => {
    expect(findMeshDefects(mesh)).toEqual([]);
    return measureMesh(mesh);
  });
  for (const object of objects) expect(object.bounds.min[2]).toBe(0);
  return { names: model.objects.map(({ name }) => name), objects };
}

test('cylinder: two sections through AA₁, B and C, then the closing one through BB₁ and CC₁, exported as separate parts', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await chooseLinked(page);
  await throughC(page);
  await expect(readout(page)).toContainText('60°');
  await expectReady(page);
  await expect(sectionStatus(page)).toContainText('два перерізи');
  // The lower base: A, B and C, AB and AC, no BC without the closing plane; no parallel second cut beside them.
  await expect(diagram(page).locator('text')).toHaveText(['A', 'B', 'C']);
  await expect(diagram(page).locator('line')).toHaveCount(2);
  await expect(action(page, 'Додати паралельний переріз')).toBeDisabled();
  const two = await download(page, 'cylinder-two-shared-generatrix-sections.3mf');
  expect(two.names).toEqual(['cylinder-middle-part', 'cylinder-part-1', 'cylinder-part-2']);
  const whole = Math.PI * 40 ** 2 * 80;
  expect(two.objects.reduce((sum, object) => sum + object.volume, 0) / whole).toBeCloseTo(1, 2);
  // Apart, the shared generatrix AA₁ is on three parts, BB₁ and CC₁ on two each.
  await action(page, 'Готово').click();
  await expect(labels(page)).toHaveText(['A', 'A', 'A', 'A₁', 'A₁', 'A₁', 'B', 'B', 'B₁', 'B₁', 'C', 'C', 'C₁', 'C₁'], {
    timeout: 30_000,
  });

  await checkbox(page, /^Замикальний переріз через BB₁ і CC₁$/).check();
  await expect(sectionStatus(page)).toContainText('три перерізи');
  await expect(diagram(page).locator('line')).toHaveCount(3);
  await expectReady(page);
  const three = await download(page, 'cylinder-three-shared-generatrix-sections.3mf');
  expect(three.names).toEqual(['cylinder-middle-part', 'cylinder-part-1', 'cylinder-part-2', 'cylinder-part-3']);
  const total = three.objects.reduce((sum, object) => sum + object.volume, 0);
  expect(total / whole).toBeCloseTo(1, 2);
  // The middle part is the prism over the inscribed equilateral triangle: 3√3/(4π) of the cylinder, within the polygon's.
  expect(Math.abs((three.objects[0]?.volume ?? 0) / total - PRISM)).toBeLessThan(5e-3);

  // One connector setting joins every outer part to the middle one at its own plane.
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Ластівчин хвіст' });
  await expectReady(page);
  const joined = await download(page, 'cylinder-three-shared-generatrix-sections.3mf');
  expect(joined.names).toEqual(['cylinder-middle-part', 'cylinder-part-1', 'cylinder-part-2', 'cylinder-part-3']);
  expect(errors).toEqual([]);
});

test('cylinder: an exact angle to the first section, two positions, the tangent one refused; B moved, the planes follow', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await chooseLinked(page);
  await builderCondition(page, 'q:0', 'Під кутом до першого перерізу');
  await (await entry(page, 'Кут між площинами, °')).fill('60');
  // At 60° from the plane through B one position holds C, the other is tangent along AA₁ (the inscribed angle of the arc AB).
  const positions = page.getByRole('radio', { name: /^Положення [12]:/ });
  await expect(positions).toHaveCount(2);
  const outcomes: string[] = [];
  for (const index of [0, 1]) {
    await positions.nth(index).check();
    outcomes.push((await page.locator(`#${ID}-linked`).getByRole('alert').count()) > 0 ? 'tangent' : 'cut');
  }
  expect(outcomes.sort()).toEqual(['cut', 'tangent']);
  await expect(anyDownload(page)).toBeDisabled();
  await positions.nth(outcomes.indexOf('cut') === 1 ? 1 : 0).check();
  await expect(page.locator(`#${ID}-linked`).getByRole('alert')).toHaveCount(0);
  await expectReady(page);
  const first = await sectionOf(page);
  expect(first).toMatchObject({ type: 'shared-generatrix', generatrixDeg: 0, firstPlaneDeg: -30, dihedralDeg: 60 });
  // B moved to 150°: the first section follows it, the second keeps its angle of 60° to it, the choice of position kept.
  await page.locator('[data-helper]').nth(1).getByRole('button', { name: 'Змінити', exact: true }).click();
  await page.locator(`#${ID}-azimuth`).fill('150');
  await action(page, 'Зберегти кут').click();
  await expect(readout(page)).toContainText('60°');
  await expectReady(page);
  const moved = await sectionOf(page);
  expect(moved).toMatchObject({ type: 'shared-generatrix', firstPlaneDeg: -15, dihedralDeg: 60 });
  // The angle changed to 40°: the second plane follows, on the same side.
  await (await entry(page, 'Кут між площинами, °')).fill('40');
  await expect(readout(page)).toContainText('40°');
  await expectReady(page);
  expect(await sectionOf(page)).toMatchObject({ firstPlaneDeg: -15, dihedralDeg: 40, otherSide: moved.otherSide });
  expect(errors).toEqual([]);
});

test('cylinder: through the same point twice the sections coincide, named, nothing to download; another point recovers', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await chooseLinked(page);
  await builderCondition(page, { label: 'Точка B (на колі нижньої основи, φ = 120°)' }, 'Площина проходить через точку');
  await expect(page.locator(`#${ID}-linked`).getByRole('alert')).toContainText('Перерізи збігаються');
  await expect(anyDownload(page)).toBeDisabled();
  await page.getByRole('button', { name: /^Видалити умову «Через точку B/ }).click();
  await throughC(page);
  await expectReady(page);
  expect(errors).toEqual([]);
});

test('cylinder: the sections through a generatrix of a leaning cylinder: the angle from their normals, the same prism', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await chooseLinked(page, true);
  await throughC(page);
  // A lean changes the angle between the planes through the same generatrices 120° apart: not the chords' 60°.
  await expect(readout(page)).toBeVisible();
  await expect(readout(page)).not.toContainText(': 60°');
  await checkbox(page, /^Замикальний переріз/).check();
  await expectReady(page);
  const { names, objects } = await download(page, 'cylinder-three-shared-generatrix-sections.3mf');
  expect(names).toEqual(['cylinder-middle-part', 'cylinder-part-1', 'cylinder-part-2', 'cylinder-part-3']);
  const total = objects.reduce((sum, object) => sum + object.volume, 0);
  // The prism over the same triangle, sheared along the axis: the same share of the cylinder.
  expect(Math.abs((objects[0]?.volume ?? 0) / total - PRISM)).toBeLessThan(5e-3);
  expect(errors).toEqual([]);
});
