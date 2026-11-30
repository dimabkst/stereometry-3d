import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import {
  findMeshDefects,
  type MeshMeasurements,
  measureMesh,
  type TriangleMesh,
  vertexAt,
  vertexCount,
} from '../../packages/engine/src/mesh.ts';
import {
  collectErrors,
  coneCut,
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

const POSITION = 'Від основи';

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const slider = (page: Page, label: string) => shown(page, page.getByRole('slider', { name: `${label}: повзунок`, exact: true }));
const separation = (page: Page) => shown(page, page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }));

async function chooseCut(page: Page): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  await coneCut(page, 'Паралельно основі');
  await openAllSections(page);
}

async function expectReady(page: Page, size = '80 × 80 × 80 мм'): Promise<void> {
  await expect(dimensionsLine(page)).toHaveText(`Габарити в зборі: ${size}`, { timeout: 30_000 });
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled();
}

/** Downloads the print file: closed objects on the bed, 5 mm apart along X, in millimetres. */
async function download(page: Page): Promise<{ names: string[]; meshes: TriangleMesh[]; objects: MeshMeasurements[] }> {
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  expect(file.suggestedFilename()).toBe('cone-parallel-section.3mf');
  const { model } = readThreeMf(new Uint8Array(await readFile(await file.path())));
  expect(model.unit).toBe('millimeter');
  const objects = model.objects.map(({ mesh }) => {
    expect(findMeshDefects(mesh)).toEqual([]);
    return measureMesh(mesh);
  });
  objects.forEach((object, index) => {
    expect(object.bounds.min[2]).toBe(0);
    if (index > 0) expect(Math.abs(object.bounds.min[0] - (objects[index - 1]?.bounds.max[0] ?? 0) - 5)).toBeLessThan(1e-3);
  });
  return { names: model.objects.map(({ name }) => name), meshes: model.objects.map(({ mesh }) => mesh), objects };
}

const viewerSize = async (page: Page) => {
  const { x, y, z } = await modelViewer(page).evaluate((element) => (element as unknown as ModelViewerElement).getDimensions());
  return [x * 1000, y * 1000, z * 1000] as const;
};

test('cone: a section parallel to the base gives a frustum on its base and a smaller cone standing on the cut', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await chooseCut(page);
  await expectReady(page);
  // Since stage 8 the cone has its section builder, no list of section types.
  await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
  await expect(await entry(page, POSITION)).toHaveValue('50');
  await expect(sectionStatus(page)).toContainText('один переріз');
  const { names, objects, meshes } = await download(page);
  expect(names).toEqual(['cone-lower-part', 'cone-upper-part']);
  const [lower, upper] = objects as [MeshMeasurements, MeshMeasurements];
  expect(lower.size).toEqual([expect.closeTo(80, 1), expect.closeTo(80, 1), expect.closeTo(40, 1)]);
  expect(upper.size).toEqual([expect.closeTo(40, 1), expect.closeTo(40, 1), expect.closeTo(40, 1)]);
  expect(upper.volume / (lower.volume + upper.volume)).toBeCloseTo(1 / 8, 4);
  // Apex up: one vertex at the top of the upper part.
  const top = meshes[1] as TriangleMesh;
  const atTop = Array.from({ length: vertexCount(top) }, (_, vertex) => vertexAt(top, vertex)).filter(
    ([, , z]) => Math.abs(z - upper.bounds.max[2]) < 1e-3,
  );
  expect(atTop).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('its position moves in steps of 5 over the height; outside 10–90 % a print limit is said beside the builder', async ({
  page,
}) => {
  await chooseCut(page);
  await expectReady(page);
  await page.getByRole('button', { name: `${POSITION}: збільшити`, exact: true }).click();
  await expect(await entry(page, POSITION)).toHaveValue('55');
  await (await slider(page, POSITION)).focus();
  await page.keyboard.press('End');
  await expect(await entry(page, POSITION)).toHaveValue('100');
  await page.keyboard.press('Home');
  await expect(await entry(page, POSITION)).toHaveValue('0');
  await (await entry(page, POSITION)).fill('9');
  await expect(page.locator('#cone-builder-limit')).toContainText('від 10 % до 90 %');
  await expect(page.getByRole('button', { name: /^Завантажити (частини · )?3MF$/ })).toBeDisabled();
  await (await entry(page, POSITION)).fill('37,5');
  await expectReady(page);
  const { objects } = await download(page);
  expect(objects[0]?.size[2]).toBeCloseTo(30, 1);
});

for (const [connector, count, objectCount] of [
  ['Ластівчин хвіст', undefined, 2],
  ['Виступ і отвір', '1', 2],
  ['Виступ і отвір', '2', 2],
  ['Знімні штифти', '1', 3],
  ['Знімні штифти', '2', 4],
] as const) {
  test(`${connector}${count === undefined ? '' : ` × ${count}`}: separate objects, also on an oblique cone`, async ({ page }) => {
    const errors = collectErrors(page);
    await chooseCut(page);
    await expectReady(page);
    await (await figureField(page, 'Тип кріплення')).selectOption({ label: connector });
    if (count !== undefined) await (await entry(page, 'Кількість')).selectOption({ label: count });
    await expectReady(page);
    expect((await download(page)).objects).toHaveLength(objectCount);
    await openSection(page, 'Нахил');
    // So strong a lean takes some of these connectors only lower down, where the section stays over their holes.
    await (await entry(page, POSITION)).fill('25');
    await (await entry(page, 'Зміщення вершини')).fill('2');
    await expectReady(page, '80 × 53,3 × 53,3 мм');
    expect((await download(page)).objects).toHaveLength(objectCount);
    expect(errors).toEqual([]);
  });
}

test('a hole that fits at the section but not deeper in keeps its settings, explains itself and blocks the export', async ({
  page,
}) => {
  await chooseCut(page);
  await expectReady(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Виступ і отвір' });
  await (await entry(page, POSITION)).fill('80');
  await expectReady(page);
  await (await entry(page, 'Висота виступу, мм')).fill('12');
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).getByText(/конус звужується/).first()).toBeVisible();
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).getByText(/Зараз допустимо/).first()).toBeVisible();
  await expect(partsButton(page)).toBeDisabled();
  await expect(await entry(page, 'Висота виступу, мм')).toHaveValue('12');
  await expect(await figureField(page, 'Тип кріплення')).toHaveValue('plug');
  // Lowering the cut repairs it.
  await (await entry(page, POSITION)).fill('50');
  await expectReady(page);
  await expect(await entry(page, 'Висота виступу, мм')).toHaveValue('12');
});

