import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf } from '../../packages/engine/src/export/three-mf.test-helper.ts';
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
  shapeSelect,
  shown,
} from './helpers.ts';

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const slider = (page: Page, label: string) => shown(page, page.getByRole('slider', { name: `${label}: повзунок`, exact: true }));
const separation = (page: Page) => shown(page, page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }));

async function expectPartsPreview(page: Page): Promise<void> {
  await expect(dimensionsLine(page)).toHaveText('Габарити в зборі: 80 × 80 × 80 мм', { timeout: 30_000 });
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled();
}

/** Downloads the print file: every object closed, on the bed and 5 mm after the previous one along X. */
async function download(page: Page): Promise<{ names: string[]; objects: MeshMeasurements[] }> {
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const { model } = readThreeMf(new Uint8Array(await readFile(await file.path())));
  expect(model.unit).toBe('millimeter');
  expect(model.buildItems).toEqual(model.objects.map(({ id }) => ({ objectId: id })));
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

const viewerHeightMm = async (page: Page) =>
  1000 * (await modelViewer(page).evaluate((element) => (element as unknown as ModelViewerElement).getDimensions().y));

test('cylinder: plugs and dowels sit in their own group under the section and export as independent objects', async ({
  page,
}) => {
  // Several downloads, each rebuilt and read back, and the sidebar's two screens in turn.
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  await cylinderCut(page, 'Паралельно основам');
  await openAllSections(page);

  // The connector's selector and settings form one group of the figure's screen, not of the section's.
  const cut = parameterSection(page, 'Переріз');
  await expect(cut.getByRole('button', { name: 'Як будується переріз циліндра?' })).toBeVisible();
  await expect(cut.getByLabel('Тип кріплення', { exact: true })).toHaveCount(0);
  const connector = await shown(page, parameterSection(page, 'Кріплення'));
  await expect(connector.getByLabel('Тип кріплення', { exact: true })).toHaveValue('none');
  await expect(await figureField(page, 'Тип кріплення')).toBeVisible();

  // One round plug entered by hand, in millimetres at M = 80 mm: d = 5 mm, 4 mm above the cut.
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Виступ і отвір' });
  await expect(await entry(page, 'Кількість')).toHaveValue('1');
  await (await entry(page, 'Профіль')).selectOption({ label: 'Круг' });
  await (await entry(page, 'Діаметр виступу, мм')).fill('5');
  await (await entry(page, 'Висота виступу, мм')).fill('4');
  await (await entry(page, 'Збільшення діаметра отвору, мм')).fill('0,2');
  await expect(
    connector.getByText(
      'Одне кругле кріплення дозволяє повертати половинки. Два кріплення різного діаметра задають їхнє взаємне положення.',
    ),
  ).toBeVisible();
  await expect(await shown(page, connector.getByText(/^Показано фактичні розміри кріплення\./))).toBeVisible();
  await expect(page.getByLabel('Від центра до осі кріплення, мм', { exact: true })).toHaveCount(0);
  // The ranges are what this cylinder and cut allow with the other settings: e from 2,8 mm, the straight 2 mm after both
  // 0,4 mm chamfers, to 40 − 1,2 − 0,3 mm.
  for (const [label, value, min, max] of [
    ['Діаметр виступу, мм', '5', '3', '75.703'],
    ['Висота виступу, мм', '4', '2.8', '38.5'],
    ['Збільшення діаметра отвору, мм', '0,2', '0', '1'],
  ] as const) {
    await expect(await entry(page, label)).toHaveValue(value);
    await expect(await slider(page, label)).toHaveAttribute('min', min);
    await expect(await slider(page, label)).toHaveAttribute('max', max);
  }
  await expectPartsPreview(page);
  let file = await download(page);
  expect(file.names).toEqual(['cylinder-lower-part', 'cylinder-upper-part']);
  expect(file.objects[0]?.size[2]).toBeCloseTo(44, 3);
  expect(file.objects[1]?.size[2]).toBeCloseTo(40, 3);

  // An 8 mm plug, beyond the former 6 mm limit, builds; near the upper base it no longer fits, so what is built is what
  // fits, which the field shows and a note explains, until the cut moves back.
  await (await entry(page, 'Висота виступу, мм')).fill('8');
  await expectPartsPreview(page);
  expect((await download(page)).objects[0]?.size[2]).toBeCloseTo(48, 3);
  await (await entry(page, 'Від нижньої основи')).fill('90');
  await expect(await shown(page, connector.getByText('Висоту виступу зменшено до 6,5 мм через товщину частини.'))).toBeVisible();
  await expect(await entry(page, 'Висота виступу, мм')).toHaveValue('6,5');
  await expect(await slider(page, 'Висота виступу, мм')).toHaveAttribute('max', '6.5');
  await expectPartsPreview(page);
  await (await entry(page, 'Від нижньої основи')).fill('50');
  await expect(await entry(page, 'Висота виступу, мм')).toHaveValue('8');
  await expectPartsPreview(page);
  await (await entry(page, 'Висота виступу, мм')).fill('4');
  await expectPartsPreview(page);

  // Plugs come apart along the cut's normal: the separated preview is 0,5 × 80 = 40 mm taller.
  const apart = await viewerHeightMm(page);
  await (await separation(page)).uncheck();
  await expectPartsPreview(page);
  expect(Math.abs(apart - (await viewerHeightMm(page)) - 40)).toBeLessThan(0.05);
  await (await separation(page)).check();

  // A pair adds its second diameter and the distance of its axes from the centre: 0,45 × 40 = 18 mm.
  await (await entry(page, 'Кількість')).selectOption({ label: '2' });
  await expect(await shown(page, connector.getByText('Друге кріплення: діаметр 4 мм.'))).toBeVisible();
  await expect(await entry(page, 'Від центра до осі кріплення, мм')).toHaveValue('18');
  // From (a₁ + a₂ + 1,2)/2 = 3,31 mm, the entrances 1,2 mm apart, to 1,2 mm of wall beside the larger entrance.
  await expect(await slider(page, 'Від центра до осі кріплення, мм')).toHaveAttribute('min', '3.31');
  await expect(await slider(page, 'Від центра до осі кріплення, мм')).toHaveAttribute('max', '35.751');
  await expectPartsPreview(page);
  expect((await download(page)).names).toHaveLength(2);

  // Dowels: separate objects, upright, 8 mm long, d and 0,8d wide; their own hole sizes.
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await expect(await entry(page, 'Діаметр штифта, мм')).toHaveValue('5');
  await expect(await entry(page, 'Повна довжина штифта, мм')).toHaveValue('8');
  await expect(await shown(page, connector.getByText('У кожну половинку штифт входить на 4 мм.'))).toBeVisible();
  await expect(await entry(page, 'Збільшення діаметра нижніх отворів, мм')).toHaveValue('0,4');
  await expect(await entry(page, 'Збільшення діаметра верхніх отворів, мм')).toHaveValue('0,5');
  await expect(page.getByLabel('Збільшення діаметра отвору, мм', { exact: true })).toHaveCount(0);
  await expectPartsPreview(page);
  file = await download(page);
  // Visiting every field without changing it changes nothing: the file is the same, byte for byte.
  const untouched = await (async () => {
    const [saved] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
    return readFile(await saved.path());
  })();
  for (const label of ['Діаметр штифта, мм', 'Від центра до осі кріплення, мм', 'Повна довжина штифта, мм']) {
    await (await entry(page, label)).focus();
    await (await entry(page, label)).press('Tab');
  }
  await expectPartsPreview(page);
  const [revisited] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  expect(await readFile(await revisited.path())).toEqual(untouched);
  expect(file.names).toEqual(['cylinder-lower-part', 'cylinder-upper-part', 'cylinder-dowel-1', 'cylinder-dowel-2']);
  expect(file.objects[0]?.size[2]).toBeCloseTo(40, 3);
  expect(
    file.objects.slice(2).map((object) => [object.size[0], object.size[2]].map((value) => Number(value.toFixed(3)))),
  ).toEqual([
    [5, 8],
    [4, 8],
  ]);
  // The length field is the whole dowel: 16 mm, beyond the former 12 mm limit, puts 8 mm into each part; its range
  // runs from 2·3,1 to 2·38,5 mm.
  await expect(await slider(page, 'Повна довжина штифта, мм')).toHaveAttribute('min', '6.2');
  await expect(await slider(page, 'Повна довжина штифта, мм')).toHaveAttribute('max', '77');
  await (await entry(page, 'Повна довжина штифта, мм')).fill('16');
  await expect(await shown(page, connector.getByText('У кожну половинку штифт входить на 8 мм.'))).toBeVisible();
  await expectPartsPreview(page);
  expect((await download(page)).objects[2]?.size[2]).toBeCloseTo(16, 3);
  // Near the lower base 8 mm leave too little under the lower holes: the whole length allows at most 2·6,5 mm.
  await (await entry(page, 'Від нижньої основи')).fill('10');
  await expect(await slider(page, 'Повна довжина штифта, мм')).toHaveAttribute('max', '13');
  await expect(await shown(page, connector.getByText('Довжину штифта зменшено до 13 мм через товщину частини.'))).toBeVisible();
  await expect(await entry(page, 'Повна довжина штифта, мм')).toHaveValue('13');
  await expectPartsPreview(page);
  await (await entry(page, 'Від нижньої основи')).fill('50');
  await expect(await entry(page, 'Повна довжина штифта, мм')).toHaveValue('16');
  await (await entry(page, 'Повна довжина штифта, мм')).fill('10');
  await expect(await shown(page, connector.getByText('У кожну половинку штифт входить на 5 мм.'))).toBeVisible();
  await expectPartsPreview(page);
  expect((await download(page)).objects[2]?.size[2]).toBeCloseTo(10, 3);
  // A larger print size scales the connector with the model: at M = 120 mm the same settings are 7,5 mm and 15 mm.
  await page.getByLabel('Найбільший габарит', { exact: true }).fill('120');
  await expect(await entry(page, 'Діаметр штифта, мм')).toHaveValue('7,5');
  await expect(await entry(page, 'Повна довжина штифта, мм')).toHaveValue('15');
  // The clearances stay what they were in millimetres.
  await expect(await entry(page, 'Збільшення діаметра верхніх отворів, мм')).toHaveValue('0,5');
  await expect(dimensionsLine(page)).toHaveText('Габарити в зборі: 120 × 120 × 120 мм', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const scaled = await download(page);
  expect(
    scaled.objects.slice(2).map((object) => [object.size[0], object.size[2]].map((value) => Number(value.toFixed(3)))),
  ).toEqual([
    [7.5, 15],
    [6, 15],
  ]);
  await page.getByLabel('Найбільший габарит', { exact: true }).fill('80');
  await (await entry(page, 'Повна довжина штифта, мм')).fill('8');
  await (await entry(page, 'Кількість')).selectOption({ label: '1' });
  await expectPartsPreview(page);
  expect((await download(page)).names).toEqual(['cylinder-lower-part', 'cylinder-upper-part', 'cylinder-dowel-1']);

  // A clearance that no longer keys the pair is explained; export is blocked until it is corrected.
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Виступ і отвір' });
  await (await entry(page, 'Кількість')).selectOption({ label: '2' });
  await page.getByLabel('Найбільший габарит', { exact: true }).fill('60');
  await (await entry(page, 'Збільшення діаметра отвору, мм')).fill('0,4');
  // Both the clearance and the diameter can repair it; each names the values it allows now.
  await expect(page.getByText(/^Більший виступ ширший за менший отвір на 0,35 мм.*від 0 мм до 0,25 мм\.$/).first()).toBeVisible();
  await expect(page.getByText(/^Більший виступ ширший за менший отвір на 0,35 мм.*від 4,5 мм до /).first()).toBeVisible();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'invalid');
  await expect(partsButton(page)).toBeDisabled();
  await (await entry(page, 'Збільшення діаметра отвору, мм')).fill('0,2');
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });

  // The reset returns to no connector and its defaults and keeps the print size.
  await (await resetButton(page)).click();
  await expect(page.getByLabel('Найбільший габарит', { exact: true })).toHaveValue('60');
  await expect(await figureField(page, 'Тип кріплення')).toHaveCount(0);
  await cylinderCut(page, 'Паралельно основам');
  await openAllSections(page);
  await expect(await figureField(page, 'Тип кріплення')).toHaveValue('none');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await expect(await entry(page, 'Кількість')).toHaveValue('1');
  await expect(await entry(page, 'Профіль')).toHaveValue('flatted-circle');
  // Again what the section offers: a quarter of the size that fits in a cylinder with r = 30 mm.
  await expect(await entry(page, 'Діаметр вихідного кола, мм')).toHaveValue('13,9');

  expect(errors).toEqual([]);
});
