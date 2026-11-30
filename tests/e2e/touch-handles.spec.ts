import { type CDPSession, devices, expect, type Page, test } from '@playwright/test';
import { openAllSections, shapeSelect, startBuilder } from './helpers.ts';

// A phone in Chromium's mobile emulation: touch input only, the page scrolling in one column under the preview.
const { defaultBrowserType: _browser, ...phone } = devices['Pixel 7'];
test.use(phone);

type Point = { x: number; y: number };

/** The page's scroll, the camera's orbit and a handle's model position: what a touch may move. */
const state = (page: Page, handle: string) =>
  page.evaluate((id) => {
    const viewer = document.querySelector('model-viewer') as unknown as { getCameraOrbit(): { theta: number; phi: number } };
    const { theta, phi } = viewer.getCameraOrbit();
    return {
      scrollY: window.scrollY,
      theta,
      phi,
      position: document.querySelector(`circle[data-handle="${id}"]`)?.getAttribute('data-position') ?? undefined,
    };
  }, handle);

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', at?: Point) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x: at.x, y: at.y }] });

async function knobCentre(page: Page, handle: string): Promise<Point> {
  const knob = page.locator(`circle[data-handle="${handle}"]`);
  await expect(knob).toBeVisible({ timeout: 20_000 });
  await knob.scrollIntoViewIfNeeded();
  const box = (await knob.boundingBox()) as { x: number; y: number; width: number; height: number };
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Slow moves of a finger by (dx, dy) each, with a long hold halfway, as a person adjusting a handle does. */
async function slowly(page: Page, cdp: CDPSession, from: Point, moves: number, dx: number, dy: number): Promise<Point> {
  let at = from;
  for (let index = 0; index < moves; index += 1) {
    at = { x: at.x + dx, y: at.y + dy };
    if (index === Math.floor(moves / 2)) await page.waitForTimeout(700);
    await touch(cdp, 'touchMove', at);
    await page.waitForTimeout(16);
  }
  return at;
}

async function open(page: Page, solid: string) {
  await page.goto('/');
  await shapeSelect(page).selectOption({ label: solid });
  await openAllSections(page);
  await startBuilder(page);
}

for (const [solid, handle] of [
  ['Куб', 'move'],
  ['Куб', 'tilt'],
  ['Куб', 'turn'],
  ['Куля', 'move'],
] as const) {
  test(`${solid}: a finger on the «${handle}» handle drags it to the end, beyond its target and back, never scrolling or turning`, async ({
    page,
  }) => {
    await open(page, solid);
    const cdp = await page.context().newCDPSession(page);
    const centre = await knobCentre(page, handle);
    const before = await state(page, handle);
    // Off the drawn knob, within the finger's target.
    const start = { x: centre.x + 14, y: centre.y + 3 };
    await touch(cdp, 'touchStart', start);
    const down = await slowly(page, cdp, start, 30, 0.3, 2.5);
    const away = await state(page, handle);
    // Far beyond the target, the other way, after the hold.
    await slowly(page, cdp, down, 50, -0.3, -2.5);
    const back = await state(page, handle);
    await touch(cdp, 'touchEnd');
    for (const now of [away, back]) {
      expect(now.scrollY).toBe(before.scrollY);
      expect(now.theta).toBe(before.theta);
      expect(now.phi).toBe(before.phi);
    }
    expect(away.position).not.toBe(before.position);
    expect(back.position).not.toBe(away.position);
    // Released: the next finger on the model turns the camera again, and one on the sidebar scrolls the page.
    const viewer = page.locator('model-viewer');
    const box = (await viewer.boundingBox()) as { x: number; y: number; width: number; height: number };
    const corner = { x: box.x + 30, y: box.y + box.height - 30 };
    await touch(cdp, 'touchStart', corner);
    await slowly(page, cdp, corner, 12, 6, 0);
    await touch(cdp, 'touchEnd');
    await expect.poll(async () => (await state(page, handle)).theta).not.toBe(before.theta);
    const panel = page.getByRole('complementary', { name: 'Налаштування моделі' });
    const side = (await panel.boundingBox()) as { x: number; y: number; width: number; height: number };
    const scrollFrom = { x: side.x + side.width / 2, y: Math.min(side.y + 200, 700) };
    const scrolled = await state(page, handle);
    await touch(cdp, 'touchStart', scrollFrom);
    await slowly(page, cdp, scrollFrom, 12, 0, -10);
    await touch(cdp, 'touchEnd');
    await expect.poll(async () => (await state(page, handle)).scrollY).toBeGreaterThan(scrolled.scrollY);
  });
}

test('an interrupted touch ends the drag: the handle stops, and nothing stays held', async ({ page }) => {
  await open(page, 'Куб');
  const cdp = await page.context().newCDPSession(page);
  const centre = await knobCentre(page, 'move');
  await touch(cdp, 'touchStart', centre);
  const at = await slowly(page, cdp, centre, 10, 0, 2.5);
  await touch(cdp, 'touchCancel');
  const stopped = await state(page, 'move');
  // Moves after the cancellation belong to no drag.
  await touch(cdp, 'touchStart', { x: at.x + 200, y: at.y });
  await touch(cdp, 'touchEnd');
  expect((await state(page, 'move')).position).toBe(stopped.position);
  // A new press on the knob drags it again.
  const again = await knobCentre(page, 'move');
  await touch(cdp, 'touchStart', again);
  await slowly(page, cdp, again, 10, 0, -2.5);
  await touch(cdp, 'touchEnd');
  expect((await state(page, 'move')).position).not.toBe(stopped.position);
});
