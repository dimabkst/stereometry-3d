import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { boxPlane, boxSection, boxVertices } from '../../packages/engine/src/connectors/box.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { measureMesh } from '../../packages/engine/src/mesh.ts';
import {
  builderCondition,
  builderEdgePoint,
  builderExport,
  builderHelper,
  clearBuilderConditions,
  collectErrors,
  expectOnPlane,
  figureField,
  openAllSections,
  openSection,
  openSectionScreen,
  previewViewport,
  prismHeight,
  selectSolid,
  shapeSelect,
  shown,
  startBuilder,
} from './helpers.ts';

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
    section: JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string).sourceModel.section,
  };
}

test('a cube-shaped rectangular parallelepiped’s diagonal section, then a plane through an edge and a midpoint, labelled in the preview', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await selectSolid(page, 'Куб');
  await openAllSections(page);
  await startBuilder(page);
  // The diagonal section: containing AC, parallel to the lateral edge AA₁.
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  const diagonal = await builderExport(page);
  expect(diagonal.fileName).toBe('cuboid-inclined-section.3mf');
  expect(diagonal.names).toEqual(['cuboid-part-1', 'cuboid-part-2']);
  const { v } = diagonal;
  expectOnPlane(diagonal.plane, { A: v.A as Point, C: v.C as Point, A1: v.A1 as Point, C1: v.C1 as Point });
  // The vertices are named in the preview, as the builder names them; those on the plane, on both parts apart.
  await expect(page.locator('model-viewer .point-label')).toHaveText(
    ['A', 'A', 'B', 'C', 'C', 'D', 'A₁', 'A₁', 'B₁', 'C₁', 'C₁', 'D₁'],
    { timeout: 30_000 },
  );
  // Through AB and the midpoint of CC₁.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-B', 'Містить відрізок');
  await builderEdgePoint(page, 'C-C1', 'C');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  const edge = await builderExport(page);
  expectOnPlane(edge.plane, { A: v.A as Point, B: v.B as Point, 'midpoint of CC₁': midpoint(v.C as Point, v.C1 as Point) });
  // Every point of BB₁ gives the face ABB₁A₁ with AB: said, and nothing to download.
  await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
  await page.locator('#cuboid-builder-point-edge').selectOption('B-B1');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('#cuboid-builder-status')).toContainText('збігається з гранню ABB₁A₁');
  await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
  // Through AC and A, a point of its own line: nothing more is fixed, the plane still turns about AC, said.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  await builderCondition(page, 'v:A', 'Площина проходить через точку');
  await expect(page.locator('#cuboid-builder-status')).toContainText('обертання навколо прямої AC');
  expect(errors).toEqual([]);
});

