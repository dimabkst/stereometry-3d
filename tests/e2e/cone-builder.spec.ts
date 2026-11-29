/**
 * The cone in the unified section builder (stage 8): its apex S, base centre O, the segment SO, the base plane, points of the
 * base circle, generatrices SA, chords and diameters, through the parts' file. The volume of a cone over part of the base is that
 * part's share of it: a plane through S splits the cone as its trace splits the base, whatever the apex's lean.
 */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  collectErrors,
  figureField,
  hasNoHorizontalOverflow,
  openAllSections,
  openSection,
  previewViewport,
  shapeSelect,
  shown,
  startBuilder,
} from './helpers.ts';

const ID = 'cone-builder';
// The polygonal cone's parts against the round one's shares: within 1 %.
const TESSELLATION_SHARE = 1e-2;
// The smaller part through S and a chord at R/2 from O: the base's segment over its circle, 1/3 − √3/(4π).
const SEGMENT_SHARE = 1 / 3 - Math.sqrt(3) / (4 * Math.PI);

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const status = (page: Page) => shown(page, page.locator(`#${ID}-status`));
const anyDownload = (page: Page) => page.getByRole('button', { name: /^Завантажити (частини · )?3MF$/ });
const sorted = (values: readonly number[]) => [...values].sort((a, b) => a - b);

async function openCone(page: Page, offset?: string): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  if (offset !== undefined) {
    await openSection(page, 'Нахил');
    await (await entry(page, 'Зміщення вершини')).fill(offset);
  }
  await startBuilder(page);
  await openAllSections(page);
}

async function rimPoint(page: Page, angle: string): Promise<void> {
  await (await shown(page, page.getByRole('button', { name: 'Точка на колі основи', exact: true }))).click();
  await page.locator(`#${ID}-azimuth`).fill(angle);
  await page.getByRole('button', { name: 'Поставити точку', exact: true }).click();
}

async function chord(page: Page, from: string, to: string): Promise<void> {
  await (await shown(page, page.getByRole('button', { name: 'Хорда чи відрізок', exact: true }))).click();
  await page.locator(`#${ID}-chord-from`).selectOption({ label: from });
  await page.locator(`#${ID}-chord-to`).selectOption({ label: to });
  await page.getByRole('button', { name: 'Побудувати відрізок', exact: true }).click();
}

/** The parts' file: closed objects, the parts' shares of their total volume, and the section recorded. */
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

