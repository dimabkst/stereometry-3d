/**
 * The section's sidebar and view around the construction: back to the figure's parameters with the section kept; the view
 * switches and the plate set aside while elements are chosen on the model; a cylinder's generatrix through a point of either
 * base and a point made from the generatrix's or the diameter's editor; the ball's height handles along the vertical.
 */
import { expect, type Page, test } from '@playwright/test';
import { collectErrors, openAllSections, openSection, previewViewport, shapeSelect, startBuilder } from './helpers.ts';

const bar = (page: Page) => page.getByRole('group', { name: 'Переріз', exact: true });
const sectionEntry = (page: Page) => page.getByRole('complementary').getByRole('button', { name: /^Переріз/ });
const loaded = async (page: Page) => {
  await previewViewport(page).scrollIntoViewIfNeeded();
  await expect(previewViewport(page)).toHaveAttribute('data-preview-status', 'loaded', { timeout: 30_000 });
};

async function open(page: Page, shape: string): Promise<void> {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: shape });
  await openAllSections(page);
  await startBuilder(page);
  await loaded(page);
}

/** A material of the model on screen: its alpha as drawn now. */
const alphaOf = (page: Page, name: string) =>
  page.locator('model-viewer').evaluate((element, wanted) => {
    const viewer = element as unknown as {
      model?: { materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[] } }[] };
    };
    return viewer.model?.materials.find((material) => material.name === wanted)?.pbrMetallicRoughness.baseColorFactor[3];
  }, name);

test('«← Параметри фігури» keeps the section: the base changed, the condition no longer met is said, the section reopens as it was', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Піраміда' });
  await openAllSections(page);
  await page.getByLabel('Багатокутник', { exact: true }).selectOption({ label: 'Правильний шестикутник' });
  await startBuilder(page);
  await loaded(page);
  await page.locator('#pyramid-builder-element-list').selectOption('v:E');
  await page.getByRole('button', { name: 'Площина проходить через точку', exact: true }).click();
  await page.getByRole('button', { name: 'Точка на ребрі', exact: true }).click();
  // From the editor, the picking on: back to the figure, the picking ended as «Готово» ends it, the draft kept.
  await expect(bar(page).getByRole('button', { name: 'Готово' })).toBeVisible();
  await bar(page).getByRole('button', { name: 'Параметри фігури' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('[data-editor]')).toHaveCount(0);
  await expect(page.locator('svg.overlay')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Параметри фігури' })).toBeFocused();
  await expect(sectionEntry(page)).toContainText('один переріз');
  // A square base: E is gone; the section stays, its condition said to be unmet, beside the preview, nothing deleted.
  await page.getByLabel('Багатокутник', { exact: true }).selectOption({ label: 'Квадрат' });
  await expect(page.locator('[data-problem="section-missing"]')).toBeVisible();
  await openSection(page, 'Переріз');
  await expect(page.locator('[data-condition]')).toHaveCount(1);
  await expect(page.locator('[id$="-builder-status"]').first()).toHaveAttribute('role', 'alert');
  await expect(page.locator('[data-draft]')).toContainText('Незавершено: Точка на ребрі');
  await expect(bar(page).getByRole('button', { name: 'Обирати на моделі' })).toBeVisible();
  // Back to the hexagon: the same condition holds again.
  await bar(page).getByRole('button', { name: 'Параметри фігури' }).click();
  await page.getByLabel('Багатокутник', { exact: true }).selectOption({ label: 'Правильний шестикутник' });
  await expect(page.locator('[data-problem="section-missing"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the view switches and the plate set aside while elements are chosen, their values kept and applied after «Готово»', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page, 'Циліндр');
  const separate = page.getByRole('checkbox', { name: 'Розсунути частини', exact: true });
  const plate = page.getByRole('checkbox', { name: 'Січна пластина', exact: true });
  // Both on, outside the construction.
  await bar(page).getByRole('button', { name: 'Готово' }).click();
  await separate.check();
  await plate.check();
  await loaded(page);
  expect(await alphaOf(page, 'plate')).toBe(1);
  for (let round = 0; round < 2; round += 1) {
    await bar(page).getByRole('button', { name: 'Обирати на моделі' }).click();
    await expect(separate).toHaveCount(0);
    await expect(plate).toHaveCount(0);
    await expect(page.getByLabel('Товщина пластини, мм', { exact: true })).toHaveCount(0);
    // Assembled, the plate and the plane's surface gone, the section's outline and the handles kept.
    await expect.poll(() => alphaOf(page, 'plate')).toBe(0);
    await expect(page.locator('polygon[data-plane="first"]')).toHaveCSS('fill', 'none');
    await expect(page.locator('svg.overlay polygon.section')).not.toHaveCount(0);
    await expect(page.locator('circle[data-handle]').first()).toBeVisible();
    await bar(page).getByRole('button', { name: 'Готово' }).click();
    await expect(separate).toBeChecked();
    await expect(plate).toBeChecked();
    await expect.poll(() => alphaOf(page, 'plate')).toBe(1);
  }
  expect(errors).toEqual([]);
});

test('the ball: its switches set aside while its planes are edited on the model, back after', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Куля' });
  await openAllSections(page);
  // A new section starts in its editing on the model, its switches set aside until «Готово».
  await page.getByRole('button', { name: 'Додати переріз', exact: true }).click();
  const separate = page.getByRole('checkbox', { name: 'Розсунути частини', exact: true });
  await expect(separate).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Готово' }).click();
  await separate.check();
  await bar(page).getByRole('button', { name: 'Обирати на моделі' }).click();
  await expect(separate).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Січна пластина', exact: true })).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Готово' }).click();
  await expect(separate).toBeChecked();
  expect(errors).toEqual([]);
});

