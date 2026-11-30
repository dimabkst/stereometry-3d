/**
 * The section builder on pyramids over every base the app offers besides the triangle (square, parallelogram, trapezoid, regular
 * pentagon, hexagon and octagon), the apex above the base's centroid or displaced, through ordinary interactions. Every case
 * checks the exported specification with the engine's own plane on the exported solid, and the exported parts as meshes: closed,
 * as many as the planes make, their volumes adding up to the pyramid's, base area × height / 3.
 */
import { expect, type Page, test } from '@playwright/test';
import { boxSection } from '../../packages/engine/src/connectors/box.ts';
import {
  builderCondition,
  builderEdgePoint,
  builderExport,
  builderHelper,
  clearBuilderConditions,
  collectErrors,
  expectOnPlane,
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
const along = (p: Vec3, q: Vec3, t: number): Vec3 => [
  p[0] + t * (q[0] - p[0]),
  p[1] + t * (q[1] - p[1]),
  p[2] + t * (q[2] - p[2]),
];
const mid = (p: Vec3, q: Vec3) => along(p, q, 0.5);
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: readonly number[], b: readonly number[]) =>
  (a[0] as number) * (b[0] as number) + (a[1] as number) * (b[1] as number) + (a[2] as number) * (b[2] as number);
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const polygonArea = (corners: readonly Vec3[]) =>
  Math.hypot(
    ...corners.slice(1, -1).reduce<Vec3>(
      (sum, corner, index) => {
        const c = cross(minus(corner, corners[0] as Vec3), minus(corners[index + 2] as Vec3, corners[0] as Vec3));
        return [sum[0] + c[0] / 2, sum[1] + c[1] / 2, sum[2] + c[2] / 2];
      },
      [0, 0, 0],
    ),
  );

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const status = (page: Page) => shown(page, page.locator('#pyramid-builder-status'));
const through = (page: Page) => page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
const parts = (page: Page) => page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ });

/** A pyramid over a base by its polygon or base type, its apex moved where asked, its builder's section added. */
async function pyramid(page: Page, base: string, apex: readonly [string, string] = ['0', '0']): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Піраміда' });
  await openAllSections(page);
  if (base === 'Паралелограм' || base === 'Трапеція') await (await entry(page, 'Тип основи')).selectOption({ label: base });
  else await (await entry(page, 'Багатокутник')).selectOption({ label: base });
  await (await entry(page, 'Зміщення X')).fill(apex[0]);
  await (await entry(page, 'Зміщення Y')).fill(apex[1]);
  await startBuilder(page);
}

/** The export with its parts' shares of the whole, the whole checked against base area × height / 3. */
async function exported(page: Page) {
  const file = await builderExport(page);
  const { v } = file;
  const base = Object.keys(v)
    .filter((name) => name !== 'S')
    .map((name) => v[name] as Vec3);
  const whole = (polygonArea(base) * (v.S as Vec3)[2]) / 3;
  const total = file.volumes.reduce((sum, volume) => sum + volume, 0);
  if (file.settings.connector === undefined) expect(total / whole).toBeCloseTo(1, 3);
  return { ...file, base, whole, shares: file.volumes.map((volume) => volume / whole).sort((a, b) => a - b) };
}

