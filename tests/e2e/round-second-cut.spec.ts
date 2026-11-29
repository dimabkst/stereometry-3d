import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  collectErrors,
  coneCut,
  cylinderCut,
  dimensionsLine,
  figureField,
  openAllSections,
  openSection,
  previewViewport,
  sectionStatus,
  shapeSelect,
  shown,
} from './helpers.ts';

const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const action = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true });
// A cylinder's second plane parallel to its bases: its height in % of h, as the first's.
const SECOND = 'Другий переріз: від нижньої основи';

async function expectReady(page: Page, size = '80 × 80 × 80 мм'): Promise<void> {
  await expect(dimensionsLine(page)).toHaveText(`Габарити в зборі: ${size}`, { timeout: 30_000 });
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
}

/** The print file's object names, each closed, and the section it records. */
async function download(page: Page) {
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string);
  return {
    fileName: file.suggestedFilename(),
    names: model.objects.map(({ name }) => name),
    volumes: model.objects.map(({ mesh }) => measureMesh(mesh).volume),
    section: settings.sourceModel.section,
  };
}

test('cylinder: a second plane parallel to the bases, on either side of the first, then removed', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  await cylinderCut(page, 'Паралельно основам');
  await openAllSections(page);
  await (await entry(page, 'Від нижньої основи')).fill('30');
  await expectReady(page);
  await action(page, 'Додати паралельний переріз').click();
  // The second starts a quarter of the height towards the side with more room: 30 + 25.
  await expect(await entry(page, SECOND)).toHaveValue('55');
  await (await entry(page, SECOND)).fill('60');
  await expect(await entry(page, 'Від нижньої основи')).toHaveValue('30');
  await expect(sectionStatus(page)).toContainText('два перерізи');
  await expectReady(page);
  const two = await download(page);
  expect(two.fileName).toBe('cylinder-two-parallel-sections.3mf');
  expect(two.names).toEqual(['cylinder-lower-part', 'cylinder-middle-part', 'cylinder-upper-part']);
  expect(two.section).toEqual({ type: 'parallel-to-bases', positionPercent: 30, secondPositionPercent: 60 });
  const whole = Math.PI * 40 ** 2 * 80;
  expect(two.volumes.reduce((sum, volume) => sum + volume, 0) / whole).toBeCloseTo(1, 2);
  // Below the first plane too: the parts are ordered along the normal, the section keeps its planes.
  await (await entry(page, SECOND)).fill('15');
  await expectReady(page);
  const below = await download(page);
  expect(below.section).toEqual({ type: 'parallel-to-bases', positionPercent: 30, secondPositionPercent: 15 });
  // Too close to the first plane: said at the second plane's field, nothing built from it.
  await (await entry(page, SECOND)).fill('32');
  await expect(page.locator('#cylinder-builder-limit')).toContainText(
    /Одна з частин біля другого перерізу була б завтовшки лише/,
  );
  await expect(page.getByRole('button', { name: /^Завантажити (частини · )?3MF$/ })).toBeDisabled();
  await (await entry(page, SECOND)).fill('60');
  await expectReady(page);
  await action(page, 'Прибрати другий переріз').click();
  await expect(page.getByLabel(SECOND, { exact: true })).toHaveCount(0);
  await expect(await entry(page, 'Від нижньої основи')).toHaveValue('30');
  await expectReady(page);
  const one = await download(page);
  expect(one.names).toEqual(['cylinder-lower-part', 'cylinder-upper-part']);
  expect(one.section).toEqual({ type: 'parallel-to-bases', positionPercent: 30 });
  expect(errors).toEqual([]);
});

test('cone: a plane through the apex and a parallel second plane off it, joined by dowels at both', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  await openSection(page, 'Переріз');
  await coneCut(page, 'Через вершину');
  await openAllSections(page);
  await expectReady(page);
  const angle = await (await entry(page, 'Кут до площини основи')).inputValue();
  await action(page, 'Додати паралельний переріз').click();
  await expectReady(page);
  await expect(await entry(page, 'Кут до площини основи')).toHaveValue(angle);
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await expectReady(page);
  const joined = await download(page);
  expect(joined.fileName).toBe('cone-two-apex-sections.3mf');
  expect(joined.names.slice(0, 3)).toEqual(['cone-part-1', 'cone-middle-part', 'cone-part-2']);
  expect(joined.names.filter((name) => name.includes('dowel'))).toHaveLength(2);
  expect(joined.section).toMatchObject({ type: 'oblique-apex', secondPositionPercent: expect.any(Number) });
  expect(errors).toEqual([]);
});
