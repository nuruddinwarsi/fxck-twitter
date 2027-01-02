import { test, expect } from './fixtures.js';

const shows = (page, text) => expect(page.getByText(text)).toBeVisible();
const viewing = (page) => page.getByLabel('Viewing time');
const block = (page) => page.getByLabel('Block length');
const save = (page) => page.getByRole('button', { name: 'Save' });
const openSettings = (app) =>
  app.open(`chrome-extension://${app.extensionId}/src/settings.html`);

test('shows defaults and saves', async ({ app }) => {
  const page = await openSettings(app);
  await expect(viewing(page)).toHaveValue('15');
  await expect(block(page)).toHaveValue('30');
  await viewing(page).fill('20');
  await block(page).fill('60');
  await save(page).click();
  await shows(page, 'Saved');
  await page.reload();
  await expect(viewing(page)).toHaveValue('20');
  await expect(block(page)).toHaveValue('60');
});

test('rejects bad numbers', async ({ app }) => {
  const page = await openSettings(app);
  await expect(viewing(page)).toHaveValue('15');
  for (const bad of ['', '0', '1.5', '181']) {
    await viewing(page).fill('20');
    await save(page).click();
    await shows(page, 'Saved');
    await viewing(page).fill(bad);
    await save(page).click();
    await shows(page, 'Viewing time must be a whole number from 1 to 180.');
    expect((await app.readState()).settings.viewMinutes, bad).toBe(20);
  }
  await viewing(page).fill('20');
  await block(page).fill('1441');
  await save(page).click();
  await shows(page, 'Block length must be a whole number from 1 to 1440.');
});

test('locked during a block', async ({ app }) => {
  await app.startTestBlock(60_000);
  const page = await openSettings(app);
  await shows(page, 'Settings are locked during a block.');
  for (const control of [viewing(page), block(page), save(page)])
    await expect(control).toBeDisabled();
  const answer = await app.helper.evaluate(() =>
    chrome.runtime.sendMessage({
      type: 'saveSettings',
      settings: { viewMinutes: 20, blockMinutes: 60 },
    }),
  );
  expect(answer.error).toBeTruthy();
  expect((await app.getView()).settings).toEqual({
    viewMinutes: 15,
    blockMinutes: 30,
  });
});

test('unlocks when the block ends', async ({ app }) => {
  await app.startTestBlock(3_000);
  const page = await openSettings(app);
  await expect(save(page)).toBeDisabled();
  await expect(save(page)).toBeEnabled();
});

test('changes wait for the next session', async ({ app }) => {
  await app.logIn();
  await expect
    .poll(async () => (await app.readState())?.session ?? null)
    .not.toBeNull();
  const page = await openSettings(app);
  await viewing(page).fill('20');
  await save(page).click();
  await shows(page, 'Applies from your next session');
  const { settings, session } = await app.readState();
  expect(settings.viewMinutes).toBe(20);
  expect(session.viewMinutes).toBe(15);
});

test('shows the last logout', async ({ app }) => {
  const page = await openSettings(app);
  await expect(viewing(page)).toHaveValue('15');
  await expect(page.getByText(/logout|logged out/i)).toHaveCount(0);
  await app.patchState({ lastLogout: { at: 1, confirmed: true } });
  await page.reload();
  await shows(page, 'Twitter confirmed the logout');
  await app.patchState({ lastLogout: { at: 1, confirmed: false } });
  await page.reload();
  await shows(page, 'Logged out of this browser only');
});

test('explains incognito', async ({ app }) => {
  expect((await app.getView()).incognitoAllowed).toBe(false);
  const page = await openSettings(app);
  await shows(page, /Allow in Incognito.*Allow in Private/);
  await shows(page, /This logs you out and starts a block if Twitter is open/);
});

test('opens from the icon', async ({ app }) => {
  const opened = app.context.waitForEvent('page');
  await app.context
    .serviceWorkers()[0]
    .evaluate(() => chrome.action.onClicked.dispatch({}));
  await expect(await opened).toHaveURL(/\/src\/settings\.html$/);
});