/** A point of a base circle made in its editor, φ and base given. */
async function circlePoint(page: Page, base: 'Нижня' | 'Верхня', azimuth: string): Promise<void> {
  await page
    .locator('#cylinder-builder-rim-base')
    .selectOption({ label: base === 'Нижня' ? 'Нижня основа (центр O)' : 'Верхня основа (центр O₁)' });
  await page.locator('#cylinder-builder-azimuth').fill(azimuth);
  await page.getByRole('button', { name: 'Поставити точку' }).click();
}

test('a cylinder’s generatrix through a point of the upper base, by the list and by a tap; one made through a point of the lower', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Циліндр' });
  await openAllSections(page);
  await openSection(page, 'Нахил');
  await page.getByLabel('Зміщення верхньої основи', { exact: true }).fill('0,5');
  await startBuilder(page);
  await loaded(page);
  for (const [base, azimuth] of [
    ['Верхня', '60'],
    ['Нижня', '200'],
  ] as const) {
    await page.getByRole('button', { name: 'Точка на колі основи', exact: true }).click();
    await circlePoint(page, base, azimuth);
  }
  const [upper, lower] = await page
    .locator('[data-helper]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-helper')));
  // By the list: the upper point is offered and makes the generatrix down to the lower circle.
  await page.getByRole('button', { name: 'Твірна', exact: true }).click();
  await page.locator('#cylinder-builder-diameter-through').selectOption(upper as string);
  await page.getByRole('button', { name: 'Побудувати твірну' }).click();
  await expect(page.locator('[data-helper]')).toHaveCount(3);
  await expect(page.locator('[data-helper]').last()).toContainText(/^Твірна /);
  // By a tap on the lower point on the model.
  await page.getByRole('button', { name: 'Твірна', exact: true }).click();
  const at = await page.locator(`svg.overlay circle.builder-point[data-point="${lower}"]`).boundingBox();
  if (at === null) throw new Error('no lower point drawn');
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator('[data-helper]')).toHaveCount(4);
  await expect(page.locator('[data-editor]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const [tool, build] of [
  ['Твірна', 'Побудувати твірну'],
  ['Діаметр основи', 'Побудувати діаметр'],
] as const) {
  test(`«Додати точку» from the ${tool === 'Твірна' ? 'generatrix' : 'diameter'}’s editor: made and chosen, or cancelled back`, async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page, 'Циліндр');
    await page.getByRole('button', { name: tool, exact: true }).click();
    // Cancelled: back in the same editor, nothing made.
    await page.getByRole('button', { name: 'Додати точку' }).click();
    await expect(page.getByRole('heading', { name: 'Точка на колі основи' })).toBeFocused();
    await expect(page.getByRole('button', { name: `До побудови «${tool}»` })).toBeVisible();
    await page.getByRole('button', { name: 'Скасувати' }).click();
    await expect(page.getByRole('heading', { name: tool })).toBeVisible();
    await expect(page.locator('[data-helper]')).toHaveCount(0);
    await expect(page.locator('#cylinder-builder-diameter-through')).toHaveValue('');
    // Made: back in the same editor, the new point chosen there; then built.
    await page.getByRole('button', { name: 'Додати точку' }).click();
    await circlePoint(page, 'Верхня', '90');
    await expect(page.getByRole('heading', { name: tool })).toBeVisible();
    const made = await page.locator('[data-helper]').first().getAttribute('data-helper');
    await expect(page.locator('#cylinder-builder-diameter-through')).toHaveValue(made as string);
    await page.getByRole('button', { name: build }).click();
    await expect(page.locator('[data-editor]')).toHaveCount(0);
    await expect(page.locator('[data-helper]')).toHaveCount(2);
    expect(errors).toEqual([]);
  });
}

