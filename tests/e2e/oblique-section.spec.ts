import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, type MeshMeasurements, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  collectErrors,
  cylinderCut,
  dimensionsLine,
  figureField,
  type ModelViewerElement,
  modelViewer,
  openAllSections,
  openSection,
  parameterSection,
  previewViewport,
  resetButton,
  sectionStatus,
  shapeSelect,
  shown,
} from './helpers.ts';

const POSITION = 'Точка на осі від нижньої основи';
const ANGLE = 'Кут до площини основи';
const DIRECTION = 'Напрям нахилу';

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const slider = (page: Page, label: string) => shown(page, page.getByRole('slider', { name: `${label}: повзунок`, exact: true }));
const separation = (page: Page) => shown(page, page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }));

async function chooseOblique(page: Page): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  await cylinderCut(page, 'Похилий');
  await openAllSections(page);
}

async function expectReady(page: Page, size = '80 × 80 × 80 мм'): Promise<void> {
  // On a narrow page the fields lie below the preview: it loads its model once it is in view again.
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(dimensionsLine(page)).toHaveText(`Габарити в зборі: ${size}`, { timeout: 30_000 });
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled();
}

/** Downloads the print file: closed objects on the bed, 5 mm apart along X. */
async function download(page: Page): Promise<{ names: string[]; objects: MeshMeasurements[]; section: Record<string, unknown> }> {
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const section = JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string).sourceModel.section;
  if (section.type === 'oblique') expect(file.suggestedFilename()).toBe('cylinder-oblique-section.3mf');
  const { model } = readThreeMf(bytes);
  expect(model.unit).toBe('millimeter');
  const objects = model.objects.map(({ mesh }) => {
    expect(findMeshDefects(mesh)).toEqual([]);
    return measureMesh(mesh);
  });
  objects.forEach((object, index) => {
    expect(object.bounds.min[2]).toBe(0);
    if (index > 0) expect(Math.abs(object.bounds.min[0] - (objects[index - 1]?.bounds.max[0] ?? 0) - 5)).toBeLessThan(1e-3);
  });
  return { names: model.objects.map(({ name }) => name), objects, section };
}

const viewerSize = async (page: Page) => {
  const { x, y, z } = await modelViewer(page).evaluate((element) => (element as unknown as ModelViewerElement).getDimensions());
  return [x * 1000, y * 1000, z * 1000] as const;
};

test('cylinder: an oblique section starts at the default plane and exports two parts at their own size', async ({ page }) => {
  const errors = collectErrors(page);
  await chooseOblique(page);
  await expectReady(page);
  await expect(await entry(page, POSITION)).toHaveValue('50');
  await expect(await entry(page, ANGLE)).toHaveValue('45');
  await expect(await entry(page, DIRECTION)).toHaveValue('0');
  await expect(sectionStatus(page)).toContainText('один переріз');
  // Since stage 7 the cylinder has its section builder, no list of section types.
  await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
  const { names, objects } = await download(page);
  expect(names).toEqual(['cylinder-part-1', 'cylinder-part-2']);
  // Each part stands on the base it kept: 80 mm wide and deep, and the cut's ends rise to the whole height.
  for (const object of objects) {
    expect(object.size[0]).toBeCloseTo(80, 1);
    expect(object.size[1]).toBeCloseTo(80, 1);
    expect(object.size[2]).toBeCloseTo(80, 1);
  }
  const whole = Math.PI * 40 ** 2 * 80;
  expect(((objects[0]?.volume ?? 0) + (objects[1]?.volume ?? 0)) / whole).toBeCloseTo(1, 2);
  expect(errors).toEqual([]);
});

