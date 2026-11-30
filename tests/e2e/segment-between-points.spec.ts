/**
 * An auxiliary segment between any two points: a polyhedron's vertex and a point made from the segment's own editor, two vertices
 * tapped on the model, points of a cylinder's two bases, a cone's apex and a point of its circle; used by the conditions, and
 * followed as its points change. The sphere has none.
 */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  builderExport,
  builderId,
  collectErrors,
  expectOnPlane,
  openAllSections,
  openSection,
  openSectionScreen,
  previewViewport,
  selectSolid,
  shapeSelect,
  shown,
  startBuilder,
  vertexOnScreen,
} from './helpers.ts';

type Point3 = readonly [number, number, number];
const along = (p: Point3, q: Point3, t: number): Point3 => [
  p[0] + t * (q[0] - p[0]),
  p[1] + t * (q[1] - p[1]),
  p[2] + t * (q[2] - p[2]),
];
const button = (page: Page, name: string) => shown(page, page.getByRole('button', { name, exact: true }));
const row = (page: Page, text: RegExp) => page.locator('li[data-helper], li[data-point]').filter({ hasText: text });

/** The edge's value among the point editor's options, whichever way the solid lists it. */
async function edgeValue(page: Page, a: string, b: string): Promise<string> {
  const id = await builderId(page);
  const values = await page
    .locator(`#${id}-point-edge option`)
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  const value = values.find((entry) => entry === `${a}-${b}` || entry === `${b}-${a}`);
  if (value === undefined) throw new Error(`No edge ${a}${b}`);
  return value;
}

/** The parts' file of a round solid: its objects and the parts' volumes. */
async function roundExport(page: Page) {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const download = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(download).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  return {
    volumes: model.objects.filter(({ name }) => name.includes('part')).map(({ mesh }) => measureMesh(mesh).volume),
    section: JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string).sourceModel.section,
  };
}

test('a cube: A to a new point of C₁D₁ made from the segment’s editor; the plane through it follows the point and the ends', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await selectSolid(page, 'Куб');
  await openAllSections(page);
  await startBuilder(page);
  const id = await builderId(page);
  await (await button(page, 'Відрізок між точками')).click();
  await page.locator(`#${id}-chord-from`).selectOption('v:A');
  // The second end is made in the point's editor, and comes back chosen, the first end kept.
  await (await button(page, 'Нова точка')).click();
  await expect(page.getByText('Нова точка для побудови «Відрізок між точками»')).toBeVisible();
  await page.locator(`#${id}-point-edge`).selectOption(await edgeValue(page, 'C1', 'D1'));
  await page.getByRole('radio', { name: 'Середина' }).check();
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await expect(page.locator(`#${id}-chord-from`)).toHaveValue('v:A');
  await expect(page.locator(`#${id}-chord-to option:checked`)).toHaveText('M');
  await page.getByRole('button', { name: 'Побудувати відрізок', exact: true }).click();
  await expect(row(page, /^Відрізок AM/)).toHaveCount(1);
  await builderCondition(page, { label: 'Відрізок AM' }, 'Містить відрізок');
  await builderCondition(page, 'v:B', 'Площина проходить через точку');
  const first = await builderExport(page);
  const v = first.v as Record<string, Point3>;
  expectOnPlane(first.plane, { A: v.A as Point3, M: along(v.C1 as Point3, v.D1 as Point3, 0.5), B: v.B as Point3 });
  // M moved along C₁D₁: the segment and the plane follow it.
  await openSectionScreen(page);
  await row(page, /^M\b/).getByRole('button', { name: 'Змінити' }).click();
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  await page.locator(`#${id}-ratio-first`).fill('1');
  await page.locator(`#${id}-ratio-second`).fill('3');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  const moved = await builderExport(page);
  // 1 : 3 from whichever end the edge was listed from.
  const shifted = [along(v.C1 as Point3, v.D1 as Point3, 0.25), along(v.D1 as Point3, v.C1 as Point3, 0.25)];
  const onPlane = (point: Point3) =>
    Math.abs(
      moved.plane.normal.reduce((sum: number, value: number, axis: number) => sum + value * (point[axis] as number), 0) -
        moved.plane.offset,
    ) < 1e-6;
  expect(shifted.some(onPlane)).toBe(true);
  expectOnPlane(moved.plane, { A: v.A as Point3, B: v.B as Point3 });
  // The segment's end changed in its own editor: its condition follows, as it refers to the segment.
  await openSectionScreen(page);
  await row(page, /^Відрізок AM/)
    .getByRole('button', { name: 'Змінити' })
    .click();
  await page.locator(`#${id}-chord-to`).selectOption('v:C1');
  await page.getByRole('button', { name: 'Зберегти відрізок', exact: true }).click();
  const changed = await builderExport(page);
  expectOnPlane(changed.plane, { A: v.A as Point3, C1: v.C1 as Point3, B: v.B as Point3 });
  expect(errors).toEqual([]);
});

