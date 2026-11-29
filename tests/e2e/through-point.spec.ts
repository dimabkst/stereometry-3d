/**
 * A plane through a segment and a point of an edge, on the cube and the parallelepipeds, through the section builder: «Містить
 * відрізок» for the segment and «Точка на ребрі» with «Площина проходить через точку» for M. The cases and their assertions are
 * those of the earlier through-point construction, which the builder replaced for these solids at stage 4.
 */
import { expect, type Page, test } from '@playwright/test';
import {
  builderCondition,
  builderEdgePoint,
  builderExport,
  collectErrors,
  expectOnPlane,
  figureField,
  modelViewer,
  openAllSections,
  openSection,
  previewViewport,
  selectSolid,
  shapeSelect,
  shown,
  startBuilder,
  vertexOnScreen,
} from './helpers.ts';

type Vec3 = readonly [number, number, number];
const along = (p: Vec3, q: Vec3, m: number, n: number): Vec3 =>
  [0, 1, 2].map((i) => (p[i] as number) + (m / (m + n)) * ((q[i] as number) - (p[i] as number))) as unknown as Vec3;
const partsButton = (page: Page) => page.getByRole('button', { name: 'Завантажити частини · 3MF', exact: true });
const status = (page: Page) => shown(page, page.locator('[id$="-builder-status"]').first());
const through = (page: Page) => page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
const contains = (page: Page) => page.getByRole('button', { name: 'Містить відрізок', exact: true }).click();

/** The cube, or a parallelepiped by its label (the rectangular one 1,5 × 2, the oblique one leaning), with its section added. */
async function start(page: Page, shape = 'Куб'): Promise<void> {
  await page.goto('/');
  if (shape === 'Куб') await shapeSelect(page).selectOption({ label: 'Куб' });
  else await selectSolid(page, shape);
  await openAllSections(page);
  if (shape === 'Паралелепіпед') {
    await page.getByLabel('Зміщення X', { exact: true }).fill('0,4');
    await page.getByLabel('Зміщення Y', { exact: true }).fill('0,2');
  }
  await startBuilder(page);
  await expectLoaded(page);
}

async function expectLoaded(page: Page): Promise<void> {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
}

/** How opaque the solid's own faces are drawn, and where the camera is. */
const look = (page: Page) =>
  page.evaluate(() => {
    const viewer = document.querySelector('model-viewer') as unknown as {
      model?: { materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[] } }[] };
      getCameraOrbit(): { theta: number; phi: number };
    };
    const surface = viewer.model?.materials.find(({ name }) => name === 'surface');
    const { theta, phi } = viewer.getCameraOrbit();
    return { alpha: surface?.pbrMetallicRoughness.baseColorFactor[3], theta, phi };
  });

/** What the preview shows of a section: the materials of the model on screen, and the outline drawn over it. */
const shownSection = (page: Page) =>
  page.evaluate(() => {
    const viewer = document.querySelector('model-viewer') as unknown as { model?: { materials: { name: string }[] } };
    const names = viewer.model?.materials.map(({ name }) => name) ?? [];
    return {
      cut: names.some((name) => name === 'cut' || name.startsWith('plane-')),
      outline: document.querySelectorAll('.overlay .section').length > 0,
      point: document.querySelectorAll('.overlay .builder-point').length > 0,
    };
  });

const separation = (page: Page) => shown(page, page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }));
const addSecond = (page: Page) => page.getByRole('button', { name: 'Додати паралельний переріз', exact: true });

/** A valid construction: its section on screen, outlined while the construction is open, and every action that needs it. */
async function expectSection(page: Page, open = true): Promise<void> {
  await expectLoaded(page);
  await expect(await status(page)).not.toHaveAttribute('role', 'alert');
  await expect.poll(async () => (await shownSection(page)).cut).toBe(true);
  if (open) await expect.poll(async () => (await shownSection(page)).outline).toBe(true);
  await expect(partsButton(page)).toBeEnabled();
  await expect(addSecond(page)).toBeEnabled();
  // The separation is set aside while elements are chosen on the model, offered again after «Готово».
  if (await page.getByRole('button', { name: 'Готово' }).isVisible())
    await expect(page.getByRole('checkbox', { name: 'Розсунути частини', exact: true })).toHaveCount(0);
  else await expect(await separation(page)).toBeEnabled();
}