test('near the apex no connector value may fit: the controls say so and smooth surfaces remain', async ({ page }) => {
  await chooseCut(page);
  await expectReady(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Виступ і отвір' });
  await (await entry(page, POSITION)).fill('90');
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).getByText(/^Кріплення не вміщується/)).toBeVisible();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(page.getByLabel('Діаметр вихідного кола, мм', { exact: true })).toHaveCount(0);
  await expect(partsButton(page)).toBeDisabled();
  await (await shown(page, page.getByRole('button', { name: 'Обрати «Без кріплення»', exact: true }))).click();
  await expectReady(page);
  const { objects } = await download(page);
  expect(objects).toHaveLength(2);
});

test('a new maximum dimension scales the parts together, and a reset keeps it', async ({ page }) => {
  await chooseCut(page);
  await (await entry(page, POSITION)).fill('25');
  await expectReady(page);
  const { objects: small } = await download(page);
  await (await entry(page, 'Найбільший габарит')).fill('160');
  await expectReady(page, '160 × 160 × 160 мм');
  await expect(await entry(page, POSITION)).toHaveValue('25');
  const { objects: large } = await download(page);
  expect(large[1]?.size[2]).toBeCloseTo(2 * (small[1]?.size[2] ?? 0), 1);
  await (await resetButton(page)).click();
  await expect(await entry(page, 'Найбільший габарит')).toHaveValue('160');
  await expect(page.getByRole('button', { name: 'Додати переріз', exact: true })).toBeVisible();
  await coneCut(page, 'Паралельно основі');
  await openAllSections(page);
  await expect(await entry(page, POSITION)).toHaveValue('50');
});

test('separating lifts the upper part, or slides it off the tongue, only in the preview', async ({ page }) => {
  await chooseCut(page);
  await expectReady(page);
  // glTF Y is up: 80 mm plus the 12 mm gap, and the outlines' small lift.
  const lifted = await viewerSize(page);
  expect(lifted[1]).toBeGreaterThan(90);
  expect(lifted[1]).toBeLessThan(93);
  expect(lifted[2]).toBeLessThan(82);
  await (await separation(page)).uncheck();
  await expect.poll(async () => (await viewerSize(page))[1]).toBeLessThan(82);
  await (await separation(page)).check();
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Ластівчин хвіст' });
  await expectReady(page);
  // The upper part moves along +Y, which is glTF −Z: past the tongue, in the plane.
  await expect.poll(async () => (await viewerSize(page))[2], { timeout: 30_000 }).toBeGreaterThan(90);
  expect((await viewerSize(page))[1]).toBeLessThan(82);
});

test('a strong lean refuses a connector with an explanation at a position where its section has moved away', async ({ page }) => {
  await chooseCut(page);
  await expectReady(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Ластівчин хвіст' });
  await expectReady(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення вершини')).fill('2');
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).locator('.field-error').first()).toBeVisible();
  await expect(partsButton(page)).toBeDisabled();
  await expect(await figureField(page, 'Тип кріплення')).toHaveValue('dovetail');
  await (await entry(page, POSITION)).fill('25');
  await expectReady(page, '80 × 53,3 × 53,3 мм');
});

test('selecting the cut turns neither the cone nor the camera', async ({ page }) => {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const orbit = () =>
    modelViewer(page).evaluate((element) => {
      const { theta, phi } = (element as unknown as ModelViewerElement).getCameraOrbit();
      return { theta, phi };
    });
  const direction = await orbit();
  // The section by its builder: added, removed, added again.
  for (const label of ['Додати переріз', 'Прибрати переріз', 'Додати переріз']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await openAllSections(page);
    await page.waitForTimeout(250);
    await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
    expect(await orbit()).toEqual(direction);
  }
  // Choosing another position, connector, then leaving keeps it too.
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Ластівчин хвіст' });
  await (await entry(page, POSITION)).fill('30');
  await page.waitForTimeout(250);
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  expect(await orbit()).toEqual(direction);
});

test('the cone keeps its own section settings, apart from the cylinder’s', async ({ page }) => {
  await chooseCut(page);
  await (await entry(page, POSITION)).fill('30');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  // The cylinder has its own builder, with no section yet; the cone's builder keeps its plane.
  await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Додати переріз', exact: true })).toBeVisible();
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  await expect(await entry(page, POSITION)).toHaveValue('30');
});

test('on a narrow phone every field is reachable and the page fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseCut(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await (await entry(page, 'Кількість')).selectOption({ label: '2' });
  for (const label of [
    POSITION,
    'Діаметр вихідного кола, мм',
    'Від центра до осі кріплення, мм',
    'Повна довжина штифта, мм',
    'Збільшення нижніх отворів, мм',
    'Збільшення верхніх отворів, мм',
  ]) {
    await (await slider(page, label)).scrollIntoViewIfNeeded();
    await expect(await slider(page, label)).toBeInViewport();
    await expect(await entry(page, label)).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});