test('its fields keep the slider’s bounds and steps, and typed values within them', async ({ page }) => {
  await chooseOblique(page);
  await expectReady(page);
  await page.getByRole('button', { name: `${ANGLE}: збільшити`, exact: true }).click();
  await expect(await entry(page, ANGLE)).toHaveValue('50');
  await page.getByRole('button', { name: `${POSITION}: зменшити`, exact: true }).click();
  await expect(await entry(page, POSITION)).toHaveValue('45');
  await (await entry(page, ANGLE)).fill('47,5');
  await expectReady(page);
  await page.getByRole('button', { name: `${ANGLE}: збільшити`, exact: true }).click();
  await expect(await entry(page, ANGLE)).toHaveValue('50');
  // The builder's angle runs from 0°, parallel to the bases, to 90°; a value beyond is refused where it is typed.
  await (await entry(page, ANGLE)).fill('91');
  await expect(page.getByText('Допустимі значення — від 0 до 90.').first()).toBeVisible();
  await (await entry(page, ANGLE)).fill('60');
  // The axis's point of a plane that still cuts the cylinder at this angle; far beyond it, the plane would miss it.
  await (await entry(page, POSITION)).fill('-1000');
  await expect(page.getByText(/^Допустимі значення — від -?\d+ до \d+\.$/).first()).toBeVisible();
  await (await entry(page, POSITION)).fill('70');
  await (await entry(page, DIRECTION)).fill('361');
  await expect(page.getByText('Допустимі значення — від 0 до 360.').first()).toBeVisible();
  await (await entry(page, DIRECTION)).fill('360');
  await expectReady(page);
  const { section } = await download(page);
  expect(section).toEqual({ type: 'oblique', positionPercent: 70, inclinationDeg: 60, directionDeg: 0 });
});

test('the direction: 360° stays on the slider, its model is the one of 0°, and the camera does not change the plane', async ({
  page,
}) => {
  await chooseOblique(page);
  await expectReady(page);
  const { objects: start } = await download(page);
  await (await slider(page, DIRECTION)).focus();
  await page.keyboard.press('End');
  await expect(await entry(page, DIRECTION)).toHaveValue('360');
  // The same model: it stays ready, and the file is the same one.
  await expectReady(page);
  await expect(await entry(page, DIRECTION)).toHaveValue('360');
  const { objects: end } = await download(page);
  expect(end.map(({ volume }) => volume)).toEqual(start.map(({ volume }) => volume));
  await (await slider(page, DIRECTION)).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(await entry(page, DIRECTION)).toHaveValue('355');
  await expectReady(page);
});

test('a plane that contains the whole axis has no point of it to give: its offset from the axis is shown instead', async ({
  page,
}) => {
  await chooseOblique(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення верхньої основи')).fill('2');
  await expectReady(page, '80 × 40 × 40 мм');
  // At 45°, rising along +X, the plane through the axis's midpoint holds the whole axis of this cylinder: parallel to it, its
  // field is the offset from the axis, 0, not a point of the axis.
  await expect(page.getByLabel(POSITION, { exact: true })).toHaveCount(0);
  await expect(await entry(page, 'Зміщення від осі')).toHaveValue('0');
  const { objects, section } = await download(page);
  expect(section).toMatchObject({ type: 'axis-parallel', offsetPercent: 0 });
  expect((objects[0]?.volume ?? 0) / (objects[1]?.volume ?? 1)).toBeCloseTo(1, 3);
  await (await entry(page, ANGLE)).fill('50');
  await expect(page.getByLabel('Зміщення від осі', { exact: true })).toHaveCount(0);
  await expect(await entry(page, POSITION)).toBeEnabled();
});

for (const [connector, count, objectCount] of [
  ['Ластівчин хвіст', undefined, 2],
  ['Виступ і отвір', '1', 2],
  ['Виступ і отвір', '2', 2],
  ['Знімні штифти', '1', 3],
  ['Знімні штифти', '2', 4],
] as const) {
  test(`${connector}${count === undefined ? '' : ` × ${count}`}: separate objects in a turned plane`, async ({ page }) => {
    const errors = collectErrors(page);
    await chooseOblique(page);
    await (await entry(page, DIRECTION)).fill('60');
    await expectReady(page);
    await (await figureField(page, 'Тип кріплення')).selectOption({ label: connector });
    if (count !== undefined) await (await entry(page, 'Кількість')).selectOption({ label: count });
    await expectReady(page);
    const { objects, names } = await download(page);
    expect(objects).toHaveLength(objectCount);
    expect(names.slice(0, 2)).toEqual(['cylinder-part-1', 'cylinder-part-2']);
    expect(errors).toEqual([]);
  });
}

test('the connector’s fields are in millimetres of the actual section, and name the parts by number', async ({ page }) => {
  await chooseOblique(page);
  await expectReady(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Ластівчин хвіст' });
  // 50 % of the section's 113,137 mm along the plane.
  await expect(await entry(page, 'Довжина виступу, мм')).toHaveValue('56,569');
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).getByText('Як працює кріплення?')).toBeVisible();
  await (await shown(page, parameterSection(page, 'Кріплення'))).getByText('Як працює кріплення?').click();
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).getByText(/вниз по схилу до упора/)).toBeVisible();
  // A flatter plane has a shorter section: the stored percentage keeps the tongue's share.
  await (await entry(page, ANGLE)).fill('30');
  await expectReady(page);
  await expect(await entry(page, 'Довжина виступу, мм')).toHaveValue('46,188');
  await (await entry(page, 'Довжина виступу, мм')).fill('300');
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).getByText(/Зараз допустимо від/)).toBeVisible();
  await expect(partsButton(page)).toBeDisabled();
});