/**
 * A construction that gives a face: said in the status and once among the problems beside the preview, which keeps the last
 * valid model on screen, as for any parameters that make none; nothing to export or to add a second plane to.
 */
async function expectFaceDraft(page: Page, face: string): Promise<void> {
  await expect(await status(page)).toContainText(`збігається з гранню ${face}`);
  const problems = page.getByRole('status', { name: 'Проблеми моделі' });
  await expect(problems).toContainText('Переріз не визначено');
  await expect(problems).toContainText(`збігається з гранню ${face}`);
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'invalid');
  await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
  await expect(addSecond(page)).toBeDisabled();
}

/** The point's ratio changed in place, its condition following it. */
async function editRatio(page: Page, first: string, second: string): Promise<void> {
  await (await shown(page, page.locator('li[data-point]'))).first().getByRole('button', { name: 'Змінити' }).click();
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  await page.locator('[id$="-builder-ratio-first"]').fill(first);
  await page.locator('[id$="-builder-ratio-second"]').fill(second);
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
}

/** The segment the plane contains replaced: its condition removed, another added. */
async function replaceSegment(page: Page, key: string): Promise<void> {
  await page.getByRole('button', { name: /^Видалити умову «Містить/ }).click();
  await builderCondition(page, key, 'Містить відрізок');
}

test('cube: AB₁ picked on the model and M on DD₁ by ratio, the same as by name, in a translucent view', async ({ page }) => {
  const errors = collectErrors(page);
  await start(page);
  // AB₁ by «Діагональ»: a short click picks A; a drag only turns the camera and picks nothing.
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'A')) as [number, number]));
  await expect(page.getByText(/перша —\s+A\./).first()).toBeVisible();
  const c = await vertexOnScreen(page, 'C');
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 60, c.y + 15, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByText(/перша —\s+A\./).first()).toBeVisible();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'B1')) as [number, number]));
  await expect(page.locator('#cube-builder-element-list')).toHaveValue('s:A-B1');
  await contains(page);
  const constructing = await look(page);
  expect(constructing.alpha).toBeLessThan(0.5);
  // M on DD₁ at DM : MD₁ = 2 : 4; the view and the camera stay.
  await builderEdgePoint(page, 'D-D1', 'D', ['2', '4']);
  await through(page);
  await expect(page.locator('[data-condition]').last()).toContainText('DM : MD₁ = 2 : 4');
  await expectLoaded(page);
  const switched = await look(page);
  expect(switched.alpha).toBe(constructing.alpha);
  expect(switched.theta).toBeCloseTo(constructing.theta, 6);
  expect(switched.phi).toBeCloseTo(constructing.phi, 6);
  // Done: the solid as usual again.
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  await expect.poll(async () => (await look(page)).alpha).toBe(1);
  const picked = await builderExport(page);
  expect(picked.names).toEqual(['cube-part-1', 'cube-part-2']);
  const { v } = picked;
  expectOnPlane(picked.plane, { A: v.A as Vec3, B1: v.B1 as Vec3, M: along(v.D as Vec3, v.D1 as Vec3, 1, 2) });
  // By name alone, the same plane.
  await page.getByRole('button', { name: /^Видалити умову «Містить/ }).click();
  await builderCondition(page, 's:A-B1', 'Містить відрізок');
  const named = await builderExport(page);
  for (const [index, value] of picked.plane.normal.entries()) {
    expect(Math.abs(value)).toBeCloseTo(Math.abs(named.plane.normal[index] as number), 9);
  }
  expect(Math.abs(named.plane.offset)).toBeCloseTo(Math.abs(picked.plane.offset), 6);
  expect(errors).toEqual([]);
});

