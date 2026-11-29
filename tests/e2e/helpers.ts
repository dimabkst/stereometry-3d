import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { boxPlane, boxVertices } from '../../packages/engine/src/connectors/box.ts';
import { EDGE_LIFT_RELATIVE } from '../../packages/engine/src/export/glb.ts';
import { MODEL_SETTINGS_PATH } from '../../packages/engine/src/export/model-settings.ts';
import { readThreeMf, readThreeMfPart } from '../../packages/engine/src/export/three-mf.test-helper.ts';
import { findMeshDefects, type MeshMeasurements, measureMesh, type TriangleMesh } from '../../packages/engine/src/mesh.ts';

export type ModelViewerElement = {
  loaded: boolean;
  getCameraOrbit(): { theta: number; phi: number; radius: number };
  getDimensions(): { x: number; y: number; z: number };
};

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

export const shapeSelect = (page: Page) => page.getByLabel('Геометричне тіло', { exact: true });
export const previewViewport = (page: Page) => page.locator('[data-preview-status]');
export const downloadButton = (page: Page) => page.getByRole('button', { name: 'Завантажити 3MF' });
export const modelViewer = (page: Page) => page.locator('model-viewer');

/** The exported size, or that of the assembled model when it is cut into parts. */
export const dimensionsLine = (page: Page) => page.getByText(/^Габарити( в зборі)?: /);

/**
 * Waits until the model described by `summary`, the selected shape and its exported size (e.g. "Куб · 80 × 80 × 80 мм"),
 * is generated and shown in the viewer.
 */
export async function expectPreviewOf(page: Page, summary: string): Promise<void> {
  const [shape, size] = summary.split(' · ');
  await expect(shapeSelect(page).locator('option:checked')).toHaveText(shape as string);
  await expect(dimensionsLine(page)).toHaveText(`Габарити: ${size}`, { timeout: 30_000 });
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  await expect(downloadButton(page)).toBeEnabled();
}

/** A collapsible group of the sidebar, such as "Основа" or "Нахил", by its title; "Переріз" is the section's own screen. */
export const parameterSection = (page: Page, title: string) =>
  title === 'Переріз'
    ? page.locator('[data-screen="section"]')
    : page
        .getByRole('complementary', { name: 'Налаштування моделі' })
        .locator('details')
        .filter({
          has: page.locator('summary').filter({ hasText: new RegExp(`^${title}`) }),
        });

/** The section's title and state as shown: its entry among the figure's groups, or its own screen's header. */
export const sectionStatus = (page: Page) => page.locator('[data-section-status]').filter({ visible: true });

/** The problems beside the preview: an item by its title, the field's label, and the way to that field. */
export const problemAction = (page: Page, title: string) =>
  page
    .getByRole('status', { name: 'Проблеми моделі' })
    .getByRole('listitem')
    .filter({ hasText: title })
    .getByRole('button', { name: 'Показати поле' });

/** The section's bar, at the top of the section's own screen while it is shown. */
export const sectionBar = (page: Page) => page.getByRole('group', { name: 'Переріз', exact: true });

/** The section's screen, from its entry among the figure's groups, unless it is shown already; a section must exist. */
export async function openSectionScreen(page: Page): Promise<void> {
  if (await sectionBar(page).isVisible()) return;
  await page
    .getByRole('complementary', { name: 'Налаштування моделі' })
    .getByRole('button', { name: /^Переріз/ })
    .click();
  await expect(sectionBar(page)).toBeVisible();
}

/** The figure's parameters' screen, from the section's by «← Параметри фігури», unless it is shown already. */
export async function openFigureScreen(page: Page): Promise<void> {
  const back = sectionBar(page).getByRole('button', { name: 'Параметри фігури' });
  if (await back.isVisible()) await back.click();
  await expect(page.getByRole('heading', { name: 'Параметри фігури' })).toBeVisible();
}

/**
 * Opens the group, such as "Нахил", unless it is open already; every group starts collapsed. "Переріз" is a screen of its own,
 * and a figure's group is on the figure's screen.
 */
