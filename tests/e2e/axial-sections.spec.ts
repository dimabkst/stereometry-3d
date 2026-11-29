import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import {
  builderCondition,
  collectErrors,
  coneCut,
  cylinderCut,
  figureField,
  openAllSections,
  openSection,
  previewViewport,
  shapeSelect,
  shown,
} from './helpers.ts';

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));

async function download(page: Page) {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  return {
    objects: readThreeMf(bytes).model.objects.map((object) => object.name),
    json: JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string),
  };
}

test('a leaning cylinder’s plane parallel to its axis: offset, direction, the axial preset, and both parts downloaded', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення верхньої основи')).fill('0,8');
  await openSection(page, 'Переріз');
  await cylinderCut(page, 'Паралельно осі');
  await openAllSections(page);
  await (await entry(page, 'Зміщення від осі')).fill('30');
  await (await entry(page, 'Напрям зміщення')).fill('45');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  const moved = await download(page);
  expect(moved.objects.slice(0, 2)).toEqual(['cylinder-part-1', 'cylinder-part-2']);
  expect(moved.json.sourceModel.section).toEqual({ type: 'axis-parallel', offsetPercent: 30, directionDeg: 45 });
  // The axial section: «Містить вісь» added to «Паралельна до осі», which it implies; the direction is kept.
  await builderCondition(page, 'a:axis', 'Містить вісь');
  await expect(await entry(page, 'Зміщення від осі')).toHaveValue('0');
  await expect(await entry(page, 'Напрям зміщення')).toHaveValue('45');
  await expect(await entry(page, 'Зміщення від осі')).toBeDisabled();
  const onAxis = await download(page);
  expect(onAxis.json.sourceModel.section).toEqual({ type: 'axis-parallel', offsetPercent: 0, directionDeg: 45 });
  expect(errors).toEqual([]);
});

test('a cone’s plane through the apex held to its axis follows the cone, and downloads both parts', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення вершини')).fill('0,7');
  await openSection(page, 'Переріз');
  // The axial section through the apex: «через» S and «Містить вісь» SO; it may still turn about SO, its angle following.
  await coneCut(page, 'Через вершину');
  await openAllSections(page);
  await builderCondition(page, 'a:axis', 'Містить вісь');
  await expect(page.locator('#cone-builder-status')).toContainText('обертання навколо прямої SO');
  const first = await download(page);
  expect(first.objects).toEqual(['cone-part-1', 'cone-part-2']);
  expect(first.json.sourceModel.section).toMatchObject({ type: 'oblique-apex', axial: true });
  // A taller cone keeps the plane on its axis: the angle changes with it.
  await openSection(page, 'Висота');
  await (await entry(page, 'Висота h')).fill('3');
  const taller = await download(page);
  expect(taller.json.sourceModel.section.axial).toBe(true);
  expect(taller.json.sourceModel.section.inclinationDeg).toBeGreaterThan(first.json.sourceModel.section.inclinationDeg);
  expect(errors).toEqual([]);
});
