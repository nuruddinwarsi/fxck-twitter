import { test, expect } from './fixtures.js';

const shows = (page, text) => expect(page.getByText(text)).toBeVisible();
const HOME = 'https://x.com/home';

test('blocks every way in', async ({ app }) => {
  const twitter = await app.logIn();
  await app.startTestBlock(60_000);
  const page = await app.expectBlocked(twitter);

  await app.expectBlocked(await app.open(HOME));
  await app.expectBlocked(await app.open('https://twitter.com/'));

  const other = await app.open('https://other.test/');
  await other.getByText('Twitter link').click();
  await app.expectBlocked(other);

  await page.goBack().catch(() => {});
  await app.expectBlocked(page);
});

test("blocks pages from Twitter's service worker", async ({ app }) => {
  await app.logIn();
  const page = await app.open('https://x.com/register-sw');
  await expect(page).toHaveTitle('ready');
  await app.open(HOME, page);
  await shows(page, 'Cached Twitter');

  await app.startTestBlock(60_000);
  await app.expectBlocked(page);
  await app.expectBlocked(await app.open(HOME));
});

test('a "Leave site?" prompt can not keep Twitter open', async ({ app }) => {
  const page = await app.logIn();
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {})); // "Cancel" stays on the page
  await page.evaluate(() =>
    window.addEventListener('beforeunload', (e) => e.preventDefault()),
  );
  await page.getByText('Twitter home').click(); // the browser only asks after a click
  await app.startTestBlock(60_000);
  const twitterTabs = () =>
    app.helper.evaluate(
      async () => (await chrome.tabs.query({ url: 'https://x.com/*' })).length,
    );
  await expect.poll(twitterTabs).toBe(0);
});

test('deletes all cookies and confirms the logout', async ({ app, fake }) => {
  await app.logIn();
  expect((await app.cookies()).sort()).toEqual([
    '.twitter.com guest_id',
    '.x.com auth_token',
    '.x.com ct0',
    'x.com embedded',
  ]);

  await app.startTestBlock(60_000);
  expect(fake.logouts).toHaveLength(1);
  expect(fake.logouts[0].csrf).toBe(fake.ct0);
  expect(fake.logouts[0].authorization).toBe('Bearer fake');
  expect(fake.logouts[0].cookie).toContain('auth_token=');
  expect(await app.cookies()).toEqual([]);
  expect((await app.readState()).lastLogout.confirmed).toBe(true);
});

for (const mode of ['fail', 'hang']) {
  test(`a logout that answers "${mode}" still deletes cookies`, async ({
    app,
    fake,
  }) => {
    await app.logIn();
    fake.logoutMode = mode;
    const started = Date.now();
    await app.startTestBlock(60_000);
    expect(await app.cookies()).toEqual([]);
    expect(Date.now() - started).toBeLessThan(8_000);
    expect(fake.logouts).toHaveLength(1);

    const state = await app.readState();
    expect(state.block).not.toBeNull();
    expect(state.lastLogout.confirmed).toBe(false);
    await app.expectBlocked(await app.open(HOME));
  });
}

test('no captured authorization', async ({ app, fake }) => {
  await app.logIn();
  await app.helper.evaluate(() => chrome.storage.local.remove('authorization'));
  await app.startTestBlock(60_000);
  expect(fake.logouts).toHaveLength(0);
  expect(await app.cookies()).toEqual([]);
  expect((await app.readState()).lastLogout.confirmed).toBe(false);
});

test('already logged out', async ({ app, fake }) => {
  const page = await app.logIn();
  await app.clearCookies();
  const lastLogout = { at: 1, confirmed: true };
  await app.patchState({ lastLogout });
  await app.startTestBlock(60_000);
  await app.expectBlocked(page);
  expect(fake.logouts).toHaveLength(0);
  expect((await app.readState()).lastLogout).toEqual(lastLogout);
});

test('survives a restart', async ({ app }) => {
  await app.logIn();
  await app.startTestBlock(60_000);
  const { until } = (await app.readState()).block;
  await app.restart();
  await app.expectBlocked(await app.open(HOME));
  expect((await app.readState()).block.until).toBe(until);
});

test('ends on time', async ({ app, fake }) => {
  const twitter = await app.logIn();
  await app.startTestBlock(3_000);
  const page = await app.expectBlocked(twitter);
  await expect(
    page.getByText('The block is over. You can open Twitter again.'),
  ).toBeVisible({ timeout: 5_000 });

  fake.requests.length = 0;
  await shows(await app.open(HOME), 'Twitter home');
  expect(
    fake.requests.find((r) => r.host === 'x.com' && r.pathname === '/home')
      .cookie,
  ).toBe('');
});

test('countdown page', async ({ app }) => {
  const twitter = await app.logIn();
  await app.startTestBlock(60_000);
  const page = await app.expectBlocked(twitter);
  await shows(page, /^\d+:\d\d$/);
  await shows(page, /You can log in again at \d/);
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('link')).toHaveCount(0);
});