test('a parallelepiped cut by two parallel planes into three parts, with magnets at both', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Паралелепіпед' });
  await openAllSections(page);
  await startBuilder(page);
  // Parallel to ABCD through AM : MA₁ = 3 : 7, and a second plane at 60 %.
  await builderCondition(page, 'f:ABCD', 'Паралельна грані');
  await builderEdgePoint(page, 'A-A1', 'A', ['3', '7']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await (await entry(page, 'Другий переріз: положення')).fill('60');
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  const three = await builderExport(page);
  expect(three.names.slice(0, 3)).toEqual([
    'parallelepiped-lower-part',
    'parallelepiped-middle-part',
    'parallelepiped-upper-part',
  ]);
  const { v } = three;
  expectOnPlane(three.plane, { M: along(v.A as Point, v.A1 as Point, 0.3), K: along(v.C as Point, v.C1 as Point, 0.3) });
  expectOnPlane(three.second, { 'AL : LA₁ = 3 : 2': along(v.A as Point, v.A1 as Point, 0.6) });
  // Too close: the second position is refused at the print's scale, said beside the builder.
  await (await entry(page, 'Другий переріз: положення')).fill('33');
  await expect(page.locator('#parallelepiped-builder-limit')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
  await (await shown(page, page.getByRole('button', { name: 'Прибрати другий переріз', exact: true }))).click();
  const two = await builderExport(page);
  expect(two.names.slice(0, 2)).toEqual(['parallelepiped-lower-part', 'parallelepiped-upper-part']);
  expect(errors).toEqual([]);
});

test('a triangle cut off a corner, perpendicular to a body diagonal', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Прямокутний паралелепіпед' });
  await openAllSections(page);
  await startBuilder(page);
  await builderCondition(page, 's:A-C1', 'Перпендикулярна до нього');
  // The segment gives the direction only: the angles are locked, the position is free.
  await expect(await entry(page, 'Кут до площини основи')).toBeDisabled();
  // Below B's level along AC₁ (1 / 7,25 of the extent for 1 × 1,5 × 2): only A is cut off, a triangle.
  await (await entry(page, 'Положення')).fill('12');
  const corner = await builderExport(page);
  const d = [0, 1, 2].map((i) => ((corner.v.C1 as Point)[i] as number) - ((corner.v.A as Point)[i] as number));
  expect(Math.abs(dotOf(corner.plane.normal, d as unknown as Point)) / Math.hypot(...d)).toBeCloseTo(1, 9);
  // Near a corner: three vertices on one side, a triangle.
  const { contour } = boxSection(corner.shape as never, { longestDimensionMm: 80 }, { box: corner.section });
  expect(contour).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('the section through the diagonal AC and the midpoint of B₁C₁ of a parallelepiped, with magnets', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Паралелепіпед' });
  await openAllSections(page);
  await startBuilder(page);
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  await builderEdgePoint(page, 'B1-C1', 'B1');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  const smooth = await builderExport(page);
  const { v } = smooth;
  expectOnPlane(smooth.plane, { A: v.A as Point, C: v.C as Point, M: midpoint(v.B1 as Point, v.C1 as Point) });
  expect(smooth.names).toEqual(['parallelepiped-part-1', 'parallelepiped-part-2']);
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  const magnets = await builderExport(page);
  expect(magnets.names.slice(0, 2)).toEqual(['parallelepiped-part-1', 'parallelepiped-part-2']);
  // M at either end of B₁C₁: through B₁, then through C₁.
  for (const [first, second, end] of [
    ['0', '1', 'B1'],
    ['1', '0', 'C1'],
  ] as const) {
    await (await shown(page, page.locator('li[data-point]'))).getByRole('button', { name: 'Змінити' }).click();
    await page.getByRole('radio', { name: 'За відношенням' }).check();
    await page.locator('#parallelepiped-builder-ratio-first').fill(first);
    await page.locator('#parallelepiped-builder-ratio-second').fill(second);
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    expectOnPlane((await builderExport(page)).plane, { [end]: v[end] as Point, A: v.A as Point });
  }
  expect(errors).toEqual([]);
});

/** Each label in the preview: where it is drawn, its anchor, and its part's geometry as model-viewer's scene has them now. */
type LabelGeometry = {
  readonly name: string;
  readonly parts: readonly string[];
  /** The label's centre on the page, and its anchor projected by the current camera onto the current canvas. */
  readonly drawn: readonly [number, number];
  readonly projected: readonly [number, number];
  /** The anchor in the scene, metres; and per part, its node's world matrix and the distance to the nearest mesh vertex. */
  readonly anchor: readonly [number, number, number];
  readonly onParts: readonly { readonly matrix: readonly number[]; readonly nearestM: number }[];
};

async function labelGeometry(page: Page): Promise<LabelGeometry[]> {
  return page.evaluate(() => {
    type Vector = { x: number; y: number; z: number; set(x: number, y: number, z: number): Vector; clone(): Vector };
    type Node = {
      name: string;
      isMesh?: boolean;
      matrixWorld: { elements: number[] };
      geometry?: {
        attributes: { position: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } };
      };
      children: Node[];
      traverse(visit: (node: Node) => void): void;
      position: Vector;
    };
    const viewer = document.querySelector('model-viewer') as unknown as Record<symbol, unknown> & HTMLElement;
    const symbol = Object.getOwnPropertySymbols(viewer).find((candidate) => candidate.description === 'scene') as symbol;
    const scene = viewer[symbol] as {
      target: Node;
      getCamera(): unknown;
      updateMatrixWorld(force: boolean): void;
    };
    scene.updateMatrixWorld(true);
    const camera = scene.getCamera() as { updateMatrixWorld(): void };
    camera.updateMatrixWorld();
    const box = viewer.getBoundingClientRect();
    const apply = (m: readonly number[], point: readonly number[]) => {
      const [x = 0, y = 0, z = 0] = point;
      return [0, 1, 2].map((row) => (m[row] ?? 0) * x + (m[4 + row] ?? 0) * y + (m[8 + row] ?? 0) * z + (m[12 + row] ?? 0));
    };
    const nodes: Node[] = [];
    scene.target.traverse((node) => {
      if (/-(part-1|part-2|lower-part|middle-part|upper-part)$/.test(node.name)) nodes.push(node);
    });
    const nodeOf = (part: string) => nodes.find((node) => node.name.endsWith(`-${part}`) || node.name.endsWith(`-${part}-part`));
    return [...document.querySelectorAll<HTMLElement>('model-viewer .point-label')].map((label) => {
      const local = (label.dataset.position ?? '').split(' ').map((value) => Number.parseFloat(value));
      const anchor = apply(scene.target.matrixWorld.elements, local) as [number, number, number];
      const point = (
        scene.target.position.clone() as unknown as { set(x: number, y: number, z: number): { project(c: unknown): Vector } }
      )
        .set(...anchor)
        .project(camera);
      const rect = label.getBoundingClientRect();
      const parts = (label.dataset.parts ?? '').split(' ').filter((part) => part !== '');
      return {
        name: label.textContent ?? '',
        parts,
        drawn: [rect.left + rect.width / 2, rect.top + rect.height / 2] as [number, number],
        projected: [box.left + ((point.x + 1) / 2) * box.width, box.top + ((1 - point.y) / 2) * box.height] as [number, number],
        anchor,
        onParts: parts.map((part) => {
          const node = nodeOf(part);
          let nearestM = Number.POSITIVE_INFINITY;
          node?.traverse((child) => {
            const position = child.isMesh === true ? child.geometry?.attributes.position : undefined;
            if (position === undefined) return;
            for (let index = 0; index < position.count; index += 1) {
              const [x = 0, y = 0, z = 0] = apply(child.matrixWorld.elements, [
                position.getX(index),
                position.getY(index),
                position.getZ(index),
              ]);
              nearestM = Math.min(nearestM, Math.hypot(x - anchor[0], y - anchor[1], z - anchor[2]));
            }
          });
          return { matrix: node?.matrixWorld.elements ?? [], nearestM };
        }),
      };
    });
  });
}

