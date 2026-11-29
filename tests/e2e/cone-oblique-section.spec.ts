import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, type MeshMeasurements, measureMesh } from '../../packages/engine/src/mesh.ts';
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
  shapeSelect,
  shown,
} from './helpers.ts';

const POSITION = 'Точка на осі від основи';
const ANGLE = 'Кут до площини основи';
const DIRECTION = 'Напрям нахилу';
const STATUS = '#cone-builder-status';
const LIMIT = '#cone-builder-limit';
const anyDownload = (page: Page) => page.getByRole('button', { name: /^Завантажити (частини · )?3MF$/ });

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const slider = (page: Page, label: string) => shown(page, page.getByRole('slider', { name: `${label}: повзунок`, exact: true }));
const button = (page: Page, label: string, action: 'збільшити' | 'зменшити') =>
  page.getByRole('button', { name: `${label}: ${action}`, exact: true });

async function chooseCut(page: Page): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  await coneCut(page, 'Похилий');
  await openAllSections(page);
}

/** Through the apex, since stage 8 by «через» S in the builder, at the former first angle, 80°, rising along +X. */
async function chooseApex(page: Page): Promise<void> {
  await chooseCut(page);
  await coneCut(page, 'Через вершину');
  await openAllSections(page);
  await (await entry(page, ANGLE)).fill('80');
  await (await entry(page, DIRECTION)).fill('0');
}

async function expectReady(page: Page, size = '80 × 80 × 80 мм'): Promise<void> {
  await expect(dimensionsLine(page)).toHaveText(`Габарити в зборі: ${size}`, { timeout: 30_000 });
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled();
}

/** Downloads the print file: closed objects on the bed, 5 mm apart along X, in millimetres. */
async function download(page: Page, fileName: string): Promise<{ names: string[]; objects: MeshMeasurements[] }> {
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  expect(file.suggestedFilename()).toBe(fileName);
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
  return { names: model.objects.map(({ name }) => name), objects };
}

test('cone: an oblique section passes through a point on the axis; through the apex is a section type of its own', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await chooseCut(page);
  await expectReady(page);
  // No nested choice of what the plane passes through.
  await expect(page.getByLabel('Площина проходить через', { exact: true })).toHaveCount(0);
  // Since stage 8 the cone has its section builder, no list of section types.
  await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
  await expect(await entry(page, POSITION)).toHaveValue('50');
  await expect(await entry(page, ANGLE)).toHaveValue('45');
  await expect(await entry(page, DIRECTION)).toHaveValue('0');
  await expect(await slider(page, ANGLE)).toHaveAttribute('max', '90');
  const { names, objects } = await download(page, 'cone-oblique-section.3mf');
  expect(names).toEqual(['cone-part-1', 'cone-part-2']);
  expect(objects).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('through the apex the position hides, a valid angle starts, and 90° and the dynamic lower end are reachable', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await chooseApex(page);
  await expectReady(page);
  // Through S the position is the apex's: fixed by the condition, not typed.
  await expect(await entry(page, POSITION)).toBeDisabled();
  await expect(await entry(page, ANGLE)).toHaveValue('80');
  await expect(await entry(page, DIRECTION)).toHaveValue('0');
  await expect(await slider(page, ANGLE)).toHaveAttribute('max', '90');
  await (await slider(page, ANGLE)).focus();
  await page.keyboard.press('End');
  await expect(await entry(page, ANGLE)).toHaveValue('90');
  await expect(button(page, ANGLE, 'збільшити')).toBeDisabled();
  await expectReady(page);
  await (await entry(page, ANGLE)).fill('75');
  await expectReady(page);
  const { names, objects } = await download(page, 'cone-apex-section.3mf');
  expect(names).toEqual(['cone-part-1', 'cone-part-2']);
  // Both parts keep the apex: the full height each, standing on what they keep of the base.
  for (const object of objects) expect(object.size[2]).toBeCloseTo(80, 2);
  expect(errors).toEqual([]);
});

test('an angle that only touches the cone keeps its value, explains itself and blocks the export', async ({ page }) => {
  await chooseApex(page);
  await expectReady(page);
  // At 45° the plane through S misses the base: it only touches the cone at its apex, said by the builder.
  await (await entry(page, ANGLE)).fill('45');
  await expect(page.locator(STATUS)).toContainText('дотикається до конуса');
  await expect(anyDownload(page)).toBeDisabled();
  await expect(await entry(page, ANGLE)).toHaveValue('45');
  // At 65° it cuts off a sliver of the base: a print limit, said beside the builder.
  await (await entry(page, ANGLE)).fill('65');
  await expect(page.locator(LIMIT)).toContainText('від 68,2° до 90°');
  await expect(anyDownload(page)).toBeDisabled();
  await (await entry(page, ANGLE)).fill('91');
  await expect(page.getByText('Допустимі значення — від 0 до 90.').first()).toBeVisible();
  await (await entry(page, ANGLE)).fill('70');
  await expectReady(page);
});