for (const shape of ['Куб', 'Прямокутний паралелепіпед', 'Паралелепіпед']) {
  test(`${shape}: a segment that gives a face with M keeps both, says so, and either change restores a section`, async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page, shape);
    // A: AB₁ and M at the midpoint of DD₁.
    await builderCondition(page, 's:A-B1', 'Містить відрізок');
    await builderEdgePoint(page, 'D-D1', 'D');
    await through(page);
    await expectSection(page);
    const camera = await look(page);
    // B: A₁D₁ keeps M: the face ADD₁A₁, said.
    await replaceSegment(page, 's:A1-D1');
    await expect(page.locator('[data-condition]')).toHaveText([/Через точку M: середина DD₁/, /Містить ребро A₁D₁/]);
    await expectFaceDraft(page, 'DAA₁D₁');
    // C: back to AB₁, the section at once.
    await replaceSegment(page, 's:A-B1');
    await expectSection(page);
    // D: A₁D₁ again, with M at the midpoint of BB₁: a section through the interior.
    await replaceSegment(page, 's:A1-D1');
    await expectFaceDraft(page, 'DAA₁D₁');
    await (await shown(page, page.locator('li[data-point]'))).first().getByRole('button', { name: 'Змінити' }).click();
    await page.locator('[id$="-builder-point-edge"]').selectOption('B-B1');
    await page.getByRole('button', { name: 'Зберегти точку' }).click();
    await expectSection(page);
    const { v, plane } = await builderExport(page);
    expectOnPlane(plane, { A1: v.A1 as Vec3, D1: v.D1 as Vec3, 'midpoint of BB₁': along(v.B as Vec3, v.B1 as Vec3, 1, 1) });
    // Neither the camera nor the construction view moved meanwhile.
    const after = await look(page);
    expect(after.theta).toBeCloseTo(camera.theta, 6);
    expect(after.phi).toBeCloseTo(camera.phi, 6);
    expect(errors).toEqual([]);
  });
}

test('the ratio’s arrows step each part by 1, keep fractions and the field open, and stop before 0 : 0', async ({ page }) => {
  const errors = collectErrors(page);
  await start(page);
  await builderCondition(page, 's:A-B1', 'Містить відрізок');
  await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі', exact: true }))).click();
  await page.locator('#cube-builder-point-edge').selectOption('D-D1');
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  const first = page.locator('#cube-builder-ratio-first');
  const second = page.locator('#cube-builder-ratio-second');
  await first.fill('1');
  await second.fill('1');
  const arrow = (part: string, direction: 'збільшити' | 'зменшити') =>
    page.getByRole('button', { name: `${part}: ${direction} на 1`, exact: true });
  await arrow('MD₁', 'збільшити').click();
  await expect(second).toHaveValue('2');
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await through(page);
  const file = await builderExport(page);
  expectOnPlane(file.plane, { M: along(file.v.D as Vec3, file.v.D1 as Vec3, 1, 2) });
  // Changing it again: a typed fraction steps by a whole 1, as typed; down to 0 : 1 and no further.
  await (await shown(page, page.locator('li[data-point]'))).first().getByRole('button', { name: 'Змінити' }).click();
  await first.fill('1,5');
  await arrow('DM', 'збільшити').click();
  await expect(first).toHaveValue('2,5');
  await first.fill('1');
  await arrow('DM', 'зменшити').click();
  await expect(first).toHaveValue('0');
  await expect(arrow('DM', 'зменшити')).toBeDisabled();
  // The arrow keys in an entry do the same; the field stays open meanwhile, in its mode.
  await first.press('ArrowUp');
  await expect(first).toHaveValue('1');
  await expect(page.getByRole('radio', { name: 'За відношенням' })).toBeChecked();
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('[data-condition]').last()).toContainText('DM : MD₁ = 1 : 2');
  expect(errors).toEqual([]);
});

