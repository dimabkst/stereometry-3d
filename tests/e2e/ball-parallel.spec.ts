import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { collectErrors, figureField, openAllSections, previewViewport, shapeSelect, shown, startBuilder } from './helpers.ts';

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));

async function download(page: Page) {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  return {
    fileName: file.suggestedFilename(),
    objects: readThreeMf(bytes).model.objects.map((object) => object.name),
    json: JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string),
  };
}

test('a ball takes a second parallel cut, downloads three parts, and goes back to two without it', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Куля' });
  await openAllSections(page);
  await startBuilder(page);
  await openAllSections(page);
  await (await entry(page, 'Зміщення від центра')).fill('-30');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  // The first plane keeps its position; the second starts halfway to the farther limit.
  await expect(await entry(page, 'Перший переріз: зміщення від центра')).toHaveValue('-30');
  await expect(await entry(page, 'Другий переріз: зміщення від центра')).toHaveValue('25');
  await expect(await shown(page, page.getByRole('checkbox', { name: 'Січна пластина' }))).toBeDisabled();
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  const three = await download(page);
  expect(three.fileName).toBe('ball-parallel-horizontal-sections.3mf');
  expect(three.objects.slice(0, 3)).toEqual(['ball-lower-part', 'ball-middle-part', 'ball-upper-part']);
  expect(three.objects.filter((name) => name.startsWith('ball-dowel-'))).toHaveLength(2);
  expect(three.json.sourceModel.section).toEqual({ type: 'horizontal', offsetPercent: -30, secondOffsetPercent: 25 });
  // Planes too close: the second field says so, and nothing is offered for download.
  await (await entry(page, 'Другий переріз: зміщення від центра')).fill('-20');
  await expect(page.getByText(/Перерізи надто близько/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Завантажити (частини · )?3MF$/ })).toBeDisabled();
  await (await shown(page, page.getByRole('button', { name: 'Прибрати другий переріз', exact: true }))).click();
  await expect(await entry(page, 'Зміщення від центра')).toHaveValue('-30');
  const two = await download(page);
  expect(two.objects.slice(0, 2)).toEqual(['ball-lower-part', 'ball-upper-part']);
  expect(two.json.sourceModel.section).toEqual({ type: 'horizontal', offsetPercent: -30 });
  expect(errors).toEqual([]);
});