const PIXEL_TOLERANCE = 1.5;
const VERTEX_TOLERANCE_M = 1e-6;

/**
 * Every label is drawn over its anchor as the camera projects it onto the canvas, and its anchor is its own vertex: a vertex of
 * each part it names, as that part's node places it, the solid's named corner moved by that very node.
 */
async function expectLabelsOnVertices(page: Page, shape: Parameters<typeof boxVertices>[0]): Promise<LabelGeometry[]> {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  let labels: LabelGeometry[] = [];
  await expect
    .poll(async () => {
      labels = await labelGeometry(page);
      return (
        labels.length > 0 &&
        labels.every(({ drawn, projected }) => Math.hypot(drawn[0] - projected[0], drawn[1] - projected[1]) <= PIXEL_TOLERANCE)
      );
    })
    .toBe(true);
  const corners = boxVertices(shape, { longestDimensionMm: 80 });
  for (const label of labels) {
    expect(label.parts.length).toBeGreaterThan(0);
    const [x, y, z] = corners[label.name.replace('₁', '1') as keyof typeof corners];
    for (const { matrix, nearestM } of label.onParts) {
      expect(nearestM).toBeLessThan(VERTEX_TOLERANCE_M);
      const at = (index: number) => matrix[index] ?? 0;
      const expected = [0, 1, 2].map(
        (row) => (at(row) * x) / 1000 + (at(4 + row) * z) / 1000 - (at(8 + row) * y) / 1000 + at(12 + row),
      );
      expect(Math.hypot(...expected.map((value, axis) => value - (label.anchor[axis] ?? 0)))).toBeLessThan(VERTEX_TOLERANCE_M);
    }
  }
  return labels;
}

const orbit = async (page: Page, value: string) =>
  page.evaluate((orbitValue) => {
    const viewer = document.querySelector('model-viewer') as HTMLElement & { cameraOrbit: string; jumpCameraToGoal(): void };
    viewer.cameraOrbit = orbitValue;
    viewer.jumpCameraToGoal();
  }, value);

test('vertex labels stay on their vertices: unequal edges, both views, the camera turned and the viewport resized', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Прямокутний паралелепіпед' });
  await openAllSections(page);
  await (await entry(page, 'Ширина AD')).fill('0,25');
  await (await entry(page, 'Висота AA₁')).fill('3');
  const shape = { kind: 'cuboid', widthRatio: 0.25, heightRatio: 3 } as const;
  await startBuilder(page);
  // Parallel to BCC₁B₁ at 3 : 7 towards DAA₁D₁: through the point of BA at BM : MA = 3 : 7.
  await builderCondition(page, 'f:BCC1B1', 'Паралельна грані');
  await builderEdgePoint(page, 'A-B', 'B', ['3', '7']);
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  // Apart: no vertex lies on the plane, so each is named once, on the part that keeps it.
  const apart = await expectLabelsOnVertices(page, shape);
  expect(apart.map((label) => label.name).sort()).toEqual(['A', 'A₁', 'B', 'B₁', 'C', 'C₁', 'D', 'D₁']);
  await (await shown(page, page.getByLabel('Розсунути частини'))).uncheck();
  await expectLabelsOnVertices(page, shape);
  await orbit(page, '150deg 110deg auto');
  await expectLabelsOnVertices(page, shape);
  await page.setViewportSize({ width: 900, height: 700 });
  await expectLabelsOnVertices(page, shape);
  // The dimensions change: the labels go with the new vertices.
  await (await entry(page, 'Висота AA₁')).fill('1,5');
  await expectLabelsOnVertices(page, { kind: 'cuboid', widthRatio: 0.25, heightRatio: 1.5 });
  expect(errors).toEqual([]);
});

test('vertex labels on a parallelepiped leaning both ways, cut through four vertices and then into three parts', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Паралелепіпед' });
  await openAllSections(page);
  await openSection(page, 'Нахил');
  await (await entry(page, 'Зміщення X')).fill('0,5');
  await (await entry(page, 'Зміщення Y')).fill('-0,4');
  const shape = {
    kind: 'parallelepiped',
    baseSideRatio: 1,
    heightRatio: 1,
    baseAngleDeg: 60,
    offsetXRatio: 0.5,
    offsetYRatio: -0.4,
  } as const;
  await startBuilder(page);
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  // Apart, A, C, A1 and C1 on the plane are each shown on both parts, under the same name; assembled, once.
  const apart = await expectLabelsOnVertices(page, shape);
  expect(apart.filter((label) => label.name === 'A').map((label) => label.parts)).toEqual([['part-1'], ['part-2']]);
  await (await shown(page, page.getByLabel('Розсунути частини'))).uncheck();
  const together = await expectLabelsOnVertices(page, shape);
  expect(together.map((label) => label.name)).toEqual(['A', 'B', 'C', 'D', 'A₁', 'B₁', 'C₁', 'D₁']);
  expect(together.find((label) => label.name === 'A')?.parts).toEqual(['part-1', 'part-2']);
  await (await shown(page, page.getByLabel('Розсунути частини'))).check();
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  const three = await expectLabelsOnVertices(page, shape);
  expect(new Set(three.flatMap((label) => label.parts))).toEqual(new Set(['part-1', 'middle', 'part-2']));
  await orbit(page, '-60deg 40deg auto');
  await expectLabelsOnVertices(page, shape);
  await (await entry(page, 'Висота')).fill('1,6');
  await expectLabelsOnVertices(page, { ...shape, heightRatio: 1.6 });
  expect(errors).toEqual([]);
});