export async function openSection(page: Page, title: string): Promise<void> {
  if (title === 'Переріз') {
    if (await sectionBar(page).isVisible()) return;
    const add = page.getByRole('button', { name: 'Додати переріз', exact: true });
    if (await add.isVisible()) return;
    await openSectionScreen(page);
    return;
  }
  const section = parameterSection(page, title);
  if (!(await section.isVisible())) await openFigureScreen(page);
  if ((await section.getAttribute('open')) === null) await section.locator('summary').click();
  await expect(section).toHaveAttribute('open', '');
}

/**
 * Opens every group of the sidebar shown now. All start collapsed, also when a figure is chosen again; a group that appears
 * later, such as "Кріплення" with a section, starts collapsed too. The page goes back to where it was, as clicking a summary
 * in one column scrolls it, and model-viewer loads a model only while it is on screen.
 */
export async function openAllSections(page: Page): Promise<void> {
  const scrollY = await page.evaluate(() => window.scrollY);
  const closed = page
    .getByRole('complementary', { name: 'Налаштування моделі' })
    .locator('details:not([open]) > summary')
    .filter({ visible: true });
  for (let count = await closed.count(); count > 0; count = await closed.count()) await closed.first().click();
  await page.evaluate((y) => window.scrollTo(0, y), scrollY);
}

/**
 * A box solid chosen in the header. The cube's section is the builder (cube-builder.spec.ts); the section modes these tests drive
 * stay with the parallelepipeds, so "Куб" here is the rectangular parallelepiped with every ratio 1: the cube's very geometry.
 */
export async function selectSolid(page: Page, label: string): Promise<void> {
  await shapeSelect(page).selectOption({ label: label === 'Куб' ? 'Прямокутний паралелепіпед' : label });
  if (label !== 'Куб') return;
  await openSection(page, 'Розміри');
  await page.getByLabel('Ширина AD', { exact: true }).fill('1');
  await page.getByLabel('Висота AA₁', { exact: true }).fill('1');
}

/** A prism's or parallelepiped's height field: "Висота AA₁" while the solid is right, "Висота" while it leans. */
export const prismHeight = (page: Page) => page.getByLabel(/^\s*Висота( AA₁)?\s*$/);

/** Bounding box of the model shown by model-viewer, in its Y-up frame and in millimetres. */
async function viewerDimensionsMm(page: Page): Promise<[number, number, number]> {
  const { x, y, z } = await modelViewer(page).evaluate((element) => (element as unknown as ModelViewerElement).getDimensions());
  return [x * 1000, y * 1000, z * 1000];
}

/**
 * Expects the viewer to show an axis-aligned box of Z-up size [x, y, z] mm as glTF [x, z, y]. The preview's edge lines
 * run a lift of EDGE_LIFT_RELATIVE × diagonal outside every face, which widens the shown box by two lifts per axis.
 */
export async function expectViewerBox(page: Page, [x, y, z]: readonly [number, number, number]): Promise<void> {
  const lift = EDGE_LIFT_RELATIVE * Math.hypot(x, y, z);
  expectSizesClose(await viewerDimensionsMm(page), [x + 2 * lift, z + 2 * lift, y + 2 * lift], 0.01);
}

/** Downloads the print file and returns its name with its only, verified closed object and that object's measurements. */
export async function downloadThreeMf(
  page: Page,
): Promise<{ fileName: string; mesh: TriangleMesh; measurements: MeshMeasurements }> {
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton(page).click()]);
  const { model } = readThreeMf(new Uint8Array(await readFile(await download.path())));
  expect(model.unit).toBe('millimeter');
  expect(model.objects).toHaveLength(1);
  expect(model.buildItems).toEqual([{ objectId: model.objects[0]?.id }]);
  const mesh = model.objects[0]?.mesh;
  if (mesh === undefined) throw new Error('The 3MF file contains no mesh.');
  expect(findMeshDefects(mesh)).toEqual([]);
  return { fileName: download.suggestedFilename(), mesh, measurements: measureMesh(mesh) };
}

export function expectSizesClose(actual: readonly number[], expected: readonly number[], toleranceMm: number): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, index) => {
    expect(Math.abs(value - (expected[index] as number))).toBeLessThan(toleranceMm);
  });
}

export type Box = { x: number; y: number; width: number; height: number };