test('a cube: two vertices tapped on the model make the segment; a plane perpendicular to it has it for its normal', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await selectSolid(page, 'Куб');
  await openAllSections(page);
  await startBuilder(page);
  await (await button(page, 'Відрізок між точками')).click();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'A')) as [number, number]));
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'C1')) as [number, number]));
  await expect(row(page, /^Відрізок AC₁ \(уздовж діагоналі\)/)).toHaveCount(1);
  await builderCondition(page, { label: 'Відрізок AC₁ (уздовж діагоналі)' }, 'Перпендикулярна до нього');
  const file = await builderExport(page);
  const v = file.v as Record<string, Point3>;
  const d = [0, 1, 2].map((i) => ((v.C1 as Point3)[i] as number) - ((v.A as Point3)[i] as number));
  const cos =
    file.plane.normal.reduce((sum: number, value: number, i: number) => sum + value * (d[i] as number), 0) / Math.hypot(...d);
  expect(Math.abs(cos)).toBeCloseTo(1, 9);
  expect(errors).toEqual([]);
});

test('an oblique cylinder: a segment between points of its two bases; the plane through it follows a point turned on its circle', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  await openSection(page, 'Нахил');
  await (await shown(page, page.getByLabel('Зміщення верхньої основи', { exact: true }))).fill('0,8');
  await startBuilder(page);
  const id = await builderId(page);
  await (await button(page, 'Точка на колі основи')).click();
  await page.locator(`#${id}-azimuth`).fill('30');
  await page.getByRole('button', { name: 'Поставити точку', exact: true }).click();
  await (await button(page, 'Хорда чи відрізок')).click();
  await page.locator(`#${id}-chord-from`).selectOption({ label: 'A' });
  // The upper base's point made from the segment's editor, chosen as its second end on the way back.
  await (await button(page, 'Нова точка')).click();
  await page.locator(`#${id}-rim-base`).selectOption('upper');
  await page.locator(`#${id}-azimuth`).fill('200');
  await page.getByRole('button', { name: 'Поставити точку', exact: true }).click();
  await expect(page.locator(`#${id}-chord-to option:checked`)).toHaveText('B');
  await page.getByRole('button', { name: 'Побудувати відрізок', exact: true }).click();
  await expect(row(page, /^Відрізок AB — відрізок/)).toHaveCount(1);
  await builderCondition(page, { label: 'Відрізок AB — відрізок' }, 'Містить відрізок');
  await builderCondition(page, 'p:lower-base-centre', 'Площина проходить через точку');
  const first = await roundExport(page);
  expect(first.volumes).toHaveLength(2);
  await openSectionScreen(page);
  await row(page, /^Точка B на колі верхньої основи/)
    .getByRole('button', { name: 'Змінити' })
    .click();
  await page.locator(`#${id}-azimuth`).fill('250');
  await page.getByRole('button', { name: 'Зберегти кут', exact: true }).click();
  const turned = await roundExport(page);
  expect(Math.abs((turned.volumes[0] as number) - (first.volumes[0] as number))).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('a cone: a segment from the apex to a point of its circle, a plane parallel to it; the sphere offers none', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Конус' });
  await openAllSections(page);
  await startBuilder(page);
  const id = await builderId(page);
  await (await button(page, 'Хорда чи відрізок')).click();
  await page.locator(`#${id}-chord-from`).selectOption({ label: 'S' });
  await (await button(page, 'Нова точка')).click();
  await page.locator(`#${id}-azimuth`).fill('45');
  await page.getByRole('button', { name: 'Поставити точку', exact: true }).click();
  await page.getByRole('button', { name: 'Побудувати відрізок', exact: true }).click();
  await expect(row(page, /^Відрізок SA — твірна/)).toHaveCount(1);
  await builderCondition(page, { label: 'Відрізок SA — твірна' }, 'Паралельна до нього');
  expect((await roundExport(page)).volumes).toHaveLength(2);
  // The ball has no builder of points and segments at all.
  await shapeSelect(page).selectOption({ label: 'Куля' });
  await openAllSections(page);
  await startBuilder(page);
  for (const tool of ['Відрізок між точками', 'Хорда чи відрізок']) {
    await expect(page.getByRole('button', { name: tool, exact: true })).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