test('a ratio not valid, M on the segment’s line and a part too thin are each said at the construction, not over the model', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  await builderCondition(page, 's:A-B1', 'Містить відрізок');
  // A typed ratio that is no number: refused beside the tool, the model as it was.
  await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі', exact: true }))).click();
  await page.locator('#cube-builder-point-edge').selectOption('D-A');
  await page.getByRole('button', { name: 'Поміняти кінці' }).click();
  await page.getByRole('radio', { name: 'За відношенням' }).check();
  await page.locator('#cube-builder-ratio-first').fill('abc');
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await expect(page.getByText('Введіть обидві частини відношення числами, наприклад 1 і 2.').first()).toBeVisible();
  // Said beside the builder and among the problems, never as a message over the model.
  await expect(page.locator('.viewport-status')).toHaveCount(0);
  // 0 : 1 puts M at A, on AB₁: the plane still turns about AB₁, said, with nothing hidden chosen for it.
  await page.locator('#cube-builder-ratio-first').fill('0');
  await page.getByRole('button', { name: 'Додати точку' }).click();
  await through(page);
  await expect(await status(page)).toContainText('обертання навколо прямої');
  // 1 : 0, M at D: the plane AB₁D cuts the cube.
  await (await shown(page, page.locator('li[data-point]'))).first().getByRole('button', { name: 'Змінити' }).click();
  await page.locator('#cube-builder-ratio-first').fill('1');
  await page.locator('#cube-builder-ratio-second').fill('0');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expectSection(page);
  // B₁D₁ with M near A₁ cuts off a corner too thin to print: said beside the builder; a usable ratio restores the parts.
  await replaceSegment(page, 's:B1-D1');
  await (await shown(page, page.locator('li[data-point]'))).first().getByRole('button', { name: 'Змінити' }).click();
  await page.locator('#cube-builder-point-edge').selectOption('A-A1');
  await page.locator('#cube-builder-ratio-first').fill('99');
  await page.locator('#cube-builder-ratio-second').fill('1');
  await page.getByRole('button', { name: 'Зберегти точку' }).click();
  await expect(page.locator('#cube-builder-limit')).toContainText('Обмеження друку');
  await expect(page.getByRole('button', { name: /^Завантажити частини|^Завантажити 3MF/ })).toBeDisabled();
  await editRatio(page, '1', '1');
  await expectSection(page);
  expect(errors).toEqual([]);
});

test('a diagonal’s second vertex on an edge is refused with a reason, and the first stays', async ({ page }) => {
  const errors = collectErrors(page);
  await start(page);
  await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'A')) as [number, number]));
  await expect(page.getByText(/перша —\s+A\./).first()).toBeVisible();
  // B with A is an edge, not a diagonal.
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'B')) as [number, number]));
  await expect(page.getByText('AB — ребро куба, а не діагональ.').first()).toBeVisible();
  await expect(page.getByText(/перша —\s+A\./).first()).toBeVisible();
  await page.mouse.click(...(Object.values(await vertexOnScreen(page, 'C')) as [number, number]));
  await expect(page.locator('#cube-builder-element-list')).toHaveValue('s:A-C');
  expect(errors).toEqual([]);
});