test('first entry on an oblique cone takes a valid angle for that cone', async ({ page }) => {
  await chooseCut(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення вершини')).fill('1');
  await coneCut(page, 'Через вершину');
  await openAllSections(page);
  // The former first angle for this lean, now typed: a valid plane through the leaning apex.
  await (await entry(page, ANGLE)).fill('65');
  await (await entry(page, DIRECTION)).fill('0');
  await expectReady(page);
});

test('a direction against a strong lean has no angle at all: the slider is off, and nothing is changed for the user', async ({
  page,
}) => {
  await chooseApex(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення вершини')).fill('1');
  await expectReady(page);
  await expect(await entry(page, ANGLE)).toHaveValue('80');
  await (await entry(page, DIRECTION)).fill('180');
  await expect(page.locator(`${LIMIT}, ${STATUS}[role="alert"]`).first()).toBeVisible();
  await expect(anyDownload(page)).toBeDisabled();
  await expect(await entry(page, DIRECTION)).toHaveValue('180');
  await expect(await entry(page, ANGLE)).toHaveValue('80');
  await (await entry(page, DIRECTION)).fill('0');
  await expectReady(page);
  await expect(await entry(page, ANGLE)).toHaveValue('80');
});

test('switching between the inclined and the apex section destroys neither’s settings, and a reset starts over with the size kept', async ({
  page,
}) => {
  // The builder keeps one plane: the inclined one through a point of SO, then through S, each made again by its route.
  await chooseCut(page);
  await (await entry(page, POSITION)).fill('30');
  await (await entry(page, ANGLE)).fill('20');
  await expectReady(page);
  await coneCut(page, 'Через вершину');
  await openAllSections(page);
  await (await entry(page, ANGLE)).fill('85');
  await expect(await entry(page, POSITION)).toBeDisabled();
  await (await entry(page, 'Найбільший габарит')).fill('160');
  await expectReady(page, '160 × 160 × 160 мм');
  await expect(await entry(page, ANGLE)).toHaveValue('85');
  await (await resetButton(page)).click();
  await expect(await entry(page, 'Найбільший габарит')).toHaveValue('160');
  await expect(page.getByRole('button', { name: 'Додати переріз', exact: true })).toBeVisible();
  await coneCut(page, 'Похилий');
  await openAllSections(page);
  await expect(await entry(page, POSITION)).toHaveValue('50');
});

test('the plane through a point holds the whole axis at the right angle: its offset from the axis is shown instead', async ({
  page,
}) => {
  await chooseCut(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення вершини')).fill('2');
  await expectReady(page, '80 × 53,3 × 53,3 мм');
  // At 45° rising along +X through the axis's midpoint, the plane holds the whole of SO: parallel to it, offset 0.
  await expect(page.getByLabel(POSITION, { exact: true })).toHaveCount(0);
  await expect(await entry(page, 'Зміщення від осі')).toHaveValue('0');
});

for (const [connector, count, objectCount] of [
  ['Ластівчин хвіст', undefined, 2],
  ['Виступ і отвір', '1', 2],
  ['Виступ і отвір', '2', 2],
  ['Знімні штифти', '1', 3],
  ['Знімні штифти', '2', 4],
] as const) {
  test(`${connector}${count === undefined ? '' : ` × ${count}`}: separate objects, through the apex and through a point`, async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await chooseApex(page);
    await (await entry(page, ANGLE)).fill('85');
    await expectReady(page);
    await (await figureField(page, 'Тип кріплення')).selectOption({ label: connector });
    if (count !== undefined) await (await entry(page, 'Кількість')).selectOption({ label: count });
    await expectReady(page);
    expect((await download(page, 'cone-apex-section.3mf')).objects).toHaveLength(objectCount);
    await coneCut(page, 'Похилий');
    await openAllSections(page);
    await (await entry(page, POSITION)).fill('40');
    await (await entry(page, ANGLE)).fill('30');
    await expectReady(page);
    expect((await download(page, 'cone-oblique-section.3mf')).objects).toHaveLength(objectCount);
    expect(errors).toEqual([]);
  });
}

test('a hole too deep for the narrowing cone keeps its settings, explains itself and blocks the export', async ({ page }) => {
  await chooseApex(page);
  await (await entry(page, ANGLE)).fill('85');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Виступ і отвір' });
  await expectReady(page);
  await (await entry(page, 'Висота виступу, мм')).fill('28');
  await expect(
    (await shown(page, parameterSection(page, 'Кріплення'))).getByText(/змініть кут чи напрям площини/).first(),
  ).toBeVisible();
  await expect(partsButton(page)).toBeDisabled();
  await expect(await entry(page, 'Висота виступу, мм')).toHaveValue('28');
  await (await entry(page, 'Висота виступу, мм')).fill('6');
  await expectReady(page);
});

test('separating moves part 2 along the normal, or part 1 uphill past the groove, only in the preview', async ({ page }) => {
  const size = async () => {
    const { x, y, z } = await modelViewer(page).evaluate((element) => (element as unknown as ModelViewerElement).getDimensions());
    return [x * 1000, y * 1000, z * 1000] as const;
  };
  await chooseApex(page);
  await (await entry(page, ANGLE)).fill('90');
  await expectReady(page);
  // n = −X at 90°: 80 mm plus the 12 mm gap along glTF X, the height unchanged.
  await expect.poll(async () => (await size())[0], { timeout: 30_000 }).toBeGreaterThan(90);
  expect((await size())[1]).toBeLessThan(82);
  await page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }).uncheck();
  await expect.poll(async () => (await size())[0]).toBeLessThan(82);
  await page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }).check();
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Ластівчин хвіст' });
  await expectReady(page);
  // u = +Z at 90°: part 1 rises past the groove.
  await expect.poll(async () => (await size())[1], { timeout: 30_000 }).toBeGreaterThan(100);
  await (await shown(page, parameterSection(page, 'Кріплення'))).getByText('Як працює кріплення?').click();
  await expect((await shown(page, parameterSection(page, 'Кріплення'))).getByText(/вгору по схилу/)).toBeVisible();
  await expect(
    (await shown(page, parameterSection(page, 'Кріплення'))).getByText(/помітна виїмка для входу в паз/),
  ).toBeVisible();
});