/** Each ball knob's arm on screen: from its plane's centre to the knob. */
const arms = (page: Page) =>
  page.locator('g.handle').evaluateAll((groups) =>
    groups.map((group) => {
      const line = group.querySelector('line') as SVGLineElement;
      const knob = group.querySelector('circle') as SVGCircleElement;
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
      return {
        id: knob.dataset.handle as string,
        dx: (x2 as number) - (x1 as number),
        dy: (y2 as number) - (y1 as number),
        knob: [Number(knob.getAttribute('cx')), Number(knob.getAttribute('cy'))],
        end: [x2, y2],
      };
    }),
  );

test('the ball’s height knobs stand on the vertical through their planes, one and two planes, each dragged on its own', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Куля' });
  await openAllSections(page);
  await page.getByRole('button', { name: 'Додати переріз', exact: true }).click();
  await expect(bar(page).getByRole('button', { name: 'Готово' })).toBeVisible();
  await loaded(page);
  // The default camera looks a little from above: the vertical runs up the screen; the knob sits at its arm's end.
  const [single] = await arms(page);
  expect(single?.dy).toBeLessThan(-20);
  expect(Math.abs(single?.dx ?? 99)).toBeLessThan(Math.abs(single?.dy ?? 0) * 0.2);
  expect(single?.knob).toEqual(single?.end);
  const offset = page.getByLabel('Зміщення від центра', { exact: true });
  const drag = async (id: string, dy: number) => {
    const box = (await page.locator(`circle[data-handle="${id}"]`).boundingBox()) as { x: number; y: number };
    await page.mouse.move(box.x + 9, box.y + 9);
    await page.mouse.down();
    await page.mouse.move(box.x + 9, box.y + 9 + dy, { steps: 6 });
    await page.mouse.up();
  };
  await drag('move', -40);
  await expect.poll(async () => Number((await offset.inputValue()).replace(',', '.'))).toBeGreaterThan(5);
  // Two planes: the upper knob up from its plane, the lower one down from its own.
  await bar(page).getByRole('button', { name: 'Готово' }).click();
  await page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }).click();
  await bar(page).getByRole('button', { name: 'Обирати на моделі' }).click();
  const first = page.getByLabel('Перший переріз: зміщення від центра', { exact: true });
  const second = page.getByLabel('Другий переріз: зміщення від центра', { exact: true });
  await first.fill('30');
  await second.fill('-30');
  await expect.poll(async () => (await arms(page)).length).toBe(2);
  const both = await arms(page);
  const [up, down] = [both.find((arm) => arm.id === 'move'), both.find((arm) => arm.id === 'move-second')];
  expect(up?.dy).toBeLessThan(-20);
  expect(down?.dy).toBeGreaterThan(20);
  for (const arm of both) expect(arm.knob).toEqual(arm.end);
  await drag('move-second', 40);
  await expect.poll(async () => Number((await second.inputValue()).replace(',', '.'))).toBeLessThan(-35);
  await expect(first).toHaveValue('30');
  await drag('move', -40);
  await expect.poll(async () => Number((await first.inputValue()).replace(',', '.'))).toBeGreaterThan(35);
  expect(Number((await second.inputValue()).replace(',', '.'))).toBeLessThan(-35);
  expect(errors).toEqual([]);
});