/** Each part's extent along a direction, in millimetres, as model-viewer's scene shows its surface now. */
async function partSpans(page: Page, direction: readonly [number, number, number]) {
  return page.evaluate((along) => {
    type Node = {
      name: string;
      isMesh?: boolean;
      matrixWorld: { elements: number[] };
      geometry?: {
        attributes: { position: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } };
      };
      traverse(visit: (node: Node) => void): void;
    };
    const viewer = document.querySelector('model-viewer') as unknown as Record<symbol, unknown>;
    const symbol = Object.getOwnPropertySymbols(viewer).find((candidate) => candidate.description === 'scene') as symbol;
    const scene = viewer[symbol] as { target: Node; updateMatrixWorld(force: boolean): void };
    scene.updateMatrixWorld(true);
    const spans: Record<string, { min: number; max: number }> = {};
    scene.target.traverse((node) => {
      if (!/-(part-1|part-2|lower-part|middle-part|upper-part)$/.test(node.name)) return;
      let [min, max] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      node.traverse((child) => {
        const position = child.isMesh === true ? child.geometry?.attributes.position : undefined;
        if (position === undefined) return;
        const m = child.matrixWorld.elements;
        for (let index = 0; index < position.count; index += 1) {
          const [x, y, z] = [position.getX(index), position.getY(index), position.getZ(index)];
          const value = [0, 1, 2].reduce(
            (sum, row) =>
              sum + (along[row] ?? 0) * ((m[row] ?? 0) * x + (m[4 + row] ?? 0) * y + (m[8 + row] ?? 0) * z + (m[12 + row] ?? 0)),
            0,
          );
          min = Math.min(min, value * 1000);
          max = Math.max(max, value * 1000);
        }
      });
      spans[node.name.replace(/^.*?-(part-1|part-2|lower-part|middle-part|upper-part)$/, '$1')] = { min, max };
    });
    return spans;
  }, direction);
}

test('three parts of a cube-shaped rectangular parallelepiped by two diagonal planes through BD, the labels go with their parts', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await selectSolid(page, 'Куб');
  await openAllSections(page);
  await startBuilder(page);
  await builderCondition(page, 's:B-D', 'Містить відрізок');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await expect(await entry(page, 'Положення')).toHaveValue('50');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  // The planes x + y = const, the settled normal (1, 1, 0)/√2 in glTF axes (x, z, −y); the gap is 15 % of 80 mm.
  const normal = [Math.SQRT1_2, 0, -Math.SQRT1_2] as const;
  for (const second of ['70', '30']) {
    await (await entry(page, 'Другий переріз: положення')).fill(second);
    await expectLabelsOnVertices(page, { kind: 'cuboid', widthRatio: 1, heightRatio: 1 });
    const spans = await partSpans(page, normal);
    const [first, middle, last] = [spans['part-1'], spans['middle-part'], spans['part-2']] as { min: number; max: number }[];
    expect((middle?.min ?? 0) - (first?.max ?? 0)).toBeCloseTo(12, 2);
    expect((last?.min ?? 0) - (middle?.max ?? 0)).toBeCloseTo(12, 2);
  }
  // Assembled again: the parts meet at both planes.
  await (await shown(page, page.getByLabel('Розсунути частини'))).uncheck();
  await expectLabelsOnVertices(page, { kind: 'cuboid', widthRatio: 1, heightRatio: 1 });
  const together = await partSpans(page, normal);
  expect((together['middle-part']?.min ?? 0) - (together['part-1']?.max ?? 0)).toBeCloseTo(0, 2);
  expect((together['part-2']?.min ?? 0) - (together['middle-part']?.max ?? 0)).toBeCloseTo(0, 2);
  expect(errors).toEqual([]);
});

test('the real cube’s builder: three parts by two planes along BD, the labels go with their parts', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await openAllSections(page);
  await startBuilder(page);
  // Containing BD and parallel to AA₁: the diagonal section BB₁D₁D, a second plane at 70 %, then 30 %.
  await builderCondition(page, 's:B-D', 'Містить відрізок');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  // The planes x + y = const, the settled normal (1, 1, 0)/√2 in glTF axes (x, z, −y); the gap is 15 % of 80 mm.
  const normal = [Math.SQRT1_2, 0, -Math.SQRT1_2] as const;
  for (const second of ['70', '30']) {
    await (await entry(page, 'Другий переріз: положення')).fill(second);
    await expectLabelsOnVertices(page, { kind: 'cube' });
    const spans = await partSpans(page, normal);
    const [first, middle, last] = [spans['part-1'], spans['middle-part'], spans['part-2']] as { min: number; max: number }[];
    expect((middle?.min ?? 0) - (first?.max ?? 0)).toBeCloseTo(12, 2);
    expect((last?.min ?? 0) - (middle?.max ?? 0)).toBeCloseTo(12, 2);
  }
  await (await shown(page, page.getByLabel('Розсунути частини'))).uncheck();
  await expectLabelsOnVertices(page, { kind: 'cube' });
  const together = await partSpans(page, normal);
  expect((together['middle-part']?.min ?? 0) - (together['part-1']?.max ?? 0)).toBeCloseTo(0, 2);
  expect(errors).toEqual([]);
});