test.describe('polygonal pyramids’ section builder', () => {
  test.describe.configure({ timeout: 150_000 });

  test('A: through S and the diagonal AC of a square base halves the pyramid, after the height and the apex change; a parallelogram too', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await pyramid(page, 'Квадрат', ['0,3', '-0,15']);
    await builderCondition(page, 'v:S', 'Площина проходить через точку');
    await builderCondition(page, 's:A-C', 'Містить відрізок');
    let file = await exported(page);
    expectOnPlane(file.plane, { S: file.v.S as Vec3, A: file.v.A as Vec3, C: file.v.C as Vec3 });
    expect(file.shares).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
    await openSection(page, 'Висота');
    await page.getByLabel(/^\s*Висота\s*$/).fill('1,6');
    await (await entry(page, 'Зміщення X')).fill('-0,4');
    file = await exported(page);
    expect(file.shape).toMatchObject({ heightRatio: 1.6, apexXRatio: -0.4 });
    expectOnPlane(file.plane, { S: file.v.S as Vec3, A: file.v.A as Vec3, C: file.v.C as Vec3 });
    expect(file.shares).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
    // A parallelogram's diagonal halves it too: the two triangles of the base are equal.
    await pyramid(page, 'Паралелограм', ['0,2', '0,1']);
    await builderCondition(page, 'v:S', 'Площина проходить через точку');
    await builderCondition(page, 's:B-D', 'Містить відрізок');
    file = await exported(page);
    expectOnPlane(file.plane, { S: file.v.S as Vec3, B: file.v.B as Vec3, D: file.v.D as Vec3 });
    expect(file.shares).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
    expect(errors).toEqual([]);
  });

  test('B, C: AB and the midpoint of CS hold that of DS; M = C the base, M = S the face SAB; SA and M on BC — at B the face, at C SAC', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    for (const apex of [
      ['0', '0'],
      ['0,35', '0,25'],
    ] as const) {
      await pyramid(page, 'Квадрат', apex);
      await builderCondition(page, 's:A-B', 'Містить відрізок');
      await builderEdgePoint(page, 'S-C', 'C');
      await through(page);
      const file = await exported(page);
      const { v } = file;
      expectOnPlane(file.plane, { A: v.A as Vec3, B: v.B as Vec3, 'midpoint of DS': mid(v.D as Vec3, v.S as Vec3) });
      const edit = async (first: string, second: string) => {
        await (await shown(page, page.locator('li[data-point]'))).last().getByRole('button', { name: 'Змінити' }).click();
        await page.getByRole('radio', { name: 'За відношенням' }).check();
        await page.locator('#pyramid-builder-ratio-first').fill(first);
        await page.locator('#pyramid-builder-ratio-second').fill(second);
        await page.getByRole('button', { name: 'Зберегти точку' }).click();
      };
      await edit('0', '1');
      await expect(await status(page)).toContainText('збігається з гранню ABCD');
      await expect(parts(page)).toBeDisabled();
      await edit('1', '0');
      await expect(await status(page)).toContainText('збігається з гранню SAB');
      await edit('1', '1');
      await expect(await status(page)).toContainText('однозначно');
      // C: SA and M on BC.
      await clearBuilderConditions(page);
      await builderCondition(page, 's:A-S', 'Містить відрізок');
      await builderEdgePoint(page, 'B-C', 'B', ['0', '1']);
      await through(page);
      await expect(await status(page)).toContainText('збігається з гранню SAB');
      await edit('1', '0');
      const diagonal = await exported(page);
      expectOnPlane(diagonal.plane, { S: v.S as Vec3, A: v.A as Vec3, C: v.C as Vec3 });
      expect(diagonal.shares).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3)]);
    }
    expect(errors).toEqual([]);
  });

  test('D: parallel to SAB halfway towards CD — a quadrilateral through the midpoints of AD, BC, CS, DS, the apex moved too', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    for (const apex of [
      ['0', '0'],
      ['-0,3', '0,4'],
    ] as const) {
      await pyramid(page, 'Квадрат', apex);
      await builderCondition(page, 'f:SAB', 'Паралельна грані');
      await (await entry(page, 'Положення')).fill('50');
      const file = await exported(page);
      const { v } = file;
      expectOnPlane(file.plane, {
        'midpoint of AD': mid(v.A as Vec3, v.D as Vec3),
        'midpoint of BC': mid(v.B as Vec3, v.C as Vec3),
        'midpoint of CS': mid(v.C as Vec3, v.S as Vec3),
        'midpoint of DS': mid(v.D as Vec3, v.S as Vec3),
      });
      const { contour } = boxSection(file.shape as never, { longestDimensionMm: 80 }, { box: file.section });
      expect(contour).toHaveLength(4);
    }
    expect(errors).toEqual([]);
  });

  test('E: halfway parallel to the base of every base family — a quarter of its area, an eighth of the volume at the apex', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errors = collectErrors(page);
    for (const [base, apex] of [
      ['Квадрат', ['0', '0']],
      ['Паралелограм', ['0,2', '0,1']],
      ['Трапеція', ['0,1', '-0,1']],
      ['Правильний п’ятикутник', ['0', '0']],
      ['Правильний шестикутник', ['0,3', '0']],
      ['Правильний восьмикутник', ['0', '0,2']],
      // The apex's foot beyond the base.
      ['Квадрат', ['0,9', '0,2']],
    ] as const) {
      await pyramid(page, base, apex);
      await builderCondition(page, `f:${await baseName(page)}`, 'Паралельна грані');
      await (await entry(page, 'Положення')).fill('50');
      const file = await exported(page);
      const { v } = file;
      for (const name of Object.keys(v).filter((corner) => corner !== 'S')) {
        expectOnPlane(file.plane, { [`midpoint of S${name}`]: mid(v[name] as Vec3, v.S as Vec3) });
      }
      const { contour } = boxSection(file.shape as never, { longestDimensionMm: 80 }, { box: file.section });
      expect(polygonArea(contour) / polygonArea(file.base)).toBeCloseTo(1 / 4, 6);
      expect(file.shares[0]).toBeCloseTo(1 / 8, 3);
    }
    expect(errors).toEqual([]);
  });

  test('F: a hexagonal pyramid through S and AC, S and AD — 1/6 and 1/2, the apex moved too; pentagon and octagon diagonals', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errors = collectErrors(page);
    for (const apex of [
      ['0', '0'],
      ['0,3', '0,2'],
    ] as const) {
      await pyramid(page, 'Правильний шестикутник', apex);
      expect(await page.locator('#pyramid-builder-element-list optgroup[label="Діагоналі основ"] option').count()).toBe(9);
      for (const [key, share] of [
        ['s:A-C', 1 / 6],
        ['s:A-D', 1 / 2],
      ] as const) {
        await clearBuilderConditions(page);
        await builderCondition(page, 'v:S', 'Площина проходить через точку');
        await builderCondition(page, key, 'Містить відрізок');
        const file = await exported(page);
        const [p, q] = key.slice(2).split('-') as [string, string];
        expectOnPlane(file.plane, { S: file.v.S as Vec3, [p]: file.v[p] as Vec3, [q]: file.v[q] as Vec3 });
        expect(file.shares[0]).toBeCloseTo(share, 3);
      }
    }
    for (const [base, count, key, share] of [
      ['Правильний п’ятикутник', 5, 's:B-E', undefined],
      ['Правильний восьмикутник', 20, 's:A-E', 1 / 2],
    ] as const) {
      await pyramid(page, base, ['0,15', '0']);
      expect(await page.locator('#pyramid-builder-element-list optgroup[label="Діагоналі основ"] option').count()).toBe(count);
      await builderCondition(page, 'v:S', 'Площина проходить через точку');
      await builderCondition(page, key, 'Містить відрізок');
      const file = await exported(page);
      const [p, q] = key.slice(2).split('-') as [string, string];
      expectOnPlane(file.plane, { S: file.v.S as Vec3, [p]: file.v[p] as Vec3, [q]: file.v[q] as Vec3 });
      if (share !== undefined) expect(file.shares[0]).toBeCloseTo(share, 3);
    }
    expect(errors).toEqual([]);
  });

  test('G: the median SM of SAB turns the plane about SM, S adds nothing, C fixes SMC; an altitude beyond its side; SH follows the apex', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await pyramid(page, 'Правильний п’ятикутник', ['0,25', '0,1']);
    await builderHelper(page, 'Медіана', 'SAB', 'S');
    await expect(page.locator('[data-helper]')).toContainText('Медіана SM трикутника SAB');
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await expect(await status(page)).toContainText('обертання навколо прямої SM');
    await builderCondition(page, 'v:S', 'Площина проходить через точку');
    await expect(await status(page)).toContainText('обертання навколо прямої SM');
    await builderCondition(page, 'v:C', 'Площина проходить через точку');
    await expect(await status(page)).toContainText('однозначно');
    const file = await exported(page);
    const { v } = file;
    expectOnPlane(file.plane, { S: v.S as Vec3, M: mid(v.A as Vec3, v.B as Vec3), C: v.C as Vec3 });
    // A scalene lateral face, obtuse at A: the apex far beyond A; the altitude from B falls beyond A, drawn with SA extended.
    await pyramid(page, 'Квадрат', ['-1,6', '-0,9']);
    await builderHelper(page, 'Висота грані', 'SAB', 'B');
    await expect(page.locator('[data-helper]')).toContainText('на продовженні SA');
    await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
    await expect(page.locator('svg.overlay line.guide')).toHaveCount(1);
    // The height SH and its foot, which follows the apex.
    await (await shown(page, page.getByRole('button', { name: 'Висота піраміди', exact: true }))).click();
    await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
    await builderCondition(page, 'v:C', 'Площина проходить через точку');
    let height = await exported(page);
    expectOnPlane(height.plane, { S: height.v.S as Vec3, H: [(height.v.S as Vec3)[0], (height.v.S as Vec3)[1], 0] });
    await (await entry(page, 'Зміщення X')).fill('-0,5');
    height = await exported(page);
    expectOnPlane(height.plane, {
      S: height.v.S as Vec3,
      H: [(height.v.S as Vec3)[0], (height.v.S as Vec3)[1], 0],
      C: height.v.C as Vec3,
    });
    expect(errors).toEqual([]);
  });

  test('H: three points of different edges at unequal ratios; four coplanar midpoints, then one moved off their plane', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await pyramid(page, 'Правильний п’ятикутник', ['0,2', '-0,1']);
    await builderEdgePoint(page, 'S-A', 'S', ['1', '2']);
    await through(page);
    await builderEdgePoint(page, 'B-C', 'B', ['3', '1']);
    await through(page);
    await builderEdgePoint(page, 'S-D', 'S', ['2', '3']);
    await through(page);
    const file = await exported(page);
    const { v } = file;
    expectOnPlane(file.plane, {
      'SM : MA = 1 : 2': along(v.S as Vec3, v.A as Vec3, 1 / 3),
      'BN : NC = 3 : 1': along(v.B as Vec3, v.C as Vec3, 3 / 4),
      'SP : PD = 2 : 3': along(v.S as Vec3, v.D as Vec3, 2 / 5),
    });
    // A square pyramid's four lateral midpoints: the fourth is redundant.
    await pyramid(page, 'Квадрат', ['0,3', '0,2']);
    for (const corner of ['A', 'B', 'C', 'D']) {
      await builderEdgePoint(page, `S-${corner}`, 'S');
      await through(page);
    }
    await expect(await status(page)).toContainText('однозначно');
    await expect(page.locator('[data-condition]')).toHaveCount(4);
    // The fourth at 1 : 3 instead: incompatible, named, nothing dropped; set back to the midpoint, it is a section again.
    await (await shown(page, page.locator('li[data-point]'))).last().getByRole('button', { name: 'Змінити' }).click();
    await page.getByRole('radio', { name: 'За відношенням' }).check();
    await page.locator('#pyramid-builder-ratio-first').fill('1');
    await page.locator('#pyramid-builder-ratio-second').fill('3');
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expect(await status(page)).toContainText('Умови несумісні');
    await expect(page.locator('[data-condition]')).toHaveCount(4);
    await expect(page.locator('[data-condition].conflicting')).not.toHaveCount(0);
    await (await shown(page, page.locator('li[data-point]'))).last().getByRole('button', { name: 'Змінити' }).click();
    await page.getByRole('radio', { name: 'Середина' }).check();
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expect(await status(page)).toContainText('однозначно');
    expect(errors).toEqual([]);
  });

  test('I: through S and AC with a displaced parallel plane — three parts, the second not through S; the apex moved; magnets and dowels', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await pyramid(page, 'Квадрат', ['0,2', '0,1']);
    await builderCondition(page, 'v:S', 'Площина проходить через точку');
    await builderCondition(page, 's:A-C', 'Містить відрізок');
    await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
    await expect(page.locator('svg.overlay polygon[data-plane="first"]')).toHaveCount(1);
    await expect(page.locator('svg.overlay polygon[data-plane="second"]')).toHaveCount(1);
    let file = await exported(page);
    expect(file.volumes).toHaveLength(3);
    expect(Math.abs(dot(file.second?.normal ?? [], file.v.S as Vec3) - (file.second?.offset ?? 0))).toBeGreaterThan(1);
    expectOnPlane(file.plane, { S: file.v.S as Vec3, A: file.v.A as Vec3, C: file.v.C as Vec3 });
    await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
    await (await entry(page, 'Зміщення X')).fill('-0,3');
    file = await exported(page);
    expect(file.shape).toMatchObject({ apexXRatio: -0.3 });
    expect(file.volumes).toHaveLength(3);
    expectOnPlane(file.plane, { S: file.v.S as Vec3, A: file.v.A as Vec3, C: file.v.C as Vec3 });
    await openSection(page, 'Кріплення');
    for (const connector of ['Магнітні гнізда', 'Знімні штифти']) {
      await (await figureField(page, 'Тип кріплення')).selectOption({ label: connector });
      const joined = await exported(page);
      expect(joined.settings.connector).toBeDefined();
      expect(joined.volumes).toHaveLength(3);
      expectOnPlane(joined.plane, { S: joined.v.S as Vec3, A: joined.v.A as Vec3 });
    }
    expect(errors).toEqual([]);
  });
});

/** The base face's own name, ABCD… as many letters as the base has. */
async function baseName(page: Page): Promise<string> {
  const faces = await page
    .locator('#pyramid-builder-element-list optgroup[label="Грані"] option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  return (faces.find((face) => !face.includes('S')) as string).slice(2);
}

test.describe('polygonal pyramids’ section builder on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('an octagonal pyramid’s twenty diagonals in the list, the controls without horizontal scrolling', async ({ page }) => {
    const errors = collectErrors(page);
    await pyramid(page, 'Правильний восьмикутник');
    await page.locator('#pyramid-builder-element-list').selectOption('s:A-E');
    await expect(page.getByRole('button', { name: 'Містить відрізок', exact: true })).toBeVisible();
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
    expect(errors).toEqual([]);
  });
});