test('two screens: «Додати переріз», the entry, «Обирати на моделі», «Готово», «← Параметри фігури» and an editor’s way back', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  const figure = page.getByRole('heading', { name: 'Параметри фігури' });
  const heightField = page.getByLabel('Висота AA₁', { exact: false }).first();
  const entry = page.getByRole('complementary').getByRole('button', { name: /^Переріз/ });
  // 1. Added: its screen at once, in the picking; the figure's fields no longer in the sidebar.
  await page.getByRole('button', { name: 'Додати переріз', exact: true }).click();
  await expect(bar(page).getByRole('button', { name: 'Готово' })).toBeVisible();
  await expect(figure).toBeHidden();
  await expect(heightField).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Переріз' })).toBeVisible();
  await loaded(page);
  // An unfinished construction, left by the editor's own way back: the section's overview, not the figure's screen.
  await page.getByRole('button', { name: 'Точка на ребрі', exact: true }).click();
  await page.getByRole('button', { name: 'До перерізу' }).click();
  await expect(page.locator('[data-draft]')).toBeVisible();
  await expect(bar(page)).toBeVisible();
  // 4. «Готово»: the picking ends, the screen stays, the view switches back.
  await bar(page).getByRole('button', { name: 'Готово' }).click();
  await expect(bar(page).getByRole('button', { name: 'Обирати на моделі' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Розсунути частини', exact: true })).toBeVisible();
  await expect(page.locator('svg.overlay')).toHaveCount(0);
  // 3. «Обирати на моделі»: the picking, on the same screen.
  await bar(page).getByRole('button', { name: 'Обирати на моделі' }).click();
  await expect(page.locator('svg.overlay')).toHaveCount(1);
  await expect(page.getByRole('checkbox', { name: 'Розсунути частини', exact: true })).toHaveCount(0);
  // 5. Back to the figure: the picking ended, the figure's screen alone, the section kept.
  await bar(page).getByRole('button', { name: 'Параметри фігури' }).click();
  await expect(figure).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('svg.overlay')).toHaveCount(0);
  await expect(page.locator('[data-draft]')).toBeHidden();
  await expect(entry).toContainText('один переріз');
  // The figure changed meanwhile: the section follows it.
  await heightField.fill('3');
  await loaded(page);
  // 2. The entry: the section's screen as it was, the draft too, the picking not started.
  await entry.click();
  await expect(bar(page).getByRole('button', { name: 'Обирати на моделі' })).toBeVisible();
  await expect(page.locator('[data-draft]')).toContainText('Незавершено: Точка на ребрі');
  await expect(page.locator('svg.overlay')).toHaveCount(0);
  await expect(heightField).toBeHidden();
  // Removed: its screen goes, the figure's parameters come back with the way to add one.
  await bar(page).getByRole('button', { name: 'Прибрати переріз' }).click();
  await expect(figure).toBeVisible();
  await expect(page.getByRole('button', { name: 'Додати переріз', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