/** The element's box relative to the document, so that scrolling the page, e.g. to a field on a phone, does not move it. */
export const documentBox = (locator: Locator): Promise<Box> =>
  locator.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + window.scrollX, y: y + window.scrollY, width, height };
  });

/**
 * Where the preview and its dimensions line are. The dimensions' width follows their text, so only their position is
 * compared.
 */
export const previewPlace = async (page: Page): Promise<{ preview: Box; dimensions: Box }> => ({
  preview: await documentBox(previewViewport(page)),
  dimensions: { ...(await documentBox(dimensionsLine(page))), width: 0 },
});

export const hasNoHorizontalOverflow = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/**
 * The section builder shown (the cube's, a triangular pyramid's or the tetrahedron's), by the prefix of its elements' ids; its
 * steps below are the panel's ordinary controls, so that the cases reach every construction the way a user does.
 */
export async function builderId(page: Page): Promise<string> {
  await openSectionScreen(page);
  return ((await page.locator('[id$="-builder-status"]').first().getAttribute('id')) as string).replace(/-status$/, '');
}

/**
 * A control on the sidebar's screen that has it: shown already, or found on the figure's screen, its collapsed groups opened, or
 * else on the section's screen while a section exists. Leaving the section's screen ends its picking, as the page does.
 */
export async function shown(page: Page, target: Locator): Promise<Locator> {
  // A control about to appear on the screen shown, such as «Готово» just after «Обирати на моделі», is waited for there first.
  await target
    .first()
    .waitFor({ state: 'visible', timeout: 1500 })
    .catch(() => undefined);
  if (await target.first().isVisible()) return target;
  const entry = page.getByRole('complementary', { name: 'Налаштування моделі' }).getByRole('button', { name: /^Переріз/ });
  const onSection = await sectionBar(page).isVisible();
  if (onSection) await openFigureScreen(page);
  if (!(await target.first().isVisible())) await openAllSections(page);
  if (await target.first().isVisible()) return target;
  if (await entry.isVisible()) await openSectionScreen(page);
  return target;
}

/** A field of the figure's parameters, connectors among them, on its screen, which is shown first. */
export async function figureField(page: Page, label: string): Promise<Locator> {
  await openFigureScreen(page);
  const field = page.getByLabel(label, { exact: true });
  if (!(await field.first().isVisible())) await openAllSections(page);
  return field;
}

/** A field of the section, on its own screen, which is shown first. */
export async function sectionField(page: Page, label: string): Promise<Locator> {
  await openSectionScreen(page);
  return page.getByLabel(label, { exact: true });
}

/** «Скинути параметри фігури», on the figure's screen, which is shown first. */
export async function resetButton(page: Page): Promise<Locator> {
  await openFigureScreen(page);
  return page.getByRole('button', { name: 'Скинути параметри фігури' });
}

/** "Додати переріз", which opens the section's screen; or that screen, if a section is there already. */
export async function startBuilder(page: Page): Promise<void> {
  if (await sectionBar(page).isVisible()) return;
  const add = page.getByRole('button', { name: 'Додати переріз', exact: true });
  if (await add.isVisible()) await add.click();
  else await openSectionScreen(page);
  await expect(sectionBar(page)).toBeVisible();
}

/** An element chosen from the list, by its key (v:S, s:A-B, f:ABC, h:…) or its label, and a relation added for it. */
export async function builderCondition(page: Page, element: string | { label: string }, relation: string): Promise<void> {
  await page.locator(`#${await builderId(page)}-element-list`).selectOption(element);
  await page.getByRole('button', { name: relation, exact: true }).click();
}

/** A triangle's helper from the catalog, its face and then its vertex or, for «Середня лінія», its side as `V-W`. */
export async function builderHelper(page: Page, tool: string, face: string, end: string): Promise<void> {
  const id = await builderId(page);
  await page.getByRole('button', { name: tool, exact: true }).click();
  await page.locator(`#${id}-helper-face`).selectOption(face);
  await page.locator(`#${id}-helper-end`).selectOption(end);
  await page.getByRole('button', { name: 'Побудувати', exact: true }).click();
}

/**
 * A point of an edge by the edge's value in the list, turned to run from `from`, midway or at from-M : M-to = ratio; the point is
 * selected after, ready for «Площина проходить через точку».
 */