/**
 * Records every frame until `stop`: for each frame model-viewer drew, each label's distance from the nearest vertex of the
 * mesh drawn in that frame, and from its anchor's projection; and whether any label element was replaced since the start.
 */
async function recordFrames(page: Page) {
  await page.evaluate(() => {
    type Node = {
      isMesh?: boolean;
      matrixWorld: { elements: number[] };
      geometry?: {
        attributes: { position: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } };
      };
      traverse(visit: (node: Node) => void): void;
    };
    const viewer = document.querySelector('model-viewer') as unknown as Record<symbol, unknown> & HTMLElement;
    const symbol = Object.getOwnPropertySymbols(viewer).find((candidate) => candidate.description === 'scene') as symbol;
    const record = {
      frames: [] as { meshMm: number; pixels: number; labels: number }[],
      elements: new Set<Element>(),
      replaced: 0,
      stop: false,
    };
    (window as unknown as { frameRecord: typeof record }).frameRecord = record;
    for (const label of document.querySelectorAll('model-viewer .point-label')) record.elements.add(label);
    const apply = (m: readonly number[], [x = 0, y = 0, z = 0]: readonly number[]) =>
      [0, 1, 2].map((row) => (m[row] ?? 0) * x + (m[4 + row] ?? 0) * y + (m[8 + row] ?? 0) * z + (m[12 + row] ?? 0));
    const sample = () => {
      if (record.stop) return;
      const scene = viewer[symbol] as {
        target: Node & {
          position: { clone(): { set(x: number, y: number, z: number): { project(camera: unknown): { x: number; y: number } } } };
        };
        renderCount: number;
        _models: unknown[];
        getCamera(): unknown;
        updateMatrixWorld(force: boolean): void;
      };
      const labels = [...document.querySelectorAll<HTMLElement>('model-viewer .point-label')];
      for (const label of labels) if (!record.elements.has(label)) record.replaced += 1;
      if (scene._models.length > 0 && scene.renderCount > 0) {
        scene.updateMatrixWorld(true);
        const points: number[][] = [];
        scene.target.traverse((node) => {
          const position = node.isMesh === true ? node.geometry?.attributes.position : undefined;
          if (position === undefined) return;
          for (let index = 0; index < position.count; index += 1) {
            points.push(apply(node.matrixWorld.elements, [position.getX(index), position.getY(index), position.getZ(index)]));
          }
        });
        const box = viewer.getBoundingClientRect();
        let [meshMm, pixels] = [0, 0];
        for (const label of labels) {
          const local = (label.dataset.position ?? '').split(' ').map((value) => Number.parseFloat(value));
          const world = apply(scene.target.matrixWorld.elements, local);
          let nearest = Number.POSITIVE_INFINITY;
          for (const point of points) {
            nearest = Math.min(
              nearest,
              Math.hypot((point[0] ?? 0) - (world[0] ?? 0), (point[1] ?? 0) - (world[1] ?? 0), (point[2] ?? 0) - (world[2] ?? 0)),
            );
          }
          const projected = scene.target.position
            .clone()
            .set(world[0] ?? 0, world[1] ?? 0, world[2] ?? 0)
            .project(scene.getCamera());
          const rect = label.getBoundingClientRect();
          const drawn = [rect.left + rect.width / 2, rect.top + rect.height / 2];
          const expected = [box.left + ((projected.x + 1) / 2) * box.width, box.top + ((1 - projected.y) / 2) * box.height];
          meshMm = Math.max(meshMm, nearest * 1000);
          pixels = Math.max(pixels, Math.hypot((drawn[0] ?? 0) - (expected[0] ?? 0), (drawn[1] ?? 0) - (expected[1] ?? 0)));
        }
        record.frames.push({ meshMm, pixels, labels: labels.length });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return async () =>
    page.evaluate(() => {
      const record = (
        window as unknown as {
          frameRecord: { frames: { meshMm: number; pixels: number; labels: number }[]; replaced: number; stop: boolean };
        }
      ).frameRecord;
      record.stop = true;
      return { frames: record.frames, replaced: record.replaced };
    });
}

async function drag(page: Page, slider: string, from: number, to: number) {
  const box = await (await shown(page, page.getByRole('slider', { name: `${slider}: повзунок` }))).boundingBox();
  if (box === null) throw new Error(`No slider ${slider}`);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * from, y);
  await page.mouse.down();
  for (let step = 1; step <= 30; step += 1) {
    await page.mouse.move(box.x + box.width * (from + ((to - from) * step) / 30), y);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
}

test('vertex labels stay on the drawn vertices in every frame while sliders are dragged and values typed in quick succession', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Паралелепіпед' });
  await openAllSections(page);
  await startBuilder(page);
  // Parallel to ABCD at 30 % of the height, and a second plane: the position kept in percent as the solid changes.
  await builderCondition(page, 'f:ABCD', 'Паралельна грані');
  await (await entry(page, 'Положення')).fill('30');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  await openSection(page, 'Нахил');
  await openSection(page, 'Висота');
  for (const apart of [true, false]) {
    if (!apart) await (await shown(page, page.getByLabel('Розсунути частини'))).uncheck();
    await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
    const stop = await recordFrames(page);
    await drag(page, 'Зміщення X', 0.5, 0.75);
    // Leaning, the height is no longer the edge AA₁: «Висота».
    await drag(page, 'Висота', 0.3, 0.45);
    // Typed in quick succession: only the last one is the model in the end.
    for (const height of ['1,2', '1,3', '1,4', '1,5']) await (await shown(page, prismHeight(page))).fill(height);
    await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
    await page.waitForTimeout(300);
    const { frames, replaced } = await stop();
    expect(frames.length).toBeGreaterThan(20);
    // No plane passes through a vertex here: the same eight labels throughout, none replaced, each on a vertex drawn with it.
    expect(new Set(frames.map((frame) => frame.labels))).toEqual(new Set([8]));
    expect(replaced).toBe(0);
    expect(Math.max(...frames.map((frame) => frame.meshMm))).toBeLessThan(1e-3);
    expect(Math.max(...frames.map((frame) => frame.pixels))).toBeLessThan(PIXEL_TOLERANCE);
    const offset = Number.parseFloat((await (await entry(page, 'Зміщення X')).inputValue()).replace(',', '.'));
    await expectLabelsOnVertices(page, {
      kind: 'parallelepiped',
      baseSideRatio: 1,
      heightRatio: 1.5,
      baseAngleDeg: 60,
      offsetXRatio: offset,
      offsetYRatio: 0,
    });
    await expect(await shown(page, prismHeight(page))).toHaveValue('1,5');
  }
  expect(errors).toEqual([]);
});

test('a triangular prism: through a median and a midline of its base, then through AB and the midpoint of CC₁', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  const shape = { kind: 'prism', baseType: 'regular', baseSides: 3, heightRatio: 2, offsetXRatio: 0, offsetYRatio: 0 } as const;
  await startBuilder(page);
  // Every face, both bases among them; the lateral faces, no two of which are parallel.
  expect(await page.locator('#prism-builder-element-list optgroup[label="Грані"] option').allTextContents()).toEqual([
    'Грань ABC',
    'Грань A₁B₁C₁',
    'Грань ABB₁A₁',
    'Грань BCC₁B₁',
    'Грань CAA₁C₁',
  ]);
  // An equilateral base: the median from C is also its altitude and bisector, said; along the lateral edges.
  await builderHelper(page, 'Медіана', 'ABC', 'C');
  await expect(page.locator('[data-helper]')).toContainText('тут збігається з висотою і бісектрисою');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  const median = await builderExport(page);
  expect(median.fileName).toBe('prism-3-sided-inclined-section.3mf');
  const { v } = median;
  expectOnPlane(median.plane, { C: v.C as Point, 'midpoint of AB': midpoint(v.A as Point, v.B as Point), C1: v.C1 as Point });
  await expectLabelsOnVertices(page, shape);
  // The midline parallel to AB, along the lateral edges.
  await clearBuilderConditions(page);
  await builderHelper(page, 'Середня лінія', 'ABC', 'A-B');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  const midline = await builderExport(page);
  expectOnPlane(midline.plane, {
    'midpoint of CA': midpoint(v.C as Point, v.A as Point),
    'midpoint of CB': midpoint(v.C as Point, v.B as Point),
  });
  // The edges and the lateral faces' diagonals: no base or body diagonals.
  const segments = (
    await page
      .locator('#prism-builder-element-list option')
      .evaluateAll((all) => all.map((option) => (option as HTMLOptionElement).value))
  ).filter((value) => value.startsWith('s:'));
  expect(segments).toHaveLength(9 + 6);
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-B', 'Містить відрізок');
  await builderEdgePoint(page, 'C-C1', 'C');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  const edge = await builderExport(page);
  expectOnPlane(edge.plane, { A: v.A as Point, B: v.B as Point, 'midpoint of CC₁': midpoint(v.C as Point, v.C1 as Point) });
  await expectLabelsOnVertices(page, shape);
  expect(errors).toEqual([]);
});

test('a hexagonal prism: its shorter and longer base diagonals, each a section through two lateral edges', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  await (await entry(page, 'Багатокутник')).selectOption({ label: 'Правильний шестикутник' });
  await startBuilder(page);
  // All eight faces, each its own; the nine diagonals of each base.
  expect(await page.locator('#prism-builder-element-list optgroup[label="Грані"] option').count()).toBe(8);
  expect(await page.locator('#prism-builder-element-list optgroup[label="Діагоналі основ"] option').count()).toBe(18);
  await builderCondition(page, 's:A-D', 'Містить відрізок');
  await builderCondition(page, 's:A-A1', 'Паралельна до нього');
  const long = await partVolumes(page);
  expect(long.volumes[0] as number).toBeCloseTo(long.volumes[1] as number, 0);
  // Through AC itself, not moved to the centre: a sixth of the prism on one side, five sixths on the other.
  await page.getByRole('button', { name: 'Видалити умову «Містить діагональ основи AD»' }).click();
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  const short = await partVolumes(page);
  const [small, large] = [...short.volumes].sort((a, b) => a - b) as [number, number];
  expect(small / (small + large)).toBeCloseTo(1 / 6, 3);
  const position = Number.parseFloat((await (await entry(page, 'Положення')).inputValue()).replace(',', '.'));
  expect(Math.min(position, 100 - position)).toBeCloseTo(25, 6);
  expect(errors).toEqual([]);
});

