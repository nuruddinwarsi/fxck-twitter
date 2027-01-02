import { test, expect } from './fixtures.js';

const HOME = 'https://x.com/home';
const shows = (page, text) => expect(page.getByText(text)).toBeVisible();
const badge = (app) => app.helper.evaluate(() => chrome.action.getBadgeText({}));

// Leaves Twitter open behind the helper page, with a 1-minute session that has used no time.
async function startShortSession(app) {
  const page = await app.logIn();
  await app.helper.bringToFront();
  await app.helper.waitForTimeout(500);
  await app.getView();
  const { session } = await app.readState();
  await app.patchState({ session: { ...session, viewMinutes: 1, usedMs: 0, viewing: false } });
  return page;
}

async function secondsUntilBlock(app) {
  const started = Date.now();
  await expect.poll(async () => (await app.readState()).block, { timeout: 95_000 }).not.toBeNull();
  return (Date.now() - started) / 1000;
}

test('blocks when viewing time runs out', async ({ app }) => {
  test.setTimeout(130_000);
  const page = await startShortSession(app);
  await page.bringToFront();
  const seconds = await secondsUntilBlock(app);
  expect(seconds).toBeGreaterThan(55);
  expect(seconds).toBeLessThan(90);
  await shows(page, 'Twitter is blocked');
});

test('background tabs use no time', async ({ app }) => {
  test.setTimeout(130_000);
  await startShortSession(app);
  const other = await app.open('https://other.test/');
  await other.bringToFront();
  await app.helper.waitForTimeout(65_000);
  const { block, session } = await app.readState();
  expect(block).toBeNull();
  expect(session.usedMs).toBeLessThan(2_000);
  expect(session.viewing).toBe(false);
});

test('switching away saves the time used', async ({ app }) => {
  const page = await startShortSession(app);
  await page.bringToFront();
  await app.helper.waitForTimeout(5_000);
  await app.helper.bringToFront();
  await expect.poll(async () => (await app.readState()).session.viewing).toBe(false);
  const { usedMs } = (await app.readState()).session;
  expect(usedMs).toBeGreaterThan(4_000);
  expect(usedMs).toBeLessThan(7_000);
});

test('icon shows minutes left', async ({ app }) => {
  expect(await badge(app)).toBe('');
  const page = await app.logIn();
  await expect.poll(() => badge(app)).toBe('15');
  await page.close();
  await expect.poll(() => badge(app)).toBe('');
});

test('survives a stopped background script', async ({ app }) => {
  test.setTimeout(130_000);
  const page = await startShortSession(app);
  await page.bringToFront();
  await app.helper.waitForTimeout(10_000);
  await app.stopBackgroundScript();
  expect(await secondsUntilBlock(app)).toBeLessThan(80);
  await shows(page, 'Twitter is blocked');

  await app.stopBackgroundScript();
  await shows(await app.open(HOME), 'Twitter is blocked');
});
