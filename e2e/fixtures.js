import { test as base, chromium, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeTwitter } from './fake-twitter.js';

const EXTENSION = join(import.meta.dirname, '..');
const DOMAINS = ['x.com', 'twitter.com'];

export { expect };

export const test = base.extend({
  fake: async ({}, use) => {
    const fake = await startFakeTwitter();
    await use(fake);
    await fake.close();
  },

  // `app.context` changes after a restart, so read it from `app` each time.
  app: async ({ fake }, use) => {
    const profile = await mkdtemp(join(tmpdir(), 'fxck-twitter-'));
    const app = new App(profile, fake);
    await app.launch();
    await use(app);
    await app.context.close();
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  },
});

class App {
  constructor(profile, fake) {
    this.profile = profile;
    this.fake = fake;
  }

  async launch() {
    const local = `127.0.0.1:${this.fake.port}`;
    const hosts = [
      'x.com',
      '*.x.com',
      'twitter.com',
      '*.twitter.com',
      'other.test',
    ];
    this.context = await chromium.launchPersistentContext(this.profile, {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${EXTENSION}`,
        `--load-extension=${EXTENSION}`,
        '--ignore-certificate-errors',
        `--host-resolver-rules=${hosts.map((h) => `MAP ${h} ${local}`).join(', ')}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
      ],
    });
    const worker =
      this.context.serviceWorkers()[0] ??
      (await this.context.waitForEvent('serviceworker'));
    this.extensionId = new URL(worker.url()).host;
    await this.openHelper();
  }

  // State is read and written from an extension page, because Playwright can
  // lose track of a restarted background script.
  async openHelper() {
    this.helper = await this.context.newPage();
    await this.helper.goto(
      `chrome-extension://${this.extensionId}/src/blocked.html`,
    );
  }

  async restart() {
    await this.context.close();
    await this.launch();
  }

  // Changing this setting reloads the extension, which closes its pages.
  async allowIncognito() {
    const extensions = await this.context.newPage();
    await extensions.goto('chrome://extensions');
    await extensions.evaluate(async (extensionId) => {
      // Without developer mode, the reload leaves an unpacked extension turned off.
      await chrome.developerPrivate.updateProfileConfiguration({
        inDeveloperMode: true,
      });
      await chrome.developerPrivate.updateExtensionConfiguration({
        extensionId,
        incognitoAccess: true,
      });
    }, this.extensionId);
    await expect(async () => {
      await this.openHelper();
      expect((await this.getView()).incognitoAllowed).toBe(true);
    }).toPass();
    await extensions.close();
  }

  // Kills the browser, so the extension can't react to its tabs closing.
  async crash() {
    const closed = this.context.waitForEvent('close');
    execFileSync('pkill', ['-9', '-f', `user-data-dir=${this.profile}`]);
    await closed;
  }

  // The browser writes cookies to disk after 30 seconds or 512 changes.
  flushCookies() {
    const filler = Array.from({ length: 600 }, (_, i) => ({
      name: `c${i}`,
      value: '1',
      domain: 'other.test',
      path: '/',
      expires: Date.now() / 1000 + 3600,
    }));
    return this.context.addCookies(filler);
  }

  // What the browser does to an idle background script.
  async stopBackgroundScript() {
    const cdp = await this.context.newCDPSession(this.helper);
    const stopped = new Promise((resolve) => {
      cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
        if (
          versions.some(
            (v) =>
              v.scriptURL.endsWith('/src/background.js') &&
              v.runningStatus === 'stopped',
          )
        )
          resolve();
      });
    });
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await stopped;
    await cdp.detach();
  }

  readState() {
    return this.helper.evaluate(
      async () => (await chrome.storage.local.get('state')).state ?? null,
    );
  }

  // The background script saves state on every tab event, so let it finish first.
  async patchState(partial) {
    await this.getView();
    return this.helper.evaluate(async (patch) => {
      const { state } = await chrome.storage.local.get('state');
      await chrome.storage.local.set({ state: { ...state, ...patch } });
    }, partial);
  }

  getView() {
    return this.helper.evaluate(() =>
      chrome.runtime.sendMessage({ type: 'getView' }),
    );
  }

  async startTestBlock(ms) {
    // Repeated if a late tab event overwrote it.
    await expect(async () => {
      await this.patchState({
        session: null,
        block: { until: Date.now() + ms, loginEnded: false },
      });
      expect((await this.getView()).blockedUntil).not.toBeNull();
    }).toPass();
  }

  // The extension unloads a Twitter tab before redirecting it. The tab stays,
  // but Playwright reports a closed page and a new one.
  currentPage(page) {
    return page.isClosed()
      ? this.context
          .pages()
          .filter((p) => p !== this.helper)
          .at(-1)
      : page;
  }

  async expectBlocked(page) {
    await expect(async () => {
      await expect(
        this.currentPage(page).getByText('Twitter is blocked'),
      ).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    return this.currentPage(page);
  }

  cookies() {
    return this.helper.evaluate(async (domains) => {
      const lists = await Promise.all(
        domains.map((domain) =>
          chrome.cookies.getAll({ domain, partitionKey: {} }),
        ),
      );
      return lists.flat().map((cookie) => `${cookie.domain} ${cookie.name}`);
    }, DOMAINS);
  }

  clearCookies() {
    return this.context.clearCookies();
  }

  // Navigating can be cut short by the extension's own redirect.
  async open(url, page) {
    page ??= await this.context.newPage();
    await page.goto(url).catch(() => {});
    return page;
  }

  // Leaves a logged-in /home open, with cookies on both domains.
  async logIn() {
    const page = await this.open('https://twitter.com/');
    await expect(page.getByText('Twitter home')).toBeVisible();
    await expect
      .poll(() =>
        this.helper.evaluate(
          async () =>
            'authorization' in
            (await chrome.storage.local.get('authorization')),
        ),
      )
      .toBe(true);
    return page;
  }
}