test('an oblique pentagonal prism cut perpendicular to its lateral edges, then into three parts with magnets', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  await (await entry(page, 'Багатокутник')).selectOption({ label: 'Правильний п’ятикутник' });
  await (await entry(page, 'Зміщення X')).fill('0,4');
  const shape = { kind: 'prism', baseType: 'regular', baseSides: 5, heightRatio: 2, offsetXRatio: 0.4, offsetYRatio: 0 } as const;
  await startBuilder(page);
  // The lateral edges are segments like any other: perpendicular to AA₁.
  await builderCondition(page, 's:A-A1', 'Перпендикулярна до нього');
  await (await entry(page, 'Положення')).fill('50');
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  const single = await builderExport(page);
  const lateral = [0, 1, 2].map((i) => ((single.v.A1 as Point)[i] as number) - ((single.v.A as Point)[i] as number));
  expect(Math.abs(dotOf(single.plane.normal, lateral as unknown as Point)) / Math.hypot(...lateral)).toBeCloseTo(1, 9);
  await expectLabelsOnVertices(page, shape);
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  const three = await builderExport(page);
  expect(three.names.slice(0, 3)).toEqual(['prism-5-sided-part-1', 'prism-5-sided-middle-part', 'prism-5-sided-part-2']);
  await expectLabelsOnVertices(page, shape);
  expect(errors).toEqual([]);
});