test('a new maximum dimension keeps the plane, and a reset restores its defaults with the size kept', async ({ page }) => {
  await chooseOblique(page);
  await (await entry(page, POSITION)).fill('35');
  await (await entry(page, ANGLE)).fill('55');
  await (await entry(page, DIRECTION)).fill('120');
  await expectReady(page);
  const { objects: small } = await download(page);
  await (await entry(page, 'Найбільший габарит')).fill('160');
  await expectReady(page, '160 × 160 × 160 мм');
  await expect(await entry(page, POSITION)).toHaveValue('35');
  await expect(await entry(page, ANGLE)).toHaveValue('55');
  await expect(await entry(page, DIRECTION)).toHaveValue('120');
  const { objects: large } = await download(page);
  // Twice the size holds eight times the volume, within what the finer circle adds.
  expect((large[0]?.volume ?? 0) / (small[0]?.volume ?? 1)).toBeCloseTo(8, 1);
  await (await resetButton(page)).click();
  await expect(await entry(page, 'Найбільший габарит')).toHaveValue('160');
  await expect(page.getByRole('button', { name: 'Додати переріз', exact: true })).toBeVisible();
  await cylinderCut(page, 'Похилий');
  await openAllSections(page);
  await expect(await entry(page, POSITION)).toHaveValue('50');
  await expect(await entry(page, ANGLE)).toHaveValue('45');
  await expect(await entry(page, DIRECTION)).toHaveValue('0');
});

test('separating moves part 2 along the normal, or the tongue’s part uphill, and only in the preview', async ({ page }) => {
  await chooseOblique(page);
  await expectReady(page);
  // glTF X and up are the plane's q and Z: n = (−sin 45°, 0, cos 45°) moves part 2 by the 12 mm gap along both.
  const gap = 0.15 * 80 * Math.SQRT1_2;
  const lift = 0.002 * Math.hypot(80, 80, 80) * 2;
  const separated = await viewerSize(page);
  expect(separated[0]).toBeCloseTo(80 + gap + lift, 0);
  expect(separated[1]).toBeCloseTo(80 + gap + lift, 0);
  await (await separation(page)).uncheck();
  await expect.poll(async () => (await viewerSize(page))[0]).toBeLessThan(85);
  await (await separation(page)).check();
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Ластівчин хвіст' });
  await expectReady(page);
  // Uphill along (cos 45°, 0, sin 45°), past the end of the groove: far beyond the normal's gap, both ways up.
  await expect.poll(async () => (await viewerSize(page))[0], { timeout: 30_000 }).toBeGreaterThan(110);
  expect((await viewerSize(page))[1]).toBeGreaterThan(110);
  const { names } = await download(page);
  expect(names).toHaveLength(2);
});

test('on a narrow phone every field is reachable and the page fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseOblique(page);
  await expectReady(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await expectReady(page);
  for (const label of [POSITION, ANGLE, DIRECTION]) {
    await (await entry(page, label)).scrollIntoViewIfNeeded();
    await expect(await entry(page, label)).toBeInViewport();
    await (await slider(page, label)).scrollIntoViewIfNeeded();
    await expect(await slider(page, label)).toBeInViewport();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});