test('a valid construction keeps its second plane, connector, separation and parts download', async ({ page }) => {
  const errors = collectErrors(page);
  await start(page, 'Прямокутний паралелепіпед');
  await builderCondition(page, 's:A-B1', 'Містить відрізок');
  await builderEdgePoint(page, 'D-D1', 'D');
  await through(page);
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  await expectSection(page, false);
  await openSection(page, 'Кріплення');
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Знімні штифти' });
  await expectSection(page, false);
  const joined = await builderExport(page);
  expect(joined.names).toEqual(['cuboid-part-1', 'cuboid-part-2', 'cuboid-dowel-1']);
  expectOnPlane(joined.plane, { A: joined.v.A as Vec3, B1: joined.v.B1 as Vec3 });
  // A face for a moment: the connector stays chosen, and comes back with the section.
  await replaceSegment(page, 's:A1-D1');
  await expectFaceDraft(page, 'DAA₁D₁');
  await replaceSegment(page, 's:A-B1');
  // Picking was ended by «Готово»: no outline over the model.
  await expectSection(page, false);
  await expect(await figureField(page, 'Тип кріплення')).toHaveValue('dowel');
  await (await shown(page, addSecond(page))).click();
  await expectLoaded(page);
  await expect(partsButton(page)).toBeEnabled({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('a new shape of the solid keeps the segment, M and its ratio, also while they give a face', async ({ page }) => {
  const errors = collectErrors(page);
  await start(page, 'Прямокутний паралелепіпед');
  await builderEdgePoint(page, 'D-D1', 'D', ['1', '2']);
  await through(page);
  await builderCondition(page, 's:A1-D1', 'Містить відрізок');
  await expectFaceDraft(page, 'DAA₁D₁');
  await openSection(page, 'Розміри');
  await page.getByLabel('Ширина AD', { exact: true }).fill('1,6');
  await expectFaceDraft(page, 'DAA₁D₁');
  await expect(page.locator('[data-condition]')).toHaveText([/DM : MD₁ = 1 : 2/, /Містить ребро A₁D₁/]);
  await replaceSegment(page, 's:A-B1');
  // The width was changed on the figure's screen, which ended the picking: no outline over the model.
  await expectSection(page, false);
  const file = await builderExport(page);
  expect(file.shape).toMatchObject({ widthRatio: 1.6 });
  expectOnPlane(file.plane, { A: file.v.A as Vec3, B1: file.v.B1 as Vec3, M: along(file.v.D as Vec3, file.v.D1 as Vec3, 1, 2) });
  expect(errors).toEqual([]);
});

test('the mouse over an element a tap would choose shows the pointer, and only there', async ({ page }) => {
  await start(page);
  const hovering = () => modelViewer(page).evaluate((viewer) => viewer.hasAttribute('data-construction-hover'));
  const a = await vertexOnScreen(page, 'A');
  await page.mouse.move(a.x, a.y);
  await expect.poll(hovering).toBe(true);
  const box = await modelViewer(page).boundingBox();
  if (box === null) throw new Error('No viewer on screen.');
  await page.mouse.move(box.x + 12, box.y + 12);
  await expect.poll(hovering).toBe(false);
});

type Frame = {
  readonly same: boolean;
  readonly surface: number | null;
  readonly hidden: readonly (number | null)[];
  readonly m: string | null;
  readonly outline: string | null;
  readonly labels: number;
  readonly outlines: number | null;
};

/** Records, every frame, what the preview shows of the construction: the solid's look, M, the first section and the labels. */
async function startSampling(page: Page): Promise<void> {
  await page.evaluate(() => {
    const viewer = document.querySelector('model-viewer') as unknown as HTMLElement & {
      model?: { materials: { name: string; isLoaded: boolean; pbrMetallicRoughness: { baseColorFactor: number[] } }[] };
    };
    const record = window as unknown as { frames: Frame[]; sampling: number };
    record.frames = [];
    const alpha = (material: { isLoaded: boolean; pbrMetallicRoughness: { baseColorFactor: number[] } } | undefined) =>
      material?.isLoaded === true ? (material.pbrMetallicRoughness.baseColorFactor[3] ?? null) : null;
    // model-viewer's three.js scene, private: the outlines are lines there, out of reach of its material API.
    const sceneKey = Object.getOwnPropertySymbols(viewer).find((symbol) => symbol.description === 'scene');
    const scene =
      sceneKey === undefined
        ? undefined
        : (
            viewer as unknown as Record<
              symbol,
              { traverse(visit: (object: { isLineSegments?: boolean; visible: boolean }) => void): void }
            >
          )[sceneKey];
    const outlines = () => {
      if (scene === undefined) return null;
      let shown = 0;
      scene.traverse((object) => {
        if (object.isLineSegments === true && object.visible) shown += 1;
      });
      return shown;
    };
    const step = () => {
      const materials = viewer.model?.materials ?? [];
      const m = document.querySelector('.overlay .builder-point');
      record.frames.push({
        same: document.querySelector('model-viewer') === viewer && viewer.isConnected,
        surface: alpha(materials.find(({ name }) => name === 'surface')),
        hidden: materials.filter(({ name }) => name === 'cut' || /^plane-\d$/.test(name)).map(alpha),
        m: m === null ? null : `${m.getAttribute('cx')},${m.getAttribute('cy')}`,
        outline: document.querySelector('.overlay .section')?.getAttribute('points') ?? null,
        labels: document.querySelectorAll('.labels .point-label').length,
        outlines: outlines(),
      });
      record.sampling = requestAnimationFrame(step);
    };
    step();
  });
}

async function stopSampling(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const record = window as unknown as { frames: Frame[]; sampling: number };
    cancelAnimationFrame(record.sampling);
    return record.frames;
  });
}

test('every frame of an edit shows the translucent solid with its labels, and M moves only with its section', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page);
  await builderCondition(page, 's:A-B1', 'Містить відрізок');
  await builderEdgePoint(page, 'D-D1', 'D', ['1', '1']);
  await through(page);
  await expectSection(page);
  await startSampling(page);
  // Quick changes of the ratio, each built in turn; a turn of the model while they are built.
  for (const second of ['2', '3', '4', '5']) await editRatio(page, '1', second);
  const box = await modelViewer(page).boundingBox();
  if (box === null) throw new Error('No viewer on screen.');
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(centre.x + 120, centre.y - 90);
  await page.mouse.down();
  await page.mouse.move(centre.x + 180, centre.y - 80, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-condition]').last()).toContainText('DM : MD₁ = 1 : 5');
  await expectSection(page);
  // A face, then a section again.
  await replaceSegment(page, 's:A1-D1');
  await expect(await status(page)).toContainText('збігається з гранню');
  await replaceSegment(page, 's:A-B1');
  await editRatio(page, '1', '4');
  await expectSection(page);
  const frames = await stopSampling(page);
  expect(frames.length).toBeGreaterThan(30);
  for (const frame of frames) {
    expect(frame.same).toBe(true);
    // The original solid, faint, in every frame: never opaque, never its cut faces.
    expect(frame.surface).toBeCloseTo(0.18, 6);
    for (const hidden of frame.hidden) expect(hidden ?? 0).toBe(0);
    // Nor its outlines, so that a replaced section's rim never shows beside the new one while its model is built.
    expect(frame.outlines).toBe(0);
    expect(frame.labels).toBeGreaterThanOrEqual(8);
  }
  // Wherever M moved, its section moved in that same frame.
  for (const [index, frame] of frames.entries()) {
    const previous = frames[index - 1];
    if (previous === undefined || previous.m === frame.m || frame.outline === null || previous.outline === null) continue;
    expect(frame.outline).not.toBe(previous.outline);
  }
  expect(new Set(frames.map(({ m }) => m)).size).toBeGreaterThan(4);
  expect(errors).toEqual([]);
});