/** The parts' volumes in the downloaded print file, and the section it records. */
async function partVolumes(page: Page) {
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), partsButton(page).click()]);
  const bytes = new Uint8Array(await readFile(await file.path()));
  return {
    volumes: readThreeMf(bytes)
      .model.objects.filter((object) => !object.name.includes('dowel'))
      .map((object) => measureMesh(object.mesh).volume),
    section: JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string).sourceModel.section,
    connector: JSON.parse(readThreeMfPart(bytes, '3D/Other/model-settings.json') as string).sourceModel.connector,
  };
}

const cameraOrbit = (page: Page) =>
  page.evaluate(() =>
    (document.querySelector('model-viewer') as unknown as { getCameraOrbit(): { theta: number; phi: number } }).getCameraOrbit(),
  );

test('a plane perpendicular to the lateral edges stays so as the prism leans, and keeps its place when the condition goes', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  await (await entry(page, 'Зміщення X')).fill('0,4');
  await startBuilder(page);
  await (await entry(page, 'Кут до площини основи')).fill('30');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  // Leaving for the connector ended the picking; the section's screen again, without it.
  await openSectionScreen(page);
  await orbit(page, '70deg 75deg auto');
  for (const lean of ['0,6', '0,2']) {
    await builderCondition(page, 's:A-A1', 'Перпендикулярна до нього');
    await expect(await entry(page, 'Кут до площини основи')).toBeDisabled();
    // The solid leans another way meanwhile: the plane stays perpendicular to its lateral edges.
    await (await entry(page, 'Зміщення X')).fill(lean);
    const perpendicular = await partVolumes(page);
    expect(perpendicular.volumes).toHaveLength(3);
    const file = await builderExport(page);
    const lateral = [0, 1, 2].map((i) => ((file.v.A1 as Point)[i] as number) - ((file.v.A as Point)[i] as number));
    expect(Math.abs(dotOf(file.plane.normal, lateral as unknown as Point)) / Math.hypot(...lateral)).toBeCloseTo(1, 9);
    const camera = await cameraOrbit(page);
    // The condition removed: the plane stays where it is, its angles the user's again.
    await clearBuilderConditions(page);
    await expect(await entry(page, 'Кут до площини основи')).toBeEnabled();
    const angles = await partVolumes(page);
    expect(angles.connector).toMatchObject({ settings: { type: 'magnet' } });
    expect(angles.section.secondPositionPercent).toBeDefined();
    // The same three parts: the planes did not move.
    angles.volumes.forEach((volume, index) => {
      expect(Math.abs(volume / (perpendicular.volumes[index] as number) - 1)).toBeLessThan(1e-6);
    });
    expect(await cameraOrbit(page)).toEqual(camera);
    await expect(await shown(page, page.getByLabel('Розсунути частини'))).toBeChecked();
    await expectLabelsOnVertices(page, {
      kind: 'prism',
      baseType: 'regular',
      baseSides: 3,
      heightRatio: 2,
      offsetXRatio: Number.parseFloat(lean.replace(',', '.')),
      offsetYRatio: 0,
    });
    await (await entry(page, 'Кут до площини основи')).fill('25');
    expect((await partVolumes(page)).section.inclinationDeg).toBeCloseTo(25, 9);
  }
  expect(errors).toEqual([]);
});

