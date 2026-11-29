import { expect, type Page, test } from '@playwright/test';
import {
  builderCondition,
  builderExport,
  collectErrors,
  openAllSections,
  openSectionScreen,
  sectionStatus,
  selectSolid,
  shapeSelect,
  shown,
  startBuilder,
} from './helpers.ts';

const entry = (page: Page, label: string) => shown(page, page.getByLabel(label, { exact: true }));
const plateSwitch = (page: Page) => page.getByRole('checkbox', { name: 'Січна пластина', exact: true });
const done = (page: Page) => page.getByRole('button', { name: 'Готово', exact: true });

test('a cube’s inclined section takes the plate after «Готово», hides it while built on the model, and exports it', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await selectSolid(page, 'Куб');
  await openAllSections(page);
  await startBuilder(page);
  // While the section is built on the model, neither the switch nor the separation shows.
  await expect(plateSwitch(page)).toHaveCount(0);
  await builderCondition(page, 's:A-B', 'Містить відрізок');
  await (await entry(page, 'Кут до площини основи')).fill('35');
  await (await shown(page, done(page))).click();
  await (await shown(page, plateSwitch(page))).check();
  await expect(await entry(page, 'Товщина пластини, мм')).toHaveValue('1,6');
  await expect(await entry(page, 'Виступ за межі фігури, мм')).toHaveValue('10');
  await (await entry(page, 'Товщина пластини, мм')).fill('2');
  await expect(sectionStatus(page)).toContainText('з пластиною');
  const plated = await builderExport(page);
  expect(plated.fileName).toBe('cuboid-inclined-section-plate.3mf');
  expect(plated.names).toEqual(['cuboid-part-1', 'cuboid-part-2', 'cuboid-section-plate']);
  expect(plated.section).toMatchObject({ type: 'inclined', inclinationDeg: 35, plate: { thicknessMm: 2, marginMm: 10 } });
  expect(plated.settings.sectionPlate.outlineShape).toBeDefined();
  // Back on the model the saved switch stays on, unseen; «Готово» brings it back as it was.
  await (await shown(page, page.getByRole('button', { name: 'Обирати на моделі', exact: true }))).click();
  await expect(plateSwitch(page)).toHaveCount(0);
  await expect(page.getByLabel('Товщина пластини, мм', { exact: true })).toHaveCount(0);
  await (await shown(page, done(page))).click();
  await expect(await shown(page, plateSwitch(page))).toBeChecked();
  await expect(await entry(page, 'Товщина пластини, мм')).toHaveValue('2');
  // The parts apart and together keep the plate; the separation changes the preview only.
  const separated = await shown(page, page.getByRole('checkbox', { name: 'Розсунути частини', exact: true }));
  await separated.uncheck();
  expect((await builderExport(page)).names).toEqual(plated.names);
  await separated.check();
  // Off, the section is the plain one again.
  await (await shown(page, plateSwitch(page))).uncheck();
  expect((await builderExport(page)).names).toEqual(['cuboid-part-1', 'cuboid-part-2']);
  expect(errors).toEqual([]);
});

test('an oblique prism’s two parallel sections carry a plate each, which follow a moved plane', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Призма' });
  await openAllSections(page);
  await (await entry(page, 'Зміщення X')).fill('0,4');
  await startBuilder(page);
  await (await entry(page, 'Кут до площини основи')).fill('25');
  await (await shown(page, page.getByRole('button', { name: 'Додати паралельний переріз', exact: true }))).click();
  await (await shown(page, done(page))).click();
  await (await shown(page, plateSwitch(page))).check();
  await expect(sectionStatus(page)).toContainText('два перерізи з пластинами');
  const two = await builderExport(page);
  expect(two.fileName).toMatch(/-two-inclined-sections-plates\.3mf$/);
  expect(two.names.map((name) => name.replace(/^prism-\d-sided-/, ''))).toEqual([
    'part-1',
    'middle-part',
    'part-2',
    'section-plate-1',
    'section-plate-2',
  ]);
  expect(two.settings.sectionPlate.atUpperPlane).toBeDefined();
  // Another position: both plates are rebuilt on the new planes.
  await openSectionScreen(page);
  await (await entry(page, 'Другий переріз: положення')).fill('80');
  const moved = await builderExport(page);
  expect(moved.section.secondPositionPercent).toBe(80);
  expect(moved.names).toHaveLength(5);
  expect(moved.volumes[1]).toBeGreaterThan(two.volumes[1] as number);
  expect(errors).toEqual([]);
});

test('a pyramid’s inclined section through its base takes a plate cut off at the base', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: 'Піраміда' });
  await openAllSections(page);
  await startBuilder(page);
  await (await entry(page, 'Кут до площини основи')).fill('50');
  await (await entry(page, 'Положення')).fill('30');
  await (await shown(page, done(page))).click();
  await (await shown(page, plateSwitch(page))).check();
  await expect(page.locator('#pyramid-plate-clipped')).toHaveText('Знизу пластина обрізається по рівню основи фігури.');
  const plated = await builderExport(page);
  expect(plated.names.at(-1)).toMatch(/-section-plate$/);
  expect(plated.names).toHaveLength(3);
  expect(errors).toEqual([]);
});