export async function builderEdgePoint(page: Page, edge: string, from: string, ratio?: readonly [string, string]): Promise<void> {
  const id = await builderId(page);
  await page.getByRole('button', { name: 'Точка на ребрі', exact: true }).click();
  await page.locator(`#${id}-point-edge`).selectOption(edge);
  if (!edge.startsWith(`${from}-`)) await page.getByRole('button', { name: 'Поміняти кінці' }).click();
  if (ratio === undefined) await page.getByRole('radio', { name: 'Середина' }).check();
  else {
    await page.getByRole('radio', { name: 'За відношенням' }).check();
    await page.locator(`#${id}-ratio-first`).fill(ratio[0]);
    await page.locator(`#${id}-ratio-second`).fill(ratio[1]);
  }
  await page.getByRole('button', { name: 'Додати точку' }).click();
}

/** Every condition removed, the plane left where it is; the points and helpers stay. */
export async function clearBuilderConditions(page: Page): Promise<void> {
  await openSectionScreen(page);
  const removals = page.getByRole('button', { name: /^Видалити умову/ });
  while ((await removals.count()) > 0) await removals.first().click();
}

/** A vertex's place on the page, from the construction's own drawing of an edge ending there (the overlay, while it is shown). */
export async function vertexOnScreen(page: Page, vertex: string): Promise<{ x: number; y: number }> {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const edges = page.locator('svg.overlay line[data-edge]');
  await expect(edges.first()).toBeAttached();
  const box = await modelViewer(page).boundingBox();
  for (let index = 0; index < (await edges.count()); index += 1) {
    const line = edges.nth(index);
    const [a, b] = ((await line.getAttribute('data-edge')) as string).split('-');
    if (a !== vertex && b !== vertex) continue;
    const [x, y] = a === vertex ? ['x1', 'y1'] : ['x2', 'y2'];
    return {
      x: (box?.x ?? 0) + Number(await line.getAttribute(x as string)),
      y: (box?.y ?? 0) + Number(await line.getAttribute(y as string)),
    };
  }
  throw new Error(`No edge drawn at ${vertex}`);
}

/** A point along an edge as the construction draws it, by the edge's key (A-B, A-A1, …), at t from its first end. */
export async function edgeOnScreen(page: Page, key: string, t = 0.5): Promise<{ x: number; y: number }> {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
  const line = page.locator(`svg.overlay line[data-edge="${key}"]`);
  await expect(line).toHaveCount(1);
  const box = await modelViewer(page).boundingBox();
  const [x1, y1, x2, y2] = await Promise.all(['x1', 'y1', 'x2', 'y2'].map(async (name) => Number(await line.getAttribute(name))));
  return {
    x: (box?.x ?? 0) + (x1 as number) + t * ((x2 as number) - (x1 as number)),
    y: (box?.y ?? 0) + (y1 as number) + t * ((y2 as number) - (y1 as number)),
  };
}

type Point3 = readonly [number, number, number];

/**
 * The parts' file: its objects, closed meshes, the recorded section and the plane(s) the engine makes of it on the exported solid,
 * with the parts' volumes, connectors aside.
 */
export async function builderExport(page: Page) {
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
  const v = boxVertices(shape, { longestDimensionMm: settings.longestDimensionMm }) as unknown as Record<string, Point3>;
  const plane = boxPlane(v as never, settings.section);
  const second =
    settings.section.secondPositionPercent === undefined
      ? undefined
      : {
          normal: plane.normal,
          offset: plane.extent.min + (settings.section.secondPositionPercent / 100) * (plane.extent.max - plane.extent.min),
        };
  return {
    fileName: file.suggestedFilename(),
    names: model.objects.map(({ name }) => name),
    settings,
    section: settings.section,
    shape,
    v,
    plane,
    second,
    volumes: model.objects.filter(({ name }) => !/dowel|magnet/.test(name)).map(({ mesh }) => measureMesh(mesh).volume),
  };
}

/** Each point within 1e-6 mm of the plane. */
export function expectOnPlane(plane: { normal: readonly number[]; offset: number } | undefined, points: Record<string, Point3>) {
  if (plane === undefined) throw new Error('No plane.');
  for (const [name, point] of Object.entries(points)) {
    const distance = Math.abs(
      (plane.normal[0] as number) * point[0] +
        (plane.normal[1] as number) * point[1] +
        (plane.normal[2] as number) * point[2] -
        plane.offset,
    );
    expect.soft(distance, `${name} on the plane`).toBeLessThan(1e-6);
  }
}

