/**
 * The ball's simplified section (stage 6, revised): «Додати переріз», one «Зміщення від центра» per plane, parallel planes of a
 * fixed orientation; the volumes the exact formulas give: a cap of height h = R − s holds h²(3R − h)/(4R³) of the ball, and the
 * cut at s is a circle of radius √(R² − s²).
 */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  collectErrors,
  figureField,
  hasNoHorizontalOverflow,
  openAllSections,
  previewViewport,
  shapeSelect,
  shown,
  startBuilder,
} from './helpers.ts';

const OFFSET = 'Зміщення від центра';
const R = 40;
// The 128-segment ball deviates from the sphere by at most 0,032 mm at r = 40: its parts' shares by well under 0,5 %, its cut
// circle's diameter by under 0,1 mm.
const TESSELLATION_SHARE = 5e-3;
const TESSELLATION_MM = 0.1;

const capShare = (s: number) => {
  const h = 1 - s;
  return (h * h * (3 - h)) / 4;
};

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));

async function openBall(page: Page): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Куля' });
  await openAllSections(page);
  await startBuilder(page);
  await openAllSections(page);
}

/** The parts' file: closed objects, their names and sizes, and the parts' shares of their total volume. */
async function exported(page: Page) {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const button = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  expect(model.unit).toBe('millimeter');
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string).sourceModel;
  const parts = model.objects.filter(({ name }) => name.includes('part')).map(({ mesh }) => measureMesh(mesh));
  const total = parts.reduce((sum, part) => sum + part.volume, 0);
  return {
    names: model.objects.map(({ name }) => name),
    section: settings.section,
    parts,
    shares: parts.map((part) => part.volume / total),
    total,
  };
}

test('A: «Додати переріз» starts through the centre at 0 %: equal halves, closed, nothing but the parts exported', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openBall(page);
  await expect(await entry(page, OFFSET)).toHaveValue('0');
  for (const label of ['Тип перерізу', 'Кут до площини Oxy', 'Напрям нахилу', 'Зі списку']) {
    await expect(page.getByLabel(label, { exact: true })).toHaveCount(0);
  }
  const file = await exported(page);
  expect(file.names).toEqual(['ball-lower-part', 'ball-upper-part']);
  expect(file.section).toEqual({ type: 'horizontal', offsetPercent: 0 });
  for (const share of file.shares) expect(share).toBeCloseTo(0.5, 3);
  // The parts add up to the ball: 4/3·πR³ less the facets' deficit, under 0,5 %.
  expect(Math.abs(file.total / ((4 / 3) * Math.PI * R ** 3) - 1)).toBeLessThan(TESSELLATION_SHARE);
  // Back to 0 after moving: typed, the plane is through the centre again.
  await (await entry(page, OFFSET)).fill('35');
  await (await entry(page, OFFSET)).fill('0');
  expect((await exported(page)).section).toEqual({ type: 'horizontal', offsetPercent: 0 });
  expect(errors).toEqual([]);
});

test('B: ±R/2 cut circles of radius √3/2·R and caps of 5/32; 45 % of R cuts one of √(1 − 0,45²)·R', async ({ page }) => {
  await openBall(page);
  for (const [offset, s] of [
    ['50', 0.5],
    ['-50', -0.5],
    ['45', 0.45],
  ] as const) {
    await (await entry(page, OFFSET)).fill(offset);
    const file = await exported(page);
    expect(file.section).toEqual({ type: 'horizontal', offsetPercent: Number(offset) });
    // The cap's height is R − |s|, its rim the cut circle: its width across is the circle's diameter, 2·√(R² − s²).
    const cap = s > 0 ? (file.parts[1] as (typeof file.parts)[number]) : (file.parts[0] as (typeof file.parts)[number]);
    expect(Math.abs((cap.size[2] as number) - R * (1 - Math.abs(s)))).toBeLessThan(TESSELLATION_MM);
    expect(Math.abs((cap.size[0] as number) - 2 * R * Math.sqrt(1 - s * s))).toBeLessThan(TESSELLATION_MM);
    expect(Math.abs((s > 0 ? file.shares[1] : file.shares[0]) as number) - capShare(Math.abs(s))).toBeLessThan(
      TESSELLATION_SHARE,
    );
  }
  expect(capShare(0.5)).toBeCloseTo(5 / 32, 15);
  expect(2 * Math.sqrt(1 - 0.25)).toBeCloseTo(Math.sqrt(3), 15);
});