test('labels stay above the construction, beside their vertices, also behind the solid', async ({ page }) => {
  await start(page);
  await builderCondition(page, 's:A-B1', 'Містить відрізок');
  await builderEdgePoint(page, 'D-D1', 'D');
  await through(page);
  await expectSection(page);
  // The model-viewer labels give way to the construction's own, drawn above its lines: eight vertices and M.
  await expect(page.locator('model-viewer .point-label').first()).toHaveCSS('visibility', 'hidden');
  await expect(page.locator('.labels .point-label')).toHaveCount(9);
  for (const orbit of ['35deg 62deg auto', '215deg 118deg auto']) {
    await modelViewer(page).evaluate((viewer, value) => {
      (viewer as unknown as { cameraOrbit: string; jumpCameraToGoal(): void }).cameraOrbit = value;
      (viewer as unknown as { jumpCameraToGoal(): void }).jumpCameraToGoal();
    }, orbit);
    await page.waitForTimeout(300);
    const placed = await page.evaluate(() => {
      const labels = Array.from(document.querySelectorAll<HTMLElement>('.labels .point-label'));
      for (const label of labels) label.style.pointerEvents = 'auto';
      const found = labels.map((label) => {
        const box = label.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return {
          hidden: label.classList.contains('hidden'),
          onTop: top === label || label.contains(top) || top?.classList.contains('point-label') === true,
        };
      });
      for (const label of labels) label.style.pointerEvents = '';
      return found;
    });
    // Some labels in front, some behind, each readable: nothing of the construction drawn over it.
    expect(placed.filter(({ hidden }) => hidden).length).toBeGreaterThan(0);
    expect(placed.filter(({ hidden }) => !hidden).length).toBeGreaterThan(0);
    expect(placed.filter(({ onTop }) => !onTop)).toEqual([]);
    // Each beside its vertex: its centre a little away from the vertex drawn.
    for (const id of ['A', 'C1']) {
      const vertex = await vertexOnScreen(page, id);
      const label = page.locator('.labels .point-label', { hasText: new RegExp(`^${id.replace('1', '₁')}$`) });
      const box = await label.boundingBox();
      if (box === null) throw new Error(`No label ${id}.`);
      const distance = Math.hypot(box.x + box.width / 2 - vertex.x, box.y + box.height / 2 - vertex.y);
      expect(distance).toBeGreaterThan(10);
      expect(distance).toBeLessThan(26);
    }
  }
});