/** The smaller part's share of the whole, connectors aside. */
export const smallerShare = (volumes: readonly number[]) =>
  Math.min(...volumes) / volumes.reduce((sum, volume) => sum + volume, 0);

/**
 * A cylinder's former section type made by its section builder, at that type's former defaults: parallel to the bases halfway up
 * (the builder's initial pose); vertical through the axis, across Y; oblique through the axis's midpoint at 45°, rising along +X;
 * parallel to the axis, offset along +Y. The fields then keep their former labels — «Від нижньої основи», «Зміщення від осі»,
 * «Напрям зміщення», «Точка на осі від нижньої основи», «Кут до площини основи», «Напрям нахилу» — and the model's picking ends.
 */
export async function cylinderCut(
  page: Page,
  type: 'Паралельно основам' | 'Вертикальний' | 'Похилий' | 'Паралельно осі',
): Promise<void> {
  await startBuilder(page);
  await openAllSections(page);
  await clearBuilderConditions(page);
  const field = (label: string) => page.getByLabel(label, { exact: true });
  if (type === 'Паралельно основам') {
    await field('Кут до площини основи').fill('0');
    await field('Від нижньої основи').fill('50');
  } else if (type === 'Вертикальний') {
    // Across Y: rising along −Y at 90°, the plane y = 0, parallel to the axis however the cylinder leans along X.
    await field('Кут до площини основи').fill('90');
    const offsetDirection = field('Напрям зміщення');
    if (await offsetDirection.isVisible()) await offsetDirection.fill('90');
    else await field('Напрям нахилу').fill('270');
    await field('Зміщення від осі').fill('0');
  } else if (type === 'Похилий') {
    await field('Кут до площини основи').fill('0');
    await field('Від нижньої основи').fill('50');
    await field('Кут до площини основи').fill('45');
    await field('Напрям нахилу').fill('0');
  } else {
    await builderCondition(page, 'a:axis', 'Паралельна до осі');
    await field('Напрям зміщення').fill('90');
    await field('Зміщення від осі').fill('0');
  }
  const done = page.getByRole('button', { name: 'Готово', exact: true });
  if (await done.isVisible()) await done.click();
}

/**
 * A cone's former section type made by its section builder, at that type's former defaults: parallel to the base halfway up;
 * vertical across Y through O; oblique through the axis's midpoint at 45°, rising along +X; through the apex at 90°, along +X.
 * The fields keep their former labels — «Від основи», «Зміщення від осі», «Точка на осі від основи», «Кут до площини основи»,
 * «Напрям нахилу» — and the model's picking ends.
 */
export async function coneCut(
  page: Page,
  type: 'Паралельно основі' | 'Вертикальний' | 'Похилий' | 'Через вершину',
): Promise<void> {
  await startBuilder(page);
  await openAllSections(page);
  await clearBuilderConditions(page);
  const field = (label: string) => page.getByLabel(label, { exact: true });
  if (type === 'Паралельно основі') {
    await field('Кут до площини основи').fill('0');
    await field('Від основи').fill('50');
  } else if (type === 'Вертикальний') {
    await field('Кут до площини основи').fill('90');
    const offsetDirection = field('Напрям зміщення');
    if (await offsetDirection.isVisible()) await offsetDirection.fill('90');
    else await field('Напрям нахилу').fill('270');
    await field('Зміщення від осі').fill('0');
  } else if (type === 'Похилий') {
    await field('Кут до площини основи').fill('0');
    await field('Від основи').fill('50');
    await field('Кут до площини основи').fill('45');
    await field('Напрям нахилу').fill('0');
  } else {
    await builderCondition(page, 'p:apex', 'Площина проходить через точку');
    await field('Кут до площини основи').fill('90');
    const direction = field('Напрям нахилу');
    if (await direction.isVisible()) await direction.fill('0');
    else await field('Напрям зміщення').fill('180');
  }
  const done = page.getByRole('button', { name: 'Готово', exact: true });
  if (await done.isVisible()) await done.click();
}
