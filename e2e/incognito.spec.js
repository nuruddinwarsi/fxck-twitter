import { test, expect } from './fixtures.js';

const HOME = 'https://x.com/home';

async function openIncognito(app, url) {
  const opened = app.context.waitForEvent('page');
  await app.helper.evaluate((url) => chrome.windows.create({ incognito: true, url }), url);
  return opened;
}

// The number of cookies in each store, normal and incognito.
const cookieCounts = (app) =>
  app.helper.evaluate(async () => {
    const stores = await chrome.cookies.getAllCookieStores();
    const lists = await Promise.all(stores.map(({ id }) => chrome.cookies.getAll({ storeId: id, partitionKey: {} })));
    return lists.map((list) => list.length);
  });

async function logInToBoth(app) {
  const normal = await app.logIn();
  const incognito = await openIncognito(app, HOME);
  await expect(incognito.getByText('Twitter home')).toBeVisible();
  const counts = await cookieCounts(app);
  expect(counts).toHaveLength(2);
  expect(Math.min(...counts)).toBeGreaterThan(0);
  return { normal, incognito };
}

test.beforeEach(({ app }) => app.allowIncognito());

test('closing a normal tab blocks and logs out incognito too', async ({ app }) => {
  const { normal, incognito } = await logInToBoth(app);
  await normal.close();
  await expect(incognito).toHaveURL('about:blank');
  await expect.poll(() => cookieCounts(app)).toEqual([0, 0]);
});

test('closing an incognito tab blocks the normal one', async ({ app }) => {
  const { normal, incognito } = await logInToBoth(app);
  await incognito.close();
  await expect(normal.getByText('Twitter is blocked')).toBeVisible();
});

test('incognito tabs go to a blank page during a block', async ({ app, fake }) => {
  await app.startTestBlock(60_000);
  fake.requests.length = 0;
  const incognito = await openIncognito(app, HOME);
  await expect(incognito).toHaveURL('about:blank');
  await app.open(HOME, incognito);
  await expect(incognito).toHaveURL('about:blank');
  expect(fake.requests).toEqual([]);
});