test('the parts apart while the construction is open: assembled and the switch set aside, both as they were after «Готово»', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await start(page, 'Прямокутний паралелепіпед');
  await builderCondition(page, 'f:ABCD', 'Паралельна грані');
  await expect(page.getByRole('checkbox', { name: 'Розсунути частини', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await look(page)).alpha).toBeLessThan(0.5);
  await (await shown(page, page.getByRole('button', { name: 'Готово' }))).click();
  // The switch as the user set it, the parts apart once the construction is done.
  await expect(await separation(page)).toBeChecked();
  await expect.poll(async () => (await look(page)).alpha).toBe(1);
  await (await shown(page, page.getByRole('button', { name: 'Обирати на моделі' }))).click();
  await expect(page.getByRole('checkbox', { name: 'Розсунути частини', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await look(page)).alpha).toBeLessThan(0.5);
  await (await shown(page, page.getByRole('button', { name: 'Готово' }))).click();
  await expect(await separation(page)).toBeChecked();
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('two taps pick a diagonal, the list offers every segment, and the ratio’s arrows answer a finger', async ({ page }) => {
    const errors = collectErrors(page);
    await start(page, 'Паралелепіпед');
    const options = await page.locator('#parallelepiped-builder-element-list option').allTextContents();
    expect(options).toContain('Діагональ грані AB₁');
    expect(options.filter((option) => option.startsWith('Ребро')).length).toBe(12);
    await (await shown(page, page.getByRole('button', { name: 'Діагональ', exact: true }))).click();
    await page.touchscreen.tap(...(Object.values(await vertexOnScreen(page, 'A')) as [number, number]));
    await page.touchscreen.tap(...(Object.values(await vertexOnScreen(page, 'B1')) as [number, number]));
    await expect(page.locator('#parallelepiped-builder-element-list')).toHaveValue('s:A-B1');
    await (await shown(page, page.getByRole('button', { name: 'Точка на ребрі', exact: true }))).click();
    await page.locator('#parallelepiped-builder-point-edge').selectOption('C-C1');
    await page.getByRole('radio', { name: 'За відношенням' }).check();
    const up = page.getByRole('button', { name: 'MC₁: збільшити на 1', exact: true });
    const size = await up.boundingBox();
    expect(size?.height ?? 0).toBeGreaterThanOrEqual(27);
    await up.tap();
    await expect(page.locator('#parallelepiped-builder-ratio-second')).not.toHaveValue('');
    await expect(page.locator('#parallelepiped-builder-point-tool')).toBeVisible();
    expect(errors).toEqual([]);
  });
});
