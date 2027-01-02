import { test, expect } from './fixtures.js';

const MINUTE = 60_000;
const HOME = 'https://x.com/home';
const SIGN_IN = 'https://x.com/i/oauth2/authorize?client_id=1';
const shows = (page, text) => expect(page.getByText(text)).toBeVisible();

const expectBlock = (app) =>
  expect
    .poll(async () => (await app.readState())?.block ?? null)
    .not.toBeNull();
const expectSession = (app) =>
  expect
    .poll(async () => (await app.readState())?.session ?? null)
    .not.toBeNull();

// Gives late events time to arrive, then waits for the background script to handle them.
async function settle(app) {
  await app.helper.waitForTimeout(500);
  await app.getView();
}

async function logInAndStart(app) {
  const page = await app.logIn();
  await expectSession(app);
  return page;
}

test('closing one of two tabs blocks the other', async ({ app }) => {
  const first = await logInAndStart(app);
  const second = await app.open(HOME);
  await first.close();
  await app.expectBlocked(second);
});

test('closing a window with two tabs makes one block', async ({
  app,
  fake,
}) => {
  const first = await logInAndStart(app);
  await app.open('https://x.com/explore');
  await settle(app);
  await app.helper.evaluate(async () => {
    const [a, b] = await chrome.tabs.query({ url: 'https://x.com/*' });
    const { id } = await chrome.windows.create({ tabId: a.id });
    await chrome.tabs.move(b.id, { windowId: id, index: -1 });
    await chrome.windows.remove(id);
  });
  await expect.poll(() => first.isClosed()).toBe(true);
  await expectBlock(app);
  const { until } = (await app.readState()).block;
  await app.helper.waitForTimeout(2_000);
  expect((await app.readState()).block.until).toBe(until);
  expect(fake.logouts).toHaveLength(1);
});

test('leaving in the same tab blocks', async ({ app }) => {
  const page = await logInAndStart(app);
  await app.open('https://other.test/', page);
  await expectBlock(app);
  await settle(app);
  await shows(page, 'Other site');
});

test('closing while logged out blocks', async ({ app }) => {
  const page = await logInAndStart(app);
  await app.clearCookies();
  await page.close();
  await expectBlock(app);
});

// On a Mac the browser keeps running with no windows, and then lists no cookie stores.
test('closing the last window deletes the cookies even if the logout fails', async ({
  app,
  fake,
}) => {
  fake.logoutMode = 'fail';
  const page = await logInAndStart(app);
  for (const other of app.context.pages())
    if (other !== page) await other.close();
  await page.close();
  await expect.poll(() => fake.logouts.length).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  await app.openHelper();
  expect((await app.readState()).block.loginEnded).toBe(true);
  expect(await app.cookies()).toEqual([]);
});

test('harmless moves do nothing', async ({ app }) => {
  const page = await logInAndStart(app);
  const expectNothing = async (what) => {
    await settle(app);
    const { block, session } = await app.readState();
    expect(block, what).toBeNull();
    expect(session, what).not.toBeNull();
  };
  await page.reload();
  await expectNothing('reload');
  await page.goto('https://x.com/explore');
  await expectNothing('another Twitter page');
  await page.goto('https://twitter.com/home');
  await expectNothing('twitter.com redirecting');
  const opened = app.context.waitForEvent('page');
  await page.getByText('New tab link').click();
  await shows(await opened, 'Other site');
  await expectNothing('a link in a new tab');
  await app.helper.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://x.com/*' });
    await chrome.windows.create({ tabId: tab.id });
  });
  await expectNothing('moving to a new window');
  await page.goto('https://x.com/i/flow/login');
  await page.goto(HOME);
  await expectNothing('logging in');
});

test('sign in with X does nothing', async ({ app }) => {
  const page = await app.open('https://other.test/');
  for (const url of [
    SIGN_IN,
    'https://x.com/i/flow/login',
    SIGN_IN,
    'https://other.test/',
  ]) {
    await page.goto(url);
    await settle(app);
    const state = await app.readState();
    expect(state?.block ?? null, url).toBeNull();
    expect(state?.session ?? null, url).toBeNull();
  }
});

test('browsing on from a sign-in page counts', async ({ app }) => {
  const page = await app.open(SIGN_IN);
  await settle(app);
  await app.open(HOME, page);
  await expectSession(app);
  await page.close();
  await expectBlock(app);
});

test('closing a popup does nothing', async ({ app }) => {
  const other = await app.open('https://other.test/');
  const opened = app.context.waitForEvent('page');
  await other.evaluate(
    () =>
      void window.open('https://x.com/intent/post', '', 'width=400,height=400'),
  );
  const popup = await opened;
  await shows(popup, 'Twitter /intent/post');
  await settle(app);
  await popup.close();
  await settle(app);
  expect((await app.readState())?.block ?? null).toBeNull();
});

test('a tab the browser put to sleep still counts', async ({ app }) => {
  await logInAndStart(app);
  await app.helper.bringToFront();
  await app.helper.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://x.com/*' });
    await chrome.tabs.discard(tab.id);
  });
  await settle(app);
  expect((await app.readState()).block).toBeNull();
  await app.helper.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://x.com/*' });
    await chrome.tabs.remove(tab.id);
  });
  await expectBlock(app);
});

test('installing with Twitter already open starts a session', async ({
  app,
}) => {
  await app.logIn();
  await settle(app);
  await app.helper.evaluate(async () => {
    await chrome.storage.session.clear();
    await chrome.storage.local.clear();
  });
  await app.getView();
  const { block, session } = await app.readState();
  expect(block).toBeNull();
  expect(session).not.toBeNull();
});

test('quitting with Twitter open', async ({ app, fake }) => {
  await logInAndStart(app);
  const { lastTickAt } = (await app.readState()).session;
  const closedAt = Date.now();
  await app.restart();
  await expectBlock(app);
  const from = (await app.readState()).block.until - 30 * MINUTE;
  const nearest = Math.min(
    Math.abs(from - lastTickAt),
    Math.abs(from - closedAt),
  );
  expect(nearest).toBeLessThan(2_000);
  await expect.poll(() => app.cookies()).toEqual([]);
  expect(fake.logouts).toHaveLength(1);
});

test('quitting long ago', async ({ app, fake }) => {
  await logInAndStart(app);
  await app.flushCookies();
  await app.helper.waitForTimeout(1_000);
  // Last, because any tab event updates lastTickAt.
  const { session } = await app.readState();
  await app.patchState({
    session: { ...session, lastTickAt: Date.now() - 60 * MINUTE },
  });
  await app.crash();
  await app.launch();

  // One logout request proves the login was still there at launch.
  await expect.poll(() => fake.logouts.length).toBe(1);
  await expect.poll(() => app.cookies()).toEqual([]);
  await expect.poll(async () => (await app.readState()).block).toBeNull();
  await shows(await app.open(HOME), 'Twitter home');
});

// The browser can stop the script after the block is saved but before the tab list is cleared.
test('a closed tab left in the list starts no session after the block', async ({
  app,
}) => {
  await app.startTestBlock(1_000);
  await app.helper.evaluate(() =>
    chrome.storage.session.set({ tabs: { 999999: 'twitter' } }),
  );
  await expect.poll(async () => (await app.readState()).block).toBeNull();
  await app.getView();
  expect((await app.readState()).session).toBeNull();
});
