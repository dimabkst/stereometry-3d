/**
 * The section builder on parallelepipeds and prisms, right and oblique, through ordinary interactions. Every case checks the
 * exported specification with the engine's own plane on the exported solid, and the exported parts as meshes: closed, as many as
 * the planes make, their volumes adding up to the prism's, base area × height.
 *
 * Tolerance: the builder passes its planes as exact doubles; the engine's plane holds the required points within roundoff of an
 * 80 mm solid, far below 1e-6 mm. Volumes come from Float32 meshes: shares within a thousandth.
 */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { boxPlane, boxVertices } from '../../packages/engine/src/connectors/box.ts';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, meshVolume } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  builderEdgePoint,
  builderHelper,
  clearBuilderConditions,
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

type Vec3 = readonly [number, number, number];
const TOLERANCE_MM = 1e-6;
const dot = (a: Vec3, b: readonly number[]) => a[0] * (b[0] as number) + a[1] * (b[1] as number) + a[2] * (b[2] as number);
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const length = (a: Vec3) => Math.hypot(...a);
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;
const mid = (p: Vec3, q: Vec3) => along(p, q, 1, 1);

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const status = (page: Page) => shown(page, page.locator('[id$="-builder-status"]').first());
const through = (page: Page) => page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
const parts = (page: Page) => page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ });

/** A solid by its label, its fields filled, its builder's section added. */
async function solid(page: Page, label: string, fields: Record<string, string> = {}, choices: Record<string, string> = {}) {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label });
  await openAllSections(page);
  for (const [field, option] of Object.entries(choices)) await (await entry(page, field)).selectOption({ label: option });
  for (const [field, value] of Object.entries(fields)) await (await entry(page, field)).fill(value);
  await startBuilder(page);
}

async function exported(page: Page) {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const button = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  const { model } = readThreeMf(bytes);
  for (const { mesh } of model.objects) expect(findMeshDefects(mesh)).toEqual([]);
  const settings = JSON.parse(readThreeMfPart(bytes, MODEL_SETTINGS_PATH) as string).sourceModel;
  const { inclinationInput: _input, ratioReference: _reference, ...shape } = settings.shape;
  const v = boxVertices(shape, { longestDimensionMm: settings.longestDimensionMm }) as unknown as Record<string, Vec3>;
  const plane = boxPlane(v as never, settings.section);
  const lower = Object.keys(v).filter((name) => name.length === 1);
  // Base area by the shoelace formula, the base in z = 0, times the height: the upper base lies at z = h.
  const area = Math.abs(
    lower.reduce((sum, name, index) => {
      const [p, q] = [v[name] as Vec3, v[lower[(index + 1) % lower.length] as string] as Vec3];
      return sum + p[0] * q[1] - q[0] * p[1];
    }, 0) / 2,
  );
  const whole = area * (v.A1 as Vec3)[2];
  const volumes = model.objects.filter(({ name }) => !/dowel|magnet/.test(name)).map(({ mesh }) => meshVolume(mesh));
  if (settings.connector === undefined) expect(volumes.reduce((sum, value) => sum + value, 0) / whole).toBeCloseTo(1, 3);
  const second =
    settings.section.secondPositionPercent === undefined
      ? undefined
      : {
          normal: plane.normal,
          offset: plane.extent.min + (settings.section.secondPositionPercent / 100) * (plane.extent.max - plane.extent.min),
        };
  return {
    settings,
    section: settings.section,
    shape,
    v,
    plane,
    second,
    volumes,
    whole,
    objects: model.objects.map((o) => o.name),
  };
}

function expectOn(plane: { normal: readonly number[]; offset: number }, points: Record<string, Vec3>): void {
  for (const [name, point] of Object.entries(points)) {
    expect.soft(Math.abs(dot(point, plane.normal) - plane.offset), `${name} on the plane`).toBeLessThan(TOLERANCE_MM);
  }
}
const shares = (file: { volumes: number[]; whole: number }) => file.volumes.map((volume) => volume / file.whole).sort();