test('a tetrahedron through its apex, through a base edge and a lateral edge’s midpoint, and parallel to opposite edges', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Правильний тетраедр' });
  await openAllSections(page);
  await startBuilder(page);
  // Through S and the median from C of the base: helpers come from the builder's own catalog, no section type chosen.
  await builderHelper(page, 'Медіана', 'ABC', 'C');
  await page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();
  await builderCondition(page, 'v:S', 'Площина проходить через точку');
  const median = await download(page);
  expect(median.fileName).toBe('tetrahedron-inclined-section.3mf');
  const v = tetrahedronVertices();
  expectOnBoxPlane(v, median.section, { S: v.S, C: v.C, 'midpoint of AB': midpoint(v.A, v.B) });
  // S and C lie on the plane: each is shown on both parts apart, once the picking is done and the parts are set apart.
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  const labels = await expectLabelsOnVertices(page, { kind: 'tetrahedron' });
  expect(labels.filter((label) => label.name === 'S')).toHaveLength(2);

  // Through the lateral edge SC and the midpoint of AB: the same plane, by other elements.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:C-S', 'Містить відрізок');
  await builderEdgePoint(page, 'A-B', 'A');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  expectOnBoxPlane(v, (await download(page)).section, { S: v.S, C: v.C, 'midpoint of AB': midpoint(v.A, v.B) });

  // Through the base edge AB and the midpoint of CS.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:A-B', 'Містить відрізок');
  await builderEdgePoint(page, 'S-C', 'C');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  expectOnBoxPlane(v, (await download(page)).section, { A: v.A, B: v.B, 'midpoint of CS': midpoint(v.C, v.S) });
  await expectLabelsOnVertices(page, { kind: 'tetrahedron' });

  // Parallel to the opposite edges SC and AB, through the foot H of the height: n ⟂ SC, n ⟂ AB, H on the plane.
  await clearBuilderConditions(page);
  await builderCondition(page, 's:C-S', 'Паралельна до нього');
  await builderCondition(page, 's:A-B', 'Паралельна до нього');
  await (await shown(page, page.getByRole('button', { name: 'Висота піраміди', exact: true }))).click();
  await builderCondition(page, { label: 'Точка H (основа висоти піраміди)' }, 'Площина проходить через точку');
  const pair = await partVolumes(page);
  const plane = boxPlane(v as never, pair.section as never);
  expect(dotOf(plane.normal, minusOf(v.C, v.S))).toBeCloseTo(0, 9);
  expect(dotOf(plane.normal, minusOf(v.B, v.A))).toBeCloseTo(0, 9);
  expectOnBoxPlane(v, pair.section, { H: [v.S[0], v.S[1], 0] });
  // The conditions removed, the plane stays where they put it: the same parts, now free to turn.
  await clearBuilderConditions(page);
  const free = await partVolumes(page);
  free.volumes.forEach((volume, index) => {
    expect(Math.abs(volume / (pair.volumes[index] as number) - 1)).toBeLessThan(1e-6);
  });
  expect(errors).toEqual([]);
});

type Point = readonly [number, number, number];
const minusOf = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dotOf = (a: readonly number[], b: Point) => (a[0] as number) * b[0] + (a[1] as number) * b[1] + (a[2] as number) * b[2];
const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const along = (a: Point, b: Point, t: number): Point => [
  a[0] + t * (b[0] - a[0]),
  a[1] + t * (b[1] - a[1]),
  a[2] + t * (b[2] - a[2]),
];
const tetrahedronVertices = () =>
  boxVertices({ kind: 'tetrahedron' }, { longestDimensionMm: 80 }) as unknown as Record<'A' | 'B' | 'C' | 'S', Point>;

/** Each point within 1e-6 mm of the engine's plane of the exported section on the solid. */
function expectOnBoxPlane(v: Record<string, Point>, section: unknown, points: Record<string, Point>): void {
  const plane = boxPlane(v as never, section as never);
  for (const [name, point] of Object.entries(points)) {
    expect.soft(Math.abs(dotOf(plane.normal, point) - plane.offset), `${name} on the plane`).toBeLessThan(1e-6);
  }
}

test('an oblique square pyramid at half its height, and through its apex and a diagonal of its base', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Піраміда' });
  await openAllSections(page);
  await openSection(page, 'Вершина');
  await (await entry(page, 'Зміщення X')).fill('0,3');
  const shape = { kind: 'pyramid', baseType: 'regular', baseSides: 4, heightRatio: 1, apexXRatio: 0.3, apexYRatio: 0 } as const;
  await startBuilder(page);
  // Five faces, each its own orientation, in the builder's list.
  expect(await page.locator('#pyramid-builder-element-list optgroup[label="Грані"] option').allTextContents()).toEqual([
    'Грань ABCD',
    'Грань SAB',
    'Грань SBC',
    'Грань SCD',
    'Грань SDA',
  ]);
  await builderCondition(page, 'f:ABCD', 'Паралельна грані');
  await (await entry(page, 'Положення')).fill('50');
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  const half = await partVolumes(page);
  // The apex's part at half height is an eighth of the pyramid.
  const [lower, upper] = [...half.volumes].sort((a, b) => b - a) as [number, number];
  expect(upper / (lower + upper)).toBeCloseTo(1 / 8, 5);
  await expectLabelsOnVertices(page, shape);
  await clearBuilderConditions(page);
  await builderCondition(page, 'v:S', 'Площина проходить через точку');
  await builderCondition(page, 's:A-C', 'Містить відрізок');
  const diagonal = await builderExport(page);
  expectOnPlane(diagonal.plane, { S: diagonal.v.S as Point, A: diagonal.v.A as Point, C: diagonal.v.C as Point });
  await expectLabelsOnVertices(page, shape);
  expect(errors).toEqual([]);
});
