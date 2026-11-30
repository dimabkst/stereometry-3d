/**
 * The construction view as one revision, and the ball's plane dragged on the model. Each check reads the drawing itself, the SVG
 * over the viewer, frame by frame where a transition could show two revisions at once.
 */
import { expect, type Page, test } from '@playwright/test';
import { collectErrors, figureField, openAllSections, previewViewport, shapeSelect, shown, startBuilder } from './helpers.ts';

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const loaded = (page: Page) =>
  expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });

/** A solid by its label, its choices made, its builder's section added and the model on screen. */
async function builder(page: Page, label: string, choices: Record<string, string> = {}) {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label });
  await openAllSections(page);
  for (const [field, option] of Object.entries(choices)) await (await entry(page, field)).selectOption({ label: option });
  await startBuilder(page);
  await loaded(page);
}

type Frame = { readonly t: number; readonly plane: string; readonly sections: string; readonly handles: string };

/** Every animation frame of the drawing from now on, for `ms`, while `act` runs. */
async function frames(page: Page, act: () => Promise<void>, ms = 1500): Promise<Frame[]> {
  await page.evaluate((duration) => {
    const recorded: Frame[] = [];
    (window as unknown as { recorded: Frame[] }).recorded = recorded;
    const start = performance.now();
    const step = () => {
      recorded.push({
        t: performance.now() - start,
        plane: document.querySelector('polygon[data-plane="first"]')?.getAttribute('points') ?? '',
        sections: [...document.querySelectorAll('polygon.section')].map((polygon) => polygon.getAttribute('points')).join('|'),
        handles: [...document.querySelectorAll('circle[data-handle]')]
          .map((knob) => `${knob.getAttribute('data-handle')}@${knob.getAttribute('cx')},${knob.getAttribute('cy')}`)
          .join(' '),
      });
      if (performance.now() - start < duration) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, ms);
  await act();
  await page.waitForTimeout(ms + 200);
  return page.evaluate(() => (window as unknown as { recorded: Frame[] }).recorded);
}

test.describe('a prism’s section in the construction view', () => {
  for (const [label, choices] of [
    ['Призма', {}],
    ['Призма', { Багатокутник: 'Правильний п’ятикутник' }],
  ] as const) {
    test(`${Object.values(choices)[0] ?? 'трикутна'}: an oblique plane keeps its filled section after every model, its plane and handles in the same frame`, async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await builder(page, label, choices);
      const recorded = await frames(page, async () => (await entry(page, 'Кут до площини основи')).fill('35'));
      // Every frame after the first change shows the section with the plane; no frame shows the plane alone or a stale knob.
      const changed = recorded.findIndex((frame) => frame.plane !== recorded[0]?.plane);
      expect(changed).toBeGreaterThanOrEqual(0);
      recorded.slice(changed).forEach((frame, index) => {
        expect(frame.sections).not.toBe('');
        // Whatever moves, the camera as a new model is framed or the plane itself, moves the plane, its section and its knobs in
        // the same frame: none of them is drawn from another revision.
        const previous = recorded[changed + index - 1] as Frame;
        const moved = [frame.plane !== previous.plane, frame.sections !== previous.sections, frame.handles !== previous.handles];
        expect(moved.every((value) => value === moved[0])).toBe(true);
      });
      // Once the model of that plane is shown, the section is still drawn and filled.
      await loaded(page);
      await expect(page.locator('polygon.section')).toHaveCount(1);
      expect(errors).toEqual([]);
    });
  }
});

type KnobFrame = {
  /** The widest gap of a knob from the projection of its own point by three.js's camera, and from its arm's end, in px. */
  readonly projection: number;
  readonly arm: number;
  /** The farthest a rotation knob lies off the plane its square is drawn in, in mm. */
  readonly offPlane: number;
  readonly knobs: Record<string, [number, number]>;
};

/**
 * Each knob in every frame while `act` runs: against the camera model-viewer renders with, three.js's own matrices and the model's
 * world transform; against the end of its own arm; and, for a rotation knob, against the plane of the square drawn with it.
 */
async function knobFrames(page: Page, act: () => Promise<void>, ms = 1200): Promise<KnobFrame[]> {
  await page.evaluate((duration) => {
    const recorded: KnobFrame[] = [];
    (window as unknown as { knobs: KnobFrame[] }).knobs = recorded;
    const viewer = document.querySelector('model-viewer') as unknown as Record<symbol, unknown> & HTMLElement;
    const key = Object.getOwnPropertySymbols(viewer).find((symbol) => symbol.description === 'scene') as symbol;
    type Matrix = { elements: number[] };
    const scene = viewer[key] as {
      getCamera(): { updateMatrixWorld(): void; matrixWorldInverse: Matrix; projectionMatrix: Matrix };
      target: { updateMatrixWorld(): void; matrixWorld: Matrix };
    };
    const start = performance.now();
    const apply = (e: number[], x: number[], rows: number) =>
      [0, 1, 2, 3]
        .slice(0, rows)
        .map(
          (r) =>
            (e[r] as number) * (x[0] as number) +
            (e[4 + r] as number) * (x[1] as number) +
            (e[8 + r] as number) * (x[2] as number) +
            (e[12 + r] as number) * (x[3] ?? 1),
        );
    const sub = (a: number[], b: number[]) => a.map((value, i) => value - (b[i] as number));
    const step = () => {
      const camera = scene.getCamera();
      camera.updateMatrixWorld();
      scene.target.updateMatrixWorld();
      const [m, v, p] = [scene.target.matrixWorld.elements, camera.matrixWorldInverse.elements, camera.projectionMatrix.elements];
      const corners = (document.querySelector('polygon[data-plane="first"]')?.getAttribute('data-corners') ?? '')
        .split(';')
        .map((corner) => corner.split(' ').map(Number));
      const [c0, c1, c3] = [corners[0] ?? [], corners[1] ?? [], corners[3] ?? []];
      const [e1, e2] = [sub(c1, c0), sub(c3, c0)];
      const n = [0, 1, 2].map(
        (i) =>
          (e1[(i + 1) % 3] as number) * (e2[(i + 2) % 3] as number) - (e1[(i + 2) % 3] as number) * (e2[(i + 1) % 3] as number),
      );
      const size = Math.hypot(...n);
      let [projection, arm, offPlane] = [0, 0, 0];
      const knobs: Record<string, [number, number]> = {};
      for (const group of document.querySelectorAll('g.handle')) {
        const knob = group.querySelector('circle[data-handle]') as SVGCircleElement;
        const stem = group.querySelector('line.handle-stem') as SVGLineElement;
        const id = knob.getAttribute('data-handle') as string;
        const point = (knob.getAttribute('data-position') ?? '').split(' ').map(Number);
        const clip = apply(p, apply(v, [...apply(m, point, 3), 1], 4), 4);
        const x = (((clip[0] as number) / (clip[3] as number) + 1) / 2) * viewer.clientWidth;
        const y = ((1 - (clip[1] as number) / (clip[3] as number)) / 2) * viewer.clientHeight;
        const [cx, cy] = [Number(knob.getAttribute('cx')), Number(knob.getAttribute('cy'))];
        projection = Math.max(projection, Math.hypot(cx - x, cy - y));
        arm = Math.max(arm, Math.hypot(cx - Number(stem.getAttribute('x2')), cy - Number(stem.getAttribute('y2'))));
        if ((id === 'tilt' || id === 'turn') && size > 0) {
          const off = Math.abs(n.reduce((sum, value, i) => sum + value * ((point[i] as number) - (c0[i] as number)), 0)) / size;
          offPlane = Math.max(offPlane, off * 1000);
        }
        knobs[id] = [cx, cy];
      }
      recorded.push({ projection, arm, offPlane, knobs });
      if (performance.now() - start < duration) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, ms);
  await act();
  await page.waitForTimeout(ms + 200);
  return page.evaluate(() => (window as unknown as { knobs: KnobFrame[] }).knobs);
}

/** A drag of a knob by runs of moves of (dx, dy) px, each run followed by a pause long enough for a model to be made. */
async function dragKnob(page: Page, id: string, runs: readonly (readonly [number, number, number])[]) {
  const box = (await page.locator(`circle[data-handle="${id}"]`).boundingBox()) as { x: number; y: number };
  let [x, y] = [box.x + 9, box.y + 9];
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const [count, dx, dy] of runs) {
    for (let index = 0; index < count; index += 1) {
      [x, y] = [x + dx, y + dy];
      await page.mouse.move(x, y);
    }
    await page.waitForTimeout(250);
  }
  await page.mouse.up();
}

test('both rotation knobs, dragged far, back and again, stay on their arms and their plane in every frame, none jumping', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await builder(page, 'Призма');
  // Half a pixel on screen, below what a display shows; a micrometre off the plane, far below its roundoff of 1e-9 frame units.
  const check = (recorded: KnobFrame[], id?: string) => {
    expect(recorded.length).toBeGreaterThan(30);
    for (const frame of recorded) {
      expect(frame.projection).toBeLessThan(0.5);
      expect(frame.arm).toBeLessThan(0.5);
      expect(frame.offPlane).toBeLessThan(0.001);
    }
    if (id === undefined) return;
    // A move of 6 px turns the plane a little: no frame takes a knob 40 px or more, where the flipped frame took it ~200 px.
    recorded.slice(1).forEach((frame, index) => {
      const [a, b] = [recorded[index]?.knobs[id], frame.knobs[id]];
      if (a !== undefined && b !== undefined) expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(40);
    });
  };
  // The paths that broke: «turn» dragged sideways past a quarter turn, where its frame flipped; «tilt» the same way; each back,
  // and «turn» again, a new drag starting where the last one ended.
  for (const id of ['turn', 'tilt', 'turn']) {
    check(
      await knobFrames(
        page,
        () =>
          dragKnob(page, id, [
            [30, 6, 0],
            [30, 6, 0],
            [40, -6, 0],
          ]),
        5000,
      ),
      id,
    );
  }
  check(await knobFrames(page, async () => (await entry(page, 'Кут до площини основи')).fill('40')));
  const slider = (await page.getByRole('slider', { name: 'Напрям нахилу' }).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  check(
    await knobFrames(page, async () => {
      await page.mouse.move(slider.x + slider.width * 0.2, slider.y + slider.height / 2);
      await page.mouse.down();
      await page.mouse.move(slider.x + slider.width * 0.6, slider.y + slider.height / 2, { steps: 10 });
      await page.mouse.up();
    }),
  );
  // Near the vertical and edge on, the camera turned between drags.
  await (await entry(page, 'Кут до площини основи')).fill('88');
  const viewer = (await page.locator('model-viewer').boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(viewer.x + 20, viewer.y + viewer.height - 20);
  await page.mouse.down();
  await page.mouse.move(viewer.x + 220, viewer.y + viewer.height - 20, { steps: 10 });
  await page.mouse.up();
  for (const id of ['tilt', 'turn']) {
    check(
      await knobFrames(
        page,
        () =>
          dragKnob(page, id, [
            [25, 0, -6],
            [25, 0, 6],
          ]),
        3500,
      ),
      id,
    );
  }
});

test('the plane just added turns at once: two rotation knobs apart beside the move, its pose kept', async ({ page }) => {
  await builder(page, 'Куб');
  const knobs = page.locator('circle[data-handle]');
  await expect(knobs).toHaveCount(3);
  const at = async (id: string) => {
    const box = await page.locator(`circle[data-handle="${id}"]`).boundingBox();
    if (box === null) throw new Error(`no ${id}`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const [tilt, turn] = [await at('tilt'), await at('turn')];
  expect(Math.hypot(tilt.x - turn.x, tilt.y - turn.y)).toBeGreaterThan(20);
  await expect(await entry(page, 'Кут до площини основи')).toHaveValue('0');
  // Dragging the second knob tilts the horizontal plane, which a turn about the vertical could not.
  await page.mouse.move(turn.x, turn.y);
  await page.mouse.down();
  await page.mouse.move(turn.x + 30, turn.y + 30, { steps: 5 });
  await page.mouse.up();
  await expect(await entry(page, 'Кут до площини основи')).not.toHaveValue('0');
});

const orbit = (page: Page) =>
  page.evaluate(() => {
    type Orbit = { theta: number; phi: number; radius: number };
    const { theta, phi, radius } = (
      document.querySelector('model-viewer') as HTMLElement & { getCameraOrbit(): Orbit }
    ).getCameraOrbit();
    // To a nanometre and a nanoradian: pinning the camera writes it out as text.
    return [theta, phi, radius].map((value) => Math.round(value * 1e9) / 1e9);
  });

/** The middle of a knob on screen. */
async function knob(page: Page, id: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(`circle[data-handle="${id}"]`).boundingBox();
  if (box === null) throw new Error(`no knob ${id}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function ball(page: Page) {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Куля' });
  await openAllSections(page);
  await loaded(page);
}

test('the ball’s section is edited on the model as any other: translucent, its circle and plane, one height handle', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await ball(page);
  const before = await orbit(page);
  await page.getByRole('button', { name: 'Додати переріз', exact: true }).click();
  await loaded(page);
  // Added, the section opens in its editing at once: its plane, its real circle, its outline's guides and one knob.
  await expect(page.locator('polygon[data-plane="first"]')).toHaveCount(1);
  await expect(page.locator('polygon.section')).toHaveCount(1);
  await expect(page.locator('[data-guide-plane="equator"]').first()).toBeAttached();
  await expect(page.locator('circle[data-handle]')).toHaveCount(1);
  await expect(page.locator('circle[data-handle="move"]')).toHaveCount(1);
  for (const label of ['Кут до площини основи', 'Напрям нахилу'])
    await expect(page.getByLabel(label, { exact: true })).toHaveCount(0);
  const inside = await orbit(page);
  // The handle moves the plane up along its normal: the offset, its slider and the drawing follow; the model waits.
  const offset = await entry(page, 'Зміщення від центра');
  const start = await knob(page, 'move');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y - 50, { steps: 8 });
  const dragged = Number((await offset.inputValue()).replace(',', '.'));
  expect(dragged).toBeGreaterThan(5);
  await expect(page.getByRole('slider', { name: 'Зміщення від центра' })).toHaveValue(String(dragged));
  await expect(previewViewport(page)).not.toHaveAttribute('data-preview-status', 'loaded');
  const moved = await knob(page, 'move');
  expect(Math.abs(moved.y - (start.y - 50))).toBeLessThan(3);
  await page.mouse.up();
  await loaded(page);
  await expect(offset).toHaveValue(String(dragged).replace('.', ','));
  // A short click on the knob moves nothing.
  const here = await knob(page, 'move');
  await page.mouse.click(here.x, here.y);
  await expect(offset).toHaveValue(String(dragged).replace('.', ','));
  // Done: the solid model again, the camera as it was; and back into the editing.
  const edited = await orbit(page);
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  await expect(page.locator('circle[data-handle]')).toHaveCount(0);
  await expect(page.locator('polygon[data-plane]')).toHaveCount(0);
  await loaded(page);
  await page.waitForTimeout(500);
  const done = await orbit(page);
  await (await shown(page, page.getByRole('button', { name: 'Обирати на моделі', exact: true }))).click();
  await expect(page.locator('circle[data-handle="move"]')).toHaveCount(1);
  await page.waitForTimeout(500);
  // Leaving and entering show the parts apart and together: the camera stays exactly as it was.
  expect(done).toEqual(edited);
  expect(await orbit(page)).toEqual(edited);
  expect(inside.slice(0, 2)).toEqual(before.slice(0, 2));
  expect(errors).toEqual([]);
});

test('with two planes each has its own handle and colour; only the one dragged moves', async ({ page }) => {
  await ball(page);
  await page.getByRole('button', { name: 'Додати переріз', exact: true }).click();
  await (await entry(page, 'Зміщення від центра')).fill('-40');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  const [first, second] = [
    await entry(page, 'Перший переріз: зміщення від центра'),
    await entry(page, 'Другий переріз: зміщення від центра'),
  ];
  await second.fill('40');
  await loaded(page);
  await expect(page.locator('circle[data-handle]')).toHaveCount(2);
  await expect(page.locator('polygon.plane.second')).toHaveCount(1);
  await expect(page.locator('polygon.section.second')).toHaveCount(1);
  const at = await knob(page, 'move-second');
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect(first).toHaveValue('-40');
  expect(Number((await second.inputValue()).replace(',', '.'))).toBeLessThan(40);
  await expect(page.locator('polygon.plane.second')).toHaveCount(1);
  await loaded(page);
});

test('no figure shows the plane’s rise indicator any more', async ({ page }) => {
  await builder(page, 'Куб');
  await (await entry(page, 'Кут до площини основи')).fill('30');
  await (await shown(page, page.getByRole('button', { name: 'Готово', exact: true }))).click();
  await loaded(page);
  await expect(page.getByText('підйом площини')).toHaveCount(0);
  await expect(page.locator('[data-direction]')).toHaveCount(0);
});

test('prisms and pyramids offer a rectangle, a rhombus and a parallelogram base, each with its own fields alone', async ({
  page,
}) => {
  for (const solid of ['Призма', 'Піраміда']) {
    await page.goto('/');
    await shapeSelect(page).selectOption({ label: solid });
    await openAllSections(page);
    const type = await entry(page, 'Тип основи');
    const labels = await type.locator('option').allTextContents();
    for (const label of ['Правильний багатокутник', 'Трикутник', 'Прямокутник', 'Ромб', 'Паралелограм', 'Трапеція']) {
      expect(labels).toContain(label);
    }
    await type.selectOption({ label: 'Прямокутник' });
    await expect(await entry(page, 'Сторона AD')).toBeVisible();
    await expect(page.getByLabel('Кут BAD', { exact: true })).toHaveCount(0);
    await (await entry(page, 'Сторона AD')).fill('1');
    // A square is still the rectangle chosen.
    await expect(type.locator('option:checked')).toHaveText('Прямокутник');
    await type.selectOption({ label: 'Ромб' });
    await expect(await entry(page, 'Кут BAD')).toBeVisible();
    await expect(page.getByLabel('Сторона AD', { exact: true })).toHaveCount(0);
    await (await entry(page, 'Кут BAD')).fill('90');
    await expect(type.locator('option:checked')).toHaveText('Ромб');
    await type.selectOption({ label: 'Паралелограм' });
    await expect(await entry(page, 'Сторона AD')).toBeVisible();
    await expect(await entry(page, 'Кут BAD')).toBeVisible();
    await loaded(page);
  }
});

/** The panel of problems beside the preview, and whether it lies within the window. */
const problemsPanel = (page: Page) => page.locator('[data-problems]');
const handlesShown = (page: Page) => page.locator('circle[data-handle], polygon[data-plane]');
const done = (page: Page) => shown(page, page.getByRole('button', { name: 'Готово', exact: true }));
const pick = (page: Page) => shown(page, page.getByRole('button', { name: 'Обирати на моделі', exact: true }));

/** The screenshot's prism plane, set by its numbers outside the editing: 100 mm, 65°, 81,2024°, its position as given. */
async function screenshotPlane(page: Page, position: string) {
  await (await entry(page, 'Кут до площини основи')).fill('65');
  await (await entry(page, 'Напрям нахилу')).fill('81,2024');
  await (await entry(page, 'Положення')).fill(position);
}

test('outside the editing, a plane valid, then unprintable, then valid again never looks like the editing', async ({ page }) => {
  const errors = collectErrors(page);
  await builder(page, 'Призма');
  await (await entry(page, 'Найбільший габарит')).fill('100');
  await (await done(page)).click();
  await expect(handlesShown(page)).toHaveCount(0);
  await screenshotPlane(page, '50');
  await loaded(page);
  await expect(problemsPanel(page)).toHaveCount(0);
  const download = page.getByRole('button', { name: /^Завантажити частини/ });
  await expect(download).toBeEnabled();
  // 95 %: the parts would be too thin. The last valid model stays, said so, never the construction view or the whole solid.
  await (await entry(page, 'Положення')).fill('95');
  await expect(problemsPanel(page)).toContainText('Переріз не придатний до друку');
  await expect(problemsPanel(page)).toContainText('показано останню правильну модель');
  await expect(page.getByText('Показано останню правильну модель', { exact: true }).first()).toBeVisible();
  await expect(download).toBeDisabled();
  await page.waitForTimeout(600);
  await expect(handlesShown(page)).toHaveCount(0);
  await expect(await pick(page)).toBeVisible();
  // Back to a valid plane: the problem goes, the normal model of it comes, and its export.
  await (await entry(page, 'Положення')).fill('40');
  await expect(problemsPanel(page)).toHaveCount(0);
  await loaded(page);
  await expect(download).toBeEnabled();
  await expect(handlesShown(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('«Готово» leaves the editing at once: valid, unprintable, an unfit connector and a model still being made', async ({
  page,
}) => {
  await builder(page, 'Призма');
  const leave = async () => {
    // Back from the connector's settings on the figure's screen, which ended the picking: the section's, picking again.
    if (!(await page.getByRole('button', { name: 'Готово', exact: true }).isVisible())) await (await pick(page)).click();
    await (await done(page)).click();
    await expect(handlesShown(page)).toHaveCount(0);
    await expect(await pick(page)).toBeVisible();
    // A model or a check arriving afterwards never brings the editing back.
    await page.waitForTimeout(700);
    await expect(handlesShown(page)).toHaveCount(0);
    await (await pick(page)).click();
    await expect(page.locator('circle[data-handle]').first()).toBeVisible();
  };
  await leave();
  await (await entry(page, 'Положення')).fill('95');
  await expect(problemsPanel(page)).toContainText('Переріз не придатний до друку');
  await leave();
  await (await entry(page, 'Положення')).fill('50');
  await openAllSections(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  await (await entry(page, 'Діаметр магніту, мм')).fill('30');
  await expect(problemsPanel(page)).toBeVisible();
  await leave();
  // Pending: an edit, and at once out of the editing.
  await (await entry(page, 'Діаметр магніту, мм')).fill('6');
  await (await entry(page, 'Положення')).fill('45');
  await leave();
});

test('a section’s and a connector’s problems are said the same way, beside the preview, also with the sidebar scrolled', async ({
  page,
}) => {
  await builder(page, 'Куб');
  await (await done(page)).click();
  await openAllSections(page);
  await (await figureField(page, 'Тип кріплення')).selectOption({ label: 'Магнітні гнізда' });
  await (await entry(page, 'Кількість пар магнітів')).fill('12');
  await (await entry(page, 'Діаметр магніту, мм')).fill('30');
  await expect(problemsPanel(page)).toContainText('Кріплення не вміщується');
  // No large message over the model's middle: the panel in the preview's corner, the model and its controls free.
  await expect(page.locator('.viewport-status.error')).toHaveCount(0);
  const sidebar = page.getByRole('complementary', { name: 'Налаштування моделі' });
  for (const top of [0, 10_000]) {
    await sidebar.evaluate((element, y) => {
      const scroller = element.closest('[class*="controls"]') ?? element;
      scroller.scrollTop = y;
      element.scrollTop = y;
    }, top);
    await expect(problemsPanel(page)).toBeInViewport();
  }
  const viewport = (await previewViewport(page).boundingBox()) as { x: number; y: number; width: number; height: number };
  const panel = (await problemsPanel(page).boundingBox()) as { x: number; y: number; width: number; height: number };
  const [cx, cy] = [viewport.x + viewport.width / 2, viewport.y + viewport.height / 2];
  expect(cx < panel.x || cx > panel.x + panel.width || cy < panel.y || cy > panel.y + panel.height).toBe(true);
  // Its way to the controls, on request: the connector's group open and its choice focused.
  await problemsPanel(page).getByRole('button', { name: 'Показати кріплення' }).click();
  await expect(await figureField(page, 'Тип кріплення')).toBeFocused();
  // A field refused is said there too, as the section's limit is; the editing stays open to them all.
  await (await entry(page, 'Діаметр магніту, мм')).fill('0');
  await expect(problemsPanel(page)).toContainText('Діаметр магніту, мм');
  await (await pick(page)).click();
  await (await entry(page, 'Положення')).fill('95');
  await expect(problemsPanel(page)).toContainText('Переріз не придатний до друку');
  await expect(page.locator('circle[data-handle]').first()).toBeVisible();
  // Recovered: every problem gone, the export back.
  await (await entry(page, 'Положення')).fill('50');
  await (await entry(page, 'Діаметр магніту, мм')).fill('6');
  await (await entry(page, 'Кількість пар магнітів')).fill('3');
  await expect(problemsPanel(page)).toHaveCount(0);
  await loaded(page);
  await expect(page.getByRole('button', { name: /^Завантажити частини/ })).toBeEnabled();
});

/**
 * Each rotation knob as the page is actually painted: a screenshot decoded in the page, the colour at the end of the knob's arm
 * read off it and compared with the knob's own fill. A knob drawn anywhere else leaves the arm's end the colour of what is under it.
 */
async function knobsPaintedAtArmEnds(page: Page): Promise<string[]> {
  const ends = await page.evaluate(() =>
    [...document.querySelectorAll('g.handle')].flatMap((group) => {
      const knob = group.querySelector('circle[data-handle]') as SVGCircleElement;
      const arm = group.querySelector('line.handle-stem') as SVGLineElement;
      const id = knob.getAttribute('data-handle') as string;
      if (id !== 'tilt' && id !== 'turn') return [];
      const svg = (knob.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
      const shown = (document.querySelector('[data-preview-status]') as HTMLElement).getBoundingClientRect();
      const fill = getComputedStyle(knob).fill;
      const [x, y] = [svg.left + Number(arm.getAttribute('x2')), svg.top + Number(arm.getAttribute('y2'))];
      // A knob beyond the preview's edge is cut off with it: there is nothing painted to compare.
      const within = x > shown.left + 12 && x < shown.right - 12 && y > shown.top + 12 && y < shown.bottom - 12;
      return within ? [{ id, x, y, fill }] : [];
    }),
  );
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ({ png, points }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      context.drawImage(image, 0, 0);
      const scale = image.width / window.innerWidth;
      return points.flatMap(({ id, x, y, fill }) => {
        const [r, g, b] = context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
        const [fr, fg, fb] = (fill.match(/\d+/g) ?? []).map(Number);
        // Within 12 of each channel: the knob's solid fill, the painted overlay's antialiasing being on its rim alone.
        const close =
          Math.abs((r as number) - (fr as number)) <= 12 &&
          Math.abs((g as number) - (fg as number)) <= 12 &&
          Math.abs((b as number) - (fb as number)) <= 12;
        return close ? [] : [`${id} at ${x.toFixed(0)},${y.toFixed(0)}: painted rgb(${r},${g},${b}), knob ${fill}`];
      });
    },
    { png: shot, points: ends },
  );
}

/**
 * A rotation knob dragged by moves of (dx, dy): after each, the knob's painted place against its arm, and its motion on screen
 * against the pointer's: along the pointer's way, never against it, and never further than the pointer went.
 */
async function dragFollowing(page: Page, id: string, moves: number, dx: number, dy: number): Promise<string[]> {
  const problems: string[] = [];
  const knob = page.locator(`circle[data-handle="${id}"]`);
  const centre = async () => {
    const box = (await knob.boundingBox()) as { x: number; y: number; width: number; height: number };
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  let [x, y] = await centre();
  await page.mouse.move(x, y);
  await page.mouse.down();
  let previous = await centre();
  for (let index = 1; index <= moves; index += 1) {
    [x, y] = [x + dx, y + dy];
    await page.mouse.move(x, y);
    const now = await centre();
    const [kx, ky] = [now[0] - previous[0], now[1] - previous[1]];
    const pointer = Math.hypot(dx, dy);
    if (kx * dx + ky * dy < -0.5 * pointer)
      problems.push(`${id} move ${index}: knob went against the pointer by (${kx.toFixed(0)}, ${ky.toFixed(0)})`);
    if (Math.hypot(kx, ky) > 1.5 * pointer + 2)
      problems.push(`${id} move ${index}: knob leapt ${Math.hypot(kx, ky).toFixed(0)} px for ${pointer} px`);
    if (index % 5 === 0) problems.push(...(await knobsPaintedAtArmEnds(page)));
    previous = now;
  }
  await page.mouse.up();
  return problems;
}

test('each rotation knob, as painted, stays on its arm and goes the pointer’s way: slow, fast, back, again and after the camera', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await builder(page, 'Призма');
  const problems: string[] = [];
  const plane = async (angle: string, direction: string) => {
    await (await entry(page, 'Кут до площини основи')).fill(angle);
    await (await entry(page, 'Напрям нахилу')).fill(direction);
    await page.waitForTimeout(200);
    problems.push(...(await knobsPaintedAtArmEnds(page)));
  };
  // The reproduced plane: at 30° rising along 45°, «turn» dragged down flew up and away from the pointer.
  for (const id of ['turn', 'tilt']) {
    await plane('30', '45');
    problems.push(...(await dragFollowing(page, id, 15, 0, 7)));
    // Back, fast, and a new drag from where the last one ended.
    problems.push(...(await dragFollowing(page, id, 6, 0, -18)));
    problems.push(...(await dragFollowing(page, id, 10, -7, 0)));
  }
  // Steep, the camera turned first.
  await plane('70', '200');
  const viewer = (await page.locator('model-viewer').boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(viewer.x + 15, viewer.y + viewer.height - 15);
  await page.mouse.down();
  await page.mouse.move(viewer.x + 215, viewer.y + viewer.height - 95, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  for (const id of ['turn', 'tilt']) problems.push(...(await dragFollowing(page, id, 12, 0, -7)));
  // The number and the slider of the same plane.
  await plane('55', '120');
  const slider = (await page.getByRole('slider', { name: 'Напрям нахилу' }).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.move(slider.x + slider.width * 0.2, slider.y + slider.height / 2);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width * 0.5, slider.y + slider.height / 2, { steps: 6 });
  problems.push(...(await knobsPaintedAtArmEnds(page)));
  await page.mouse.up();
  expect(problems).toEqual([]);
});

test('the figure menu ends with the octahedron, the icosahedron and the dodecahedron', async ({ page }) => {
  await page.goto('/');
  const labels = await shapeSelect(page).locator('option').allTextContents();
  expect(labels.slice(-3)).toEqual(['Октаедр', 'Ікосаедр', 'Додекаедр']);
  expect(labels.slice(0, 3)).toEqual(['Куб', 'Прямокутний паралелепіпед', 'Паралелепіпед']);
});

test.describe('with reduced motion asked for, as Windows does with its animations off', () => {
  test.use({ reducedMotion: 'reduce' });

  // A circle's cx and cy are CSS properties; a transition on them, restarted by every move of a held pointer from the value it
  // had not yet left, kept the knobs where the drag began while their arms, plain attributes, followed.
  test('a knob dragged is drawn where it is: no transition holds its cx or cy back', async ({ page }) => {
    await builder(page, 'Куб');
    const box = await page.locator('circle[data-handle="tilt"]').boundingBox();
    if (box === null) throw new Error('no tilt knob');
    let [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    const lagging: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      [x, y] = [x + 6, y + 4];
      await page.mouse.move(x, y);
      lagging.push(
        ...(await page.evaluate(() =>
          [...document.querySelectorAll<SVGCircleElement>('circle[data-handle]')].flatMap((knob) => {
            const style = getComputedStyle(knob);
            const held = knob.getAnimations().length > 0;
            const off = Math.hypot(
              Number.parseFloat(style.getPropertyValue('cx')) - Number(knob.getAttribute('cx')),
              Number.parseFloat(style.getPropertyValue('cy')) - Number(knob.getAttribute('cy')),
            );
            return held || off > 0.01 ? [`${knob.dataset.handle}: ${held ? 'animated' : ''} ${off.toFixed(2)} px`] : [];
          }),
        )),
      );
    }
    await page.mouse.up();
    expect(lagging).toEqual([]);
  });
});