test.describe('prism section builder', () => {
  test.describe.configure({ timeout: 150_000 });

  for (const [label, fields] of [
    ['Прямокутний паралелепіпед', { 'Ширина AD': '1,5', 'Висота AA₁': '2' }],
    ['Паралелепіпед', { 'Сторона AD': '0,75', 'Кут BAD': '50', 'Зміщення X': '0,5', 'Зміщення Y': '0,25' }],
  ] as const) {
    test(`A: ${label} — AB₁ and the midpoint of DD₁ hold the midpoint of C₁D₁; at 1 : 2, N = D₁ + ⅔(C₁ − D₁), after changes too`, async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await solid(page, label, fields);
      await builderCondition(page, 's:A-B1', 'Містить відрізок');
      await builderEdgePoint(page, 'D-D1', 'D');
      await through(page);
      let file = await exported(page);
      let { v } = file;
      expectOn(file.plane, { A: v.A as Vec3, B1: v.B1 as Vec3, 'midpoint of C₁D₁': mid(v.C1 as Vec3, v.D1 as Vec3) });
      await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
      await page.getByRole('radio', { name: 'За відношенням' }).check();
      await page.locator('[id$="-builder-ratio-first"]').fill('1');
      await page.locator('[id$="-builder-ratio-second"]').fill('2');
      await page.getByRole('button', { name: 'Зберегти точку' }).click();
      const n = (w: Record<string, Vec3>) => along(w.D1 as Vec3, w.C1 as Vec3, 2, 1);
      file = await exported(page);
      ({ v } = file);
      expectOn(file.plane, { M: along(v.D as Vec3, v.D1 as Vec3, 1, 2), N: n(v) });
      // New proportions and, for the oblique one, a new lean: the same named elements, the same relations.
      if (label === 'Паралелепіпед') {
        await (await entry(page, 'Кут BAD')).fill('75');
        await (await entry(page, 'Зміщення X')).fill('-0,3');
      } else await (await entry(page, 'Висота AA₁')).fill('1,3');
      file = await exported(page);
      ({ v } = file);
      expect(file.shape).toMatchObject(
        label === 'Паралелепіпед' ? { baseAngleDeg: 75, offsetXRatio: -0.3 } : { heightRatio: 1.3 },
      );
      expectOn(file.plane, { A: v.A as Vec3, B1: v.B1 as Vec3, M: along(v.D as Vec3, v.D1 as Vec3, 1, 2), N: n(v) });
      expect(errors).toEqual([]);
    });
  }

  test('B, C: an oblique parallelepiped — a third parallel to ABCD; AA₁C₁C halves it; longitudinal versus upright; ⟂ AA₁', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'Паралелепіпед', { 'Сторона AD': '0,75', 'Кут BAD': '50', 'Зміщення X': '-0,2', 'Зміщення Y': '0,6' });
    await builderCondition(page, 'f:ABCD', 'Паралельна грані');
    await builderEdgePoint(page, 'A-A1', 'A', ['1', '2']);
    await through(page);
    let file = await exported(page);
    expect(shares(file)).toEqual([expect.closeTo(1 / 3, 3), expect.closeTo(2 / 3, 3)]);
    await clearBuilderConditions(page);
    for (const key of ['v:A', 'v:C', 'v:A1']) await builderCondition(page, key, 'Площина проходить через точку');
    file = await exported(page);
    const { v } = file;
    expectOn(file.plane, { C1: v.C1 as Vec3 });
    expect(shares(file)).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
    // Containing AC: parallel to AA₁ (n · AA₁ = 0), or perpendicular to ABCD (n · z = 0) — two planes, as AA₁ leans off AC.
    const aa1 = minus(v.A1 as Vec3, v.A as Vec3);
    await clearBuilderConditions(page);
    await builderCondition(page, 's:A-C', 'Містить відрізок');
    await builderCondition(page, 's:A-A1', 'Паралельна до нього');
    const longitudinal = await exported(page);
    expect(dot(aa1, longitudinal.plane.normal)).toBeCloseTo(0, 6);
    expectOn(longitudinal.plane, { A: v.A as Vec3, C: v.C as Vec3, A1: v.A1 as Vec3, C1: v.C1 as Vec3 });
    await page.getByRole('button', { name: 'Видалити умову «Паралельна до прямої AA₁»' }).click();
    await builderCondition(page, 'f:ABCD', 'Перпендикулярна до грані');
    const upright = await exported(page);
    expect(upright.plane.normal[2] as number).toBeCloseTo(0, 9);
    expectOn(upright.plane, { A: v.A as Vec3, C: v.C as Vec3 });
    expect(Math.abs(Math.abs(dot(longitudinal.plane.normal as unknown as Vec3, upright.plane.normal)) - 1)).toBeGreaterThan(1e-3);
    // Perpendicular to AA₁: the normal along the actual lateral edge.
    await clearBuilderConditions(page);
    await builderCondition(page, 's:A-A1', 'Перпендикулярна до нього');
    await (await entry(page, 'Положення')).fill('50');
    const normal = await exported(page);
    expect(Math.abs(dot(aa1, normal.plane.normal)) / length(aa1)).toBeCloseTo(1, 9);
    expect(errors).toEqual([]);
  });

  for (const [name, fields] of [
    ['right', { 'Сторона AC': '1,5', 'Кут BAC': '70' }],
    ['oblique', { 'Сторона AC': '1,5', 'Кут BAC': '70', 'Зміщення X': '0,4', 'Зміщення Y': '-0,2' }],
  ] as const) {
    test(`D: a scalene ${name} triangular prism — median AM along AA₁ halves it; AB and P on CC₁, P = C the base, P = C₁ the section ABC₁; the upper base’s median`, async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await solid(page, 'Призма', fields, { 'Тип основи': 'Трикутник' });
      await builderHelper(page, 'Медіана', 'ABC', 'A');
      await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
      await builderCondition(page, 's:A-A1', 'Паралельна до нього');
      let file = await exported(page);
      const { v } = file;
      expectOn(file.plane, { A: v.A as Vec3, M: mid(v.B as Vec3, v.C as Vec3), A1: v.A1 as Vec3 });
      expect(shares(file)).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
      // The median of the upper base from A₁: its own helper, to the midpoint of B₁C₁, the same plane.
      await builderHelper(page, 'Медіана', 'A1B1C1', 'A1');
      await expect(page.locator('[data-helper]').last()).toContainText('трикутника A₁B₁C₁');
      await clearBuilderConditions(page);
      await page.locator('[id$="-builder-element-list"]').selectOption({ label: 'Медіана A₁N трикутника A₁B₁C₁' });
      await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
      await builderCondition(page, 's:A-A1', 'Паралельна до нього');
      file = await exported(page);
      expectOn(file.plane, { A: v.A as Vec3, 'midpoint of BC': mid(v.B as Vec3, v.C as Vec3) });
      // AB and P on CC₁: P = C gives the base ABC, said; P = C₁ the genuine section ABC₁.
      await clearBuilderConditions(page);
      await builderCondition(page, 's:A-B', 'Містить відрізок');
      await builderEdgePoint(page, 'C-C1', 'C', ['0', '1']);
      await through(page);
      await expect(await status(page)).toContainText('збігається з гранню ABC');
      await expect(parts(page)).toBeDisabled();
      await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
      await page.locator('[id$="-builder-ratio-first"]').fill('1');
      await page.locator('[id$="-builder-ratio-second"]').fill('0');
      await page.getByRole('button', { name: 'Зберегти точку' }).click();
      await expect(await status(page)).toContainText('однозначно');
      file = await exported(page);
      expectOn(file.plane, { A: v.A as Vec3, B: v.B as Vec3, C1: v.C1 as Vec3 });
      // The pyramid ABCC₁ cut off is a third of the prism.
      expect(shares(file)).toEqual([expect.closeTo(1 / 3, 3), expect.closeTo(2 / 3, 3)]);
      expect(errors).toEqual([]);
    });
  }

  test('E: base diagonals 2, 5 and 9; a regular hexagonal prism through AC and AD along AA₁, AC and DF distinct; oblique too', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    for (const [polygon, count] of [
      ['Квадрат', 2],
      ['Правильний п’ятикутник', 5],
      ['Правильний шестикутник', 9],
    ] as const) {
      await solid(page, 'Призма', {}, { Багатокутник: polygon });
      const groups = await page
        .locator('[id$="-builder-element-list"] optgroup[label="Діагоналі основ"] option')
        .allTextContents();
      expect(groups.filter((text) => !text.includes('₁'))).toHaveLength(count);
      expect(groups).toHaveLength(2 * count);
    }
    for (const offset of ['0', '0,3']) {
      await solid(page, 'Призма', { 'Зміщення X': offset }, { Багатокутник: 'Правильний шестикутник' });
      const along = async (key: string) => {
        await clearBuilderConditions(page);
        await builderCondition(page, key, 'Містить відрізок');
        await builderCondition(page, 's:A-A1', 'Паралельна до нього');
        return exported(page);
      };
      const ac = await along('s:A-C');
      expectOn(ac.plane, { A: ac.v.A as Vec3, C: ac.v.C as Vec3, A1: ac.v.A1 as Vec3 });
      expect(shares(ac)).toEqual([expect.closeTo(1 / 6, 3), expect.closeTo(5 / 6, 3)]);
      const ad = await along('s:A-D');
      expect(shares(ad)).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
      const df = await along('s:D-F');
      expect(Math.abs(Math.abs(dot(ac.plane.normal as unknown as Vec3, df.plane.normal)) - 1)).toBeLessThan(1e-9);
      expect(Math.abs(dot(ac.v.D as Vec3, ac.plane.normal) - ac.plane.offset)).toBeGreaterThan(1);
      expectOn(df.plane, { D: df.v.D as Vec3, F: df.v.F as Vec3 });
      expect(shares(df)).toEqual([expect.closeTo(1 / 6, 3), expect.closeTo(5 / 6, 3)]);
    }
    expect(errors).toEqual([]);
  });

  test('E: a non-parallelogram trapezoidal prism — its two base diagonals, each along AA₁, oblique', async ({ page }) => {
    const errors = collectErrors(page);
    await solid(page, 'Призма', { 'Зміщення X': '0,3' }, { 'Тип основи': 'Трапеція' });
    const diagonals = await page
      .locator('[id$="-builder-element-list"] optgroup[label="Діагоналі основ"] option')
      .allTextContents();
    expect(diagonals).toEqual(['Діагональ основи AC', 'Діагональ основи BD', 'Діагональ основи A₁C₁', 'Діагональ основи B₁D₁']);
    for (const key of ['s:A-C', 's:B-D']) {
      await clearBuilderConditions(page);
      await builderCondition(page, key, 'Містить відрізок');
      await builderCondition(page, 's:A-A1', 'Паралельна до нього');
      const file = await exported(page);
      const [p, q] = key.slice(2).split('-') as [string, string];
      expectOn(file.plane, { [p]: file.v[p] as Vec3, [q]: file.v[q] as Vec3, [`${p}₁`]: file.v[`${p}1`] as Vec3 });
    }
    expect(errors).toEqual([]);
  });

  test('F: a base trace at 30° to AB along AA₁ — upright in a right prism, leaning in an oblique one; a segment at an angle to a face, both positions', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    for (const offset of ['0', '0,4']) {
      await solid(
        page,
        'Призма',
        { 'Зміщення X': offset, 'Зміщення Y': offset === '0' ? '0' : '0,3' },
        { Багатокутник: 'Квадрат' },
      );
      await builderCondition(page, 's:A-A1', 'Паралельна до нього');
      await builderCondition(page, 'f:ABCD', 'Слід у грані під кутом до ребра');
      const condition = page.locator('[data-condition]').last();
      await expect(condition.locator('select')).toHaveValue('A-B');
      await condition.getByRole('textbox', { name: 'Кут сліду до ребра, °' }).fill('30');
      await expect(condition).toContainText('Слід у грані ABCD під кутом 30° до ребра AB');
      // The trace's direction leaves the position: the plane still moves; 50 % puts it through the centre.
      await expect(await status(page)).toContainText('лишається зсув');
      await (await entry(page, 'Положення')).fill('50');
      const file = await exported(page);
      const trace = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0] as const;
      expect(dot(trace, file.plane.normal)).toBeCloseTo(0, 9);
      expect(dot(minus(file.v.A1 as Vec3, file.v.A as Vec3), file.plane.normal)).toBeCloseTo(0, 6);
      if (offset === '0') expect(file.plane.normal[2] as number).toBeCloseTo(0, 9);
      else expect(Math.abs(file.plane.normal[2] as number)).toBeGreaterThan(1e-3);
    }
    // Between planes: AC at 60° to ABCD, both positions; one that does not cut keeps every control to return.
    await clearBuilderConditions(page);
    await builderCondition(page, 's:A-C', 'Містить відрізок');
    await builderCondition(page, 'f:ABCD', 'Під кутом до грані');
    await page.locator('[data-condition]').last().getByRole('textbox', { name: 'Кут між площинами, °' }).fill('60');
    await expect(await status(page)).toContainText('2 різні площини');
    for (const index of [1, 2]) {
      await page.getByRole('radio', { name: new RegExp(`^Положення ${index}:`) }).check();
      const file = await exported(page);
      expect(Math.abs(file.plane.normal[2] as number)).toBeCloseTo(0.5, 9);
      expectOn(file.plane, { A: file.v.A as Vec3, C: file.v.C as Vec3 });
    }
    // Through AB at 20° to ABCD: one position leans out of the prism; chosen, it says so, and the other is one click away.
    await clearBuilderConditions(page);
    await builderCondition(page, 's:A-B', 'Містить відрізок');
    await builderCondition(page, 'f:ABCD', 'Під кутом до грані');
    await page.locator('[data-condition]').last().getByRole('textbox', { name: 'Кут між площинами, °' }).fill('20');
    await page.getByRole('radio', { name: /не розтинає призму/ }).check();
    await expect(await status(page)).toContainText('не розтинає');
    await expect(parts(page)).toBeDisabled();
    await expect(page.locator('[data-condition]').last().getByRole('textbox', { name: 'Кут між площинами, °' })).toBeEditable();
    await page.getByRole('radio', { name: /^Положення \d: [^—]*$/ }).check();
    expectOn((await exported(page)).plane, {});
    expect(errors).toEqual([]);
  });

  test('G: a second parallel plane, three parts; height, base and lean changed — both planes, the conditions and the parts follow', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'Призма', { 'Зміщення X': '0,2' }, { Багатокутник: 'Правильний шестикутник' });
    await builderCondition(page, 's:A-D', 'Містить відрізок');
    await builderCondition(page, 's:A-A1', 'Паралельна до нього');
    await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
    await (await entry(page, 'Другий переріз: положення')).fill('80');
    let file = await exported(page);
    expect(file.volumes).toHaveLength(3);
    expectOn(file.plane, { A: file.v.A as Vec3, D: file.v.D as Vec3, A1: file.v.A1 as Vec3 });
    // The second plane takes the orientation only: not through A or D.
    expect(Math.abs(dot(file.v.A as Vec3, file.second?.normal ?? []) - (file.second?.offset ?? 0))).toBeGreaterThan(1);
    // Picking is on since «Додати переріз»: the construction view shows both planes.
    await expect(await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).toBeVisible();
    await expect(page.locator('svg.overlay polygon[data-plane="first"]')).toHaveCount(1);
    await expect(page.locator('svg.overlay polygon[data-plane="second"]')).toHaveCount(1);
    await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
    await openSection(page, 'Висота');
    await page.getByLabel(/^\s*Висота( AA₁)?\s*$/).fill('2,5');
    await (await entry(page, 'Зміщення X')).fill('-0,4');
    await (await entry(page, 'Зміщення Y')).fill('0,3');
    file = await exported(page);
    expect(file.shape).toMatchObject({ heightRatio: 2.5, offsetXRatio: -0.4, offsetYRatio: 0.3 });
    expect(file.volumes).toHaveLength(3);
    expectOn(file.plane, { A: file.v.A as Vec3, D: file.v.D as Vec3, A1: file.v.A1 as Vec3, D1: file.v.D1 as Vec3 });
    expect(file.section.secondPositionPercent).toBe(80);
    // A base with fewer sides: AD survives in a pentagon, as a diagonal; a condition on a vertex it lacks is named.
    await builderCondition(page, 'v:F', 'Площина проходить через точку');
    await expect(await status(page)).toContainText('Умови несумісні');
    await (await entry(page, 'Багатокутник')).selectOption({ label: 'Правильний п’ятикутник' });
    await expect(await status(page)).toContainText('Вершини F у цьому тілі немає');
    await page.getByRole('button', { name: 'Видалити умову «Через вершину F»' }).click();
    file = await exported(page);
    expectOn(file.plane, { A: file.v.A as Vec3, D: file.v.D as Vec3, A1: file.v.A1 as Vec3 });
    expect(errors).toEqual([]);
  });

  test('connectors: a prism cut through AC along AA₁ takes magnet pockets in both parts, the same plane in the file', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await solid(page, 'Призма', {}, { Багатокутник: 'Правильний шестикутник' });
    await builderCondition(page, 's:A-D', 'Містить відрізок');
    await builderCondition(page, 's:A-A1', 'Паралельна до нього');
    await openSection(page, 'Кріплення');
    await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
    const file = await exported(page);
    expect(file.settings.connector.dimensions.pairs.length).toBeGreaterThan(0);
    expectOn(file.plane, { A: file.v.A as Vec3, D: file.v.D as Vec3, A1: file.v.A1 as Vec3 });
    // Pockets take volume out of both parts, nothing more.
    expect(file.volumes.reduce((sum, value) => sum + value, 0)).toBeLessThan(file.whole);
    expect(file.volumes.reduce((sum, value) => sum + value, 0)).toBeGreaterThan(0.97 * file.whole);
    expect(errors).toEqual([]);
  });
});

test.describe('prism section builder on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a trace angle’s edge and angle, and the diagonal lists, fit without horizontal scrolling', async ({ page }) => {
    const errors = collectErrors(page);
    await solid(page, 'Призма', {}, { Багатокутник: 'Правильний восьмикутник' });
    await builderCondition(page, 'f:ABCDEFGH', 'Слід у грані під кутом до ребра');
    await page.locator('[data-condition]').last().locator('select').selectOption('C-D');
    await expect(page.locator('[data-condition]').last()).toContainText('до ребра CD');
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    expect(errors).toEqual([]);
  });
});