test('two parallel planes at −R/2 and +R/2: 5/32, 11/16 and 5/32, the second its own offset; each can go', async ({ page }) => {
  test.setTimeout(90_000);
  await openBall(page);
  // The view's switches, the plate's among them, are offered once the editing on the model is done.
  await page.getByRole('group', { name: 'Переріз', exact: true }).getByRole('button', { name: 'Готово' }).click();
  await (await entry(page, OFFSET)).fill('-50');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await (await entry(page, 'Другий переріз: зміщення від центра')).fill('50');
  const file = await exported(page);
  expect(file.names.slice(0, 3)).toEqual(['ball-lower-part', 'ball-middle-part', 'ball-upper-part']);
  expect(file.section).toEqual({ type: 'horizontal', offsetPercent: -50, secondOffsetPercent: 50 });
  const [low, middle, high] = file.shares as [number, number, number];
  expect(Math.abs(low - 5 / 32)).toBeLessThan(TESSELLATION_SHARE);
  expect(Math.abs(middle - 11 / 16)).toBeLessThan(TESSELLATION_SHARE);
  expect(Math.abs(high - 5 / 32)).toBeLessThan(TESSELLATION_SHARE);
  await expect(await shown(page, page.getByRole('checkbox', { name: 'Січна пластина' }))).toBeDisabled();
  await (await shown(page, page.getByRole('button', { name: 'Прибрати другий переріз', exact: true }))).click();
  await expect(await entry(page, OFFSET)).toHaveValue('-50');
  expect((await exported(page)).names.slice(0, 2)).toEqual(['ball-lower-part', 'ball-upper-part']);
  await (await shown(page, page.getByRole('button', { name: 'Прибрати переріз', exact: true }))).click();
  await expect(page.getByRole('button', { name: 'Додати переріз', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Завантажити 3MF', exact: true })).toBeEnabled({ timeout: 30_000 });
});

test('the section plate only when chosen, magnet pockets, and a new largest dimension keeps the offset', async ({ page }) => {
  test.setTimeout(90_000);
  await openBall(page);
  // The view's switches, the plate's among them, are offered once the editing on the model is done.
  await page.getByRole('group', { name: 'Переріз', exact: true }).getByRole('button', { name: 'Готово' }).click();
  await (await entry(page, OFFSET)).fill('20');
  const plain = await exported(page);
  expect(plain.names).toEqual(['ball-lower-part', 'ball-upper-part']);
  await (await shown(page, page.getByRole('checkbox', { name: 'Січна пластина' }))).check();
  const plated = await exported(page);
  expect(plated.names).toEqual(['ball-lower-part', 'ball-upper-part', 'ball-section-plate']);
  expect(plated.section).toMatchObject({ offsetPercent: 20, plate: { marginMm: 10 } });
  await expect(await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).toBeDisabled();
  await (await shown(page, page.getByRole('checkbox', { name: 'Січна пластина' }))).uncheck();
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  expect((await exported(page)).names.filter((name) => name.includes('part'))).toHaveLength(2);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Без кріплення' });
  await (await entry(page, 'Найбільший габарит')).fill('120');
  await expect(await entry(page, OFFSET)).toHaveValue('20');
  const larger = await exported(page);
  expect(larger.section).toEqual({ type: 'horizontal', offsetPercent: 20 });
  expect(larger.total / plain.total).toBeCloseTo(1.5 ** 3, 2);
  for (const [index, share] of larger.shares.entries()) expect(share).toBeCloseTo(plain.shares[index] as number, 3);
});

for (const [name, width] of [
  ['narrow phone', 360],
  ['desktop', 1366],
] as const) {
  test(`the ball's section fits without horizontal scrolling (${name}), in both themes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openBall(page);
    await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    await page.getByRole('button', { name: /^(Темна|Світла) тема$/ }).click();
    await expect(await entry(page, 'Другий переріз: зміщення від центра')).toBeVisible();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
  });
}