test('starts parallel to the base halfway up, a pose; S and O, the segment SO and the base plane to choose', async ({ page }) => {
  const errors = collectErrors(page);
  await openCone(page);
  await expect(page.getByLabel('Тип перерізу', { exact: true })).toHaveCount(0);
  await expect(await entry(page, 'Від основи')).toHaveValue('50');
  expect(await page.locator(`#${ID}-element-list option`).allTextContents()).toEqual([
    'Не вибрано',
    'Точка S (вершина конуса)',
    'Точка O (центр основи)',
    'Вісь SO',
    'Площина основи',
  ]);
  for (const tool of ['Точка на колі основи', 'Твірна SA', 'Діаметр основи', 'Хорда чи відрізок', 'Точка на відрізку']) {
    await expect(page.getByRole('button', { name: tool, exact: true })).toBeVisible();
  }
  await expect(page.locator(`#${ID}-sphere-tool`)).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const [name, offset] of [
  ['right', undefined],
  ['oblique', '0,8'],
] as const) {
  test(`A: ${name}: parallel to the base at t = 1/2 and 1/3: the apex part 1/8 and 8/27; drawn as its circle`, async ({
    page,
  }) => {
    await openCone(page, offset);
    await builderCondition(page, 'r:base', 'Паралельна площині');
    for (const [t, apexShare] of [
      ['50', 1 / 8],
      [String(Math.round((100 / 3) * 1e6) / 1e6).replace('.', ','), 8 / 27],
    ] as const) {
      await (await entry(page, 'Від основи')).fill(t);
      await expect(page.locator('svg.overlay polygon.section')).toHaveCount(1);
      const file = await exported(page);
      expect(file.section.type).toBe('parallel-to-bases');
      expect(Math.abs((sorted(file.shares)[0] as number) - apexShare)).toBeLessThan(TESSELLATION_SHARE);
    }
  });

  test(`B: ${name}: through S and a base diameter is axial: two equal parts`, async ({ page }) => {
    await openCone(page, offset);
    await rimPoint(page, '90');
    await (await shown(page, page.getByRole('button', { name: 'Діаметр основи', exact: true }))).click();
    await page.locator(`#${ID}-diameter-through`).selectOption({ label: 'A' });
    await page.getByRole('button', { name: 'Побудувати діаметр', exact: true }).click();
    await builderCondition(page, 'p:apex', 'Площина проходить через точку');
    await builderCondition(page, { label: 'Діаметр основи BA' }, 'Містить відрізок');
    await expect(await status(page)).toHaveText('Площину визначено однозначно.');
    const file = await exported(page);
    expect(file.section).toMatchObject({ type: 'oblique-apex', axial: true });
    for (const share of file.shares) expect(Math.abs(share - 0.5)).toBeLessThan(TESSELLATION_SHARE);
  });

  test(`C: ${name}: through S and a chord at R/2 from O, apex first and chord first: 1/3 − √3/(4π)`, async ({ page }) => {
    test.setTimeout(90_000);
    await openCone(page, offset);
    await rimPoint(page, '60');
    await rimPoint(page, '300');
    await chord(page, 'A', 'B');
    await builderCondition(page, 'p:apex', 'Площина проходить через точку');
    await builderCondition(page, { label: 'Відрізок AB — хорда основи' }, 'Містить відрізок');
    const apexFirst = await exported(page);
    expect(apexFirst.section.type).toBe('oblique-apex');
    expect(Math.abs((sorted(apexFirst.shares)[0] as number) - SEGMENT_SHARE)).toBeLessThan(TESSELLATION_SHARE);
    // The other order: the same plane, the same file's section.
    for (let removed = 0; removed < 2; removed += 1) {
      await page
        .getByRole('button', { name: /^Видалити умову/ })
        .first()
        .click();
    }
    await builderCondition(page, { label: 'Відрізок AB — хорда основи' }, 'Містить відрізок');
    await builderCondition(page, 'p:apex', 'Площина проходить через точку');
    const chordFirst = await exported(page);
    expect(chordFirst.section).toEqual(apexFirst.section);
  });
}

test('D: contains SA, through S redundant, through B gives SAB; another B moves the plane and its cut', async ({ page }) => {
  test.setTimeout(90_000);
  await openCone(page);
  await rimPoint(page, '0');
  await rimPoint(page, '150');
  await (await shown(page, page.getByRole('button', { name: 'Твірна SA', exact: true }))).click();
  await page.locator(`#${ID}-diameter-through`).selectOption({ label: 'A' });
  await page.getByRole('button', { name: 'Побудувати твірну', exact: true }).click();
  await builderCondition(page, { label: 'Твірна SA' }, 'Містить відрізок');
  await expect(await status(page)).toContainText('обертання навколо прямої');
  await builderCondition(page, 'p:apex', 'Площина проходить через точку');
  // S lies on SA: nothing more is fixed.
  await expect(await status(page)).toContainText('обертання навколо прямої');
  await builderCondition(page, { label: 'Точка B (на колі основи, φ = 150°)' }, 'Площина проходить через точку');
  await expect(await status(page)).toHaveText('Площину визначено однозначно.');
  const first = await exported(page);
  expect(first.section.type).toBe('oblique-apex');
  // B moved to 120°: the chord AB, and with it the plane SAB and its parts, follow.
  await page.locator('[data-helper]').nth(1).getByRole('button', { name: 'Змінити', exact: true }).click();
  await page.locator(`#${ID}-azimuth`).fill('120');
  await page.getByRole('button', { name: 'Зберегти кут', exact: true }).click();
  const moved = await exported(page);
  expect(moved.section.directionDeg).not.toBeCloseTo(first.section.directionDeg, 3);
  // The segment cut off by the chord of 120°: (2π/3 − sin 120°)/2 of the base's π.
  const share = ((2 * Math.PI) / 3 - Math.sin((2 * Math.PI) / 3)) / 2 / Math.PI;
  expect(Math.abs((sorted(moved.shares)[0] as number) - share)).toBeLessThan(TESSELLATION_SHARE);
});

test('E: an oblique cone: parallel to the base and perpendicular to SO are different sections', async ({ page }) => {
  await openCone(page, '0,8');
  await builderCondition(page, 'r:base', 'Паралельна площині');
  const parallel = await exported(page);
  expect(parallel.section.type).toBe('parallel-to-bases');
  await page.getByRole('button', { name: /^Видалити умову/ }).click();
  await builderCondition(page, 'a:axis', 'Перпендикулярна до осі');
  const across = await exported(page);
  expect(across.section.type).toBe('oblique');
  // n ∥ SO = (0,8; 0; 2)·r: inclined by atan(0,8/2) to the base, not parallel to it.
  expect(across.section.inclinationDeg).toBeCloseTo((Math.atan(0.8 / 2) * 180) / Math.PI, 6);
});

test('F: through a chord at 30° to the base, meeting the base; the base, the apex alone and back again', async ({ page }) => {
  test.setTimeout(90_000);
  await openCone(page);
  await rimPoint(page, '60');
  await rimPoint(page, '120');
  await chord(page, 'A', 'B');
  await builderCondition(page, { label: 'Відрізок AB — хорда основи' }, 'Містить відрізок');
  await builderCondition(page, 'r:base', 'Під кутом до площини');
  await (await entry(page, 'Кут між площинами, °')).fill('30');
  const positions = page.getByRole('radio', { name: /^Положення [12]:/ });
  await expect(positions).toHaveCount(2);
  // Both hold the chord in the base: one rises over the cone's middle and cuts it, which is kept whatever the other does.
  const limit = page.locator(`#${ID}-limit`);
  const parts = page.getByRole('button', { name: /^Завантажити частини/ });
  const usable: number[] = [];
  for (const index of [0, 1]) {
    await positions.nth(index).check();
    await expect
      .poll(async () => (await limit.count()) > 0 || ((await parts.count()) > 0 && (await parts.isEnabled())), {
        timeout: 30_000,
      })
      .toBe(true);
    if ((await limit.count()) === 0 && (await (await status(page)).getAttribute('role')) !== 'alert') usable.push(index);
  }
  expect(usable.length).toBeGreaterThanOrEqual(1);
  await positions.nth(usable[0] as number).check();
  const file = await exported(page);
  expect(file.section).toMatchObject({ type: 'oblique', inclinationDeg: 30 });
  // The base's own plane, then the plane through S parallel to it, which only touches the apex; each recovered.
  for (let removed = 0; removed < 2; removed += 1)
    await page
      .getByRole('button', { name: /^Видалити умову/ })
      .first()
      .click();
  await builderCondition(page, 'r:base', 'Паралельна площині');
  await (await entry(page, 'Від основи')).fill('0');
  await expect(await status(page)).toContainText('збігається з площиною основи');
  await expect(anyDownload(page)).toBeDisabled();
  await builderCondition(page, 'p:apex', 'Площина проходить через точку');
  await expect(await status(page)).toContainText('дотикається до конуса');
  await page.getByRole('button', { name: /^Видалити умову «Через точку S/ }).click();
  await (await entry(page, 'Від основи')).fill('40');
  await expect(anyDownload(page)).toBeEnabled({ timeout: 30_000 });
});

test('G: a displaced parallel to a plane through S: three parts, the second plane not through S', async ({ page }) => {
  test.setTimeout(90_000);
  await openCone(page);
  await rimPoint(page, '60');
  await rimPoint(page, '300');
  await chord(page, 'A', 'B');
  await builderCondition(page, 'p:apex', 'Площина проходить через точку');
  await builderCondition(page, { label: 'Відрізок AB — хорда основи' }, 'Містить відрізок');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  const file = await exported(page);
  expect(file.section.type).toBe('oblique-apex');
  expect(file.section.secondPositionPercent).toBeDefined();
  expect(file.shares).toHaveLength(3);
  expect(file.shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 9);
  await expect(page.locator('svg.overlay polygon.section')).toHaveCount(2);
});

test('connectors and the plate on a cut parallel to the base; the narrow page and both themes', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await openCone(page);
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  await (await shown(page, page.getByRole('checkbox', { name: 'Січна пластина' }))).check();
  const plated = await exported(page);
  expect(plated.names).toContain('cone-section-plate');
  await (await shown(page, page.getByRole('checkbox', { name: 'Січна пластина' }))).uncheck();
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  const dowels = await exported(page);
  expect(dowels.names.some((name) => name.includes('dowel'))).toBe(true);
  expect(await hasNoHorizontalOverflow(page)).toBe(true);
  await page.getByRole('button', { name: /^(Темна|Світла) тема$/ }).click();
  await (await shown(page, page.getByRole('button', { name: 'Точка на колі основи', exact: true }))).click();
  expect(await hasNoHorizontalOverflow(page)).toBe(true);
});