test('on a narrow phone every field is reachable and the page fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseApex(page);
  await (await entry(page, ANGLE)).fill('85');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await (await entry(page, 'Кількість')).selectOption({ label: '2' });
  for (const label of [
    ANGLE,
    DIRECTION,
    'Діаметр вихідного кола, мм',
    'Від центра до осі кріплення, мм',
    'Повна довжина штифта, мм',
  ]) {
    await (await slider(page, label)).scrollIntoViewIfNeeded();
    await expect(await slider(page, label)).toBeInViewport();
    await expect(await entry(page, label)).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test('through the apex from the main selector: the plane keeps the apex as the cone grows and leans, with its connector and view', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await chooseApex(page);
  await expect(page.getByLabel('Площина проходить через', { exact: true })).toHaveCount(0);
  await expect(await entry(page, POSITION)).toBeDisabled();
  await expect(await entry(page, ANGLE)).toHaveValue('80');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Виступ і отвір' });
  await expectReady(page);
  const right = await download(page, 'cone-apex-section.3mf');
  expect(right.objects).toHaveLength(2);
  // Taller and leaning: the same kind of plane, through the apex wherever it now is, the connector and separation kept.
  await openSection(page, 'Висота');
  await (await entry(page, 'Висота h')).fill('3');
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення вершини')).fill('0,5');
  await expectReady(page, '53,3 × 53,3 × 80 мм');
  await expect(await shown(page, page.locator(STATUS))).toContainText('обертання навколо точки S');
  await expect(await figureField(page, 'Тип кріплення')).toHaveValue('plug');
  await expect(await shown(page, page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }))).toBeChecked();
  expect((await download(page, 'cone-apex-section.3mf')).objects).toHaveLength(2);
  // Back and forth: each type keeps its own fields, and the inclined one has no apex left in it.
  for (let round = 0; round < 2; round += 1) {
    await coneCut(page, 'Похилий');
    await openAllSections(page);
    await expect(await entry(page, POSITION)).toHaveValue('50');
    await coneCut(page, 'Через вершину');
    await openAllSections(page);
    await expect(await entry(page, ANGLE)).toBeVisible();
  }
  expect(errors).toEqual([]);
});
