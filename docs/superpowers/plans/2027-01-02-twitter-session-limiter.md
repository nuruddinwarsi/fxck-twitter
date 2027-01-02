# Twitter Session Limiter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chromium extension that logs the owner out of Twitter and blocks it for a while, when their viewing time runs out or when they close or leave a Twitter tab.

**Architecture:** `src/rules.js` holds all decisions as pure functions over one saved state object. `src/background.js` turns browser events into state changes, one at a time, then calls `reconcile()`, which makes the browser match the saved state and is safe to repeat. Pages only send the background script messages.

**Tech Stack:** Manifest V3, plain JavaScript ES modules, `node:test`, `@playwright/test`.

**Spec:** `docs/superpowers/specs/2027-01-02-twitter-session-limiter-design.md`

## Global Constraints

- No build step and no runtime dependencies. `@playwright/test` is the only development dependency.
- Must work in Chrome and Brave. `minimum_chrome_version` is `120`.
- Twitter means `x.com`, `twitter.com` and all their subdomains.
- Defaults: 15 minutes viewing, 30 minutes block. Allowed: whole numbers, 1 to 180 and 1 to 1440.
- All state lives in `chrome.storage`. No state in variables, and no `setTimeout` or `setInterval` in the background script.
- Event listeners are registered synchronously at the top level of `src/background.js`.
- Never log or print a cookie value or the `authorization` header.
- Don't ask for the `tabs` permission.
- Commits: one imperative summary line, a blank line, then a short paragraph. No AI attribution.
- Ignore `SPEC.md` in the repo root. It has been replaced.

## Review Focus

Each has a test in the task named.

1. A window with two Twitter tabs is closed: one block, and the second close doesn't move its end time (Task 4).
2. The computer sleeps for hours with Twitter in front: at most 60 seconds are added (Task 2).
3. A trigger fires before the `authorization` value was ever captured: cookies are still deleted and the block holds (Task 3).
4. A trigger fires while already logged out: the block starts, and the last logout result isn't overwritten (Task 3).
5. A block longer than an hour: the countdown reads `1:30:00`, not `90:00` (Task 2).

## Files

| File                                                      | Responsibility                            |
| --------------------------------------------------------- | ----------------------------------------- |
| `manifest.json`                                           | Permissions and entry points              |
| `src/rules.js`                                            | Pure decisions. No `chrome.*`             |
| `src/logout.js`                                           | The logout request and cookie deletion    |
| `src/background.js`                                       | Events, queue, saved state, `reconcile()` |
| `src/blocked.html`, `src/blocked.js`                      | Countdown page                            |
| `src/settings.html`, `src/settings.js`                    | Settings page                             |
| `test/rules.test.js`                                      | Unit tests                                |
| `e2e/fake-twitter.js`, `e2e/fixtures.js`, `e2e/*.spec.js` | Browser tests                             |

## Saved state

`chrome.storage.local`, key `state`. All times are epoch milliseconds.

```js
{
  settings: { viewMinutes: 15, blockMinutes: 30 },
  session: null, // or { viewMinutes, blockMinutes, usedMs, lastTickAt, viewing }
  block: null,   // or { until, loginEnded }
  lastLogout: null // or { at, confirmed }
}
```

- A session copies the settings when it starts. That is what makes later changes wait for the next session.
- `chrome.storage.local`, key `authorization`: the value captured from Twitter's own requests.
- `chrome.storage.session`, key `tabs`: `{ [tabId]: 'twitter' | 'signin' }`. The browser clears this on restart and on extension reload, so **if it's missing, the last session was interrupted**.

---

### Task 1: Prove the logout request on real Twitter

Needs the owner: they log in, and the login is ended. **If this fails, stop and ask them. Don't start Task 2.**

**Files:**

- Create (outside the repo, throwaway): `/tmp/logout-check/manifest.json`, `/tmp/logout-check/background.js`
- Modify: the spec's "The logout request" section

**Interfaces:**

- Produces, recorded in the spec: the request's address, method, body and header names, and whether the `Origin` header must be rewritten. Task 3 uses these.

- [ ] **Step 1: Record the real request.** The owner logs in to Twitter in a new, separate Chrome profile, opens DevTools > Network with "Preserve log" on, and clicks Twitter's own "Log out". Write down the address, method, body and header **names** only.

- [ ] **Step 2: Build the throwaway extension.** Permissions: `cookies`, `storage`, `webRequest`, `declarativeNetRequestWithHostAccess`; hosts `*://*.x.com/*`, `*://*.twitter.com/*`. It saves the `authorization` header seen by `webRequest.onBeforeSendHeaders`. Clicking its icon sends the recorded request with that header, `x-csrf-token` set to the `ct0` cookie, and `credentials: 'include'`. It logs the response status only.

- [ ] **Step 3: Test it.** The owner logs in again, closes every Twitter tab, then clicks the icon.
      Expected: a 2xx status, and the session is gone from **Settings > Security and account access > Apps and sessions**, checked from another logged-in device or browser.

- [ ] **Step 4: If Twitter rejects it, rewrite the origin.** Add a session rule that sets `Origin` to `https://x.com`, for that address only, with `tabIds: [-1]`. Repeat Step 3.

- [ ] **Step 5: Record the result and commit.** In the spec, replace "Believed, **not verified**" with what was verified, including the date and whether Step 4 was needed. Delete `/tmp/logout-check`.

```bash
git add docs && git commit -m "Record the verified logout request" -m "The request was checked against real Twitter before building on it, because it is undocumented."
```

---

### Task 2: Rules

**Files:**

- Create: `package.json`, `src/rules.js`
- Test: `test/rules.test.js`

**Interfaces:**

- Produces, all exported from `src/rules.js`. None change their arguments:
  - `initialState(): State`
  - `isTwitterUrl(url: string | undefined): boolean`
  - `nextTabKind(previous: 'twitter' | 'signin' | null, url: string | undefined, isPopup: boolean): 'twitter' | 'signin' | null`
  - `startSession(state, now: number): State`
  - `tick(state, now: number, viewing: boolean): State`
  - `remainingMs(session): number`
  - `startBlock(state, from: number): State`
  - `saveSettings(state, input: { viewMinutes, blockMinutes }): { state: State, error: string | null }`
  - `badgeText(state): string`
  - `formatCountdown(ms: number): string`

- [ ] **Step 1: Create `package.json`** with `"private": true`, `"type": "module"`, and scripts `"test": "node --test"` and `"e2e": "playwright test"`.

- [ ] **Step 2: Write the failing tests**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as rules from '../src/rules.js';

const MIN = 60_000;
const running = () => rules.startSession(rules.initialState(), 0);

test('matches Twitter hosts only', () => {
  for (const url of [
    'https://x.com/home',
    'https://twitter.com/',
    'https://pro.x.com/',
  ])
    assert.equal(rules.isTwitterUrl(url), true, url);
  for (const url of [
    'https://notx.com/',
    'https://x.com.evil.com/',
    'https://a.com/?u=x.com',
    'about:blank',
    undefined,
  ])
    assert.equal(rules.isTwitterUrl(url), false, String(url));
});

test('classifies tabs', () => {
  const signIn = 'https://x.com/i/oauth2/authorize?client_id=1';
  const login = 'https://x.com/i/flow/login';
  const home = 'https://x.com/home';
  assert.equal(rules.nextTabKind(null, home, false), 'twitter');
  assert.equal(rules.nextTabKind(null, home, true), null); // popup
  assert.equal(rules.nextTabKind(null, signIn, false), 'signin');
  assert.equal(
    rules.nextTabKind(
      null,
      'https://api.x.com/oauth/authenticate?oauth_token=1',
      false,
    ),
    'signin',
  );
  assert.equal(
    rules.nextTabKind(
      null,
      'https://api.twitter.com/oauth/authorize?oauth_token=1',
      false,
    ),
    'signin',
  );
  assert.equal(rules.nextTabKind('signin', login, false), 'signin');
  assert.equal(rules.nextTabKind(null, login, false), 'twitter');
  assert.equal(rules.nextTabKind('signin', home, false), 'twitter');
  assert.equal(rules.nextTabKind('twitter', signIn, false), 'twitter');
  assert.equal(rules.nextTabKind('twitter', undefined, false), null);
});

test('a session copies the settings and starts once', () => {
  const state = running();
  assert.deepEqual(state.session, {
    viewMinutes: 15,
    blockMinutes: 30,
    usedMs: 0,
    lastTickAt: 0,
    viewing: false,
  });
  assert.equal(rules.startSession(state, 5_000), state);
  const blocked = rules.startBlock(state, 0);
  assert.equal(rules.startSession(blocked, 1), blocked);
});

test('counts only time that began as viewing', () => {
  let state = rules.tick(running(), 10_000, true); // wasn't viewing before this
  assert.equal(state.session.usedMs, 0);
  state = rules.tick(state, 40_000, false);
  assert.equal(state.session.usedMs, 30_000);
  state = rules.tick(state, 70_000, true);
  assert.equal(state.session.usedMs, 30_000);
  assert.equal(rules.remainingMs(state.session), 15 * MIN - 30_000);
});

test('a long gap adds at most 60 seconds, and a backwards clock adds nothing', () => {
  const viewing = rules.tick(running(), 0, true);
  assert.equal(rules.tick(viewing, 8 * 60 * MIN, true).session.usedMs, MIN);
  assert.equal(rules.tick(viewing, -5_000, true).session.usedMs, 0);
});

test('a block lasts exactly the session block length and cannot be moved', () => {
  const state = rules.startBlock(running(), 1_000);
  assert.deepEqual(state.block, { until: 1_000 + 30 * MIN, loginEnded: false });
  assert.equal(state.session, null);
  assert.equal(rules.startBlock(state, 99_000), state);
});

test('settings are validated, locked in a block, and wait for the next session', () => {
  const ok = { viewMinutes: 20, blockMinutes: 60 };
  for (const bad of [0, 181, 1.5, NaN, '', '20', null])
    assert.notEqual(
      rules.saveSettings(rules.initialState(), { ...ok, viewMinutes: bad })
        .error,
      null,
      String(bad),
    );
  for (const bad of [0, 1441])
    assert.notEqual(
      rules.saveSettings(rules.initialState(), { ...ok, blockMinutes: bad })
        .error,
      null,
    );
  const saved = rules.saveSettings(running(), ok);
  assert.equal(saved.error, null);
  assert.deepEqual(saved.state.settings, ok);
  assert.equal(saved.state.session.viewMinutes, 15);
  const blocked = rules.startBlock(running(), 0);
  const refused = rules.saveSettings(blocked, ok);
  assert.notEqual(refused.error, null);
  assert.equal(refused.state, blocked);
});

test('formats the badge and countdown', () => {
  assert.equal(rules.badgeText(rules.initialState()), '');
  assert.equal(rules.badgeText(running()), '15');
  const viewing = rules.tick(running(), 0, true);
  assert.equal(rules.badgeText(rules.tick(viewing, 1_000, true)), '15'); // rounded up
  assert.equal(rules.formatCountdown(23 * MIN + 41_000), '23:41');
  assert.equal(rules.formatCountdown(90 * MIN), '1:30:00');
  assert.equal(rules.formatCountdown(-1), '0:00');
});
```

- [ ] **Step 3: Run them.** Run: `npm test`. Expected: FAIL, `src/rules.js` not found.

- [ ] **Step 4: Implement `src/rules.js`.** Sign-in paths are `/i/oauth2/authorize`, `/oauth/authorize` and `/oauth/authenticate`. Login paths are `/i/flow/login` and `/login`. `tick` adds the time since `lastTickAt` only if `session.viewing` was true, clamped to 0 to 60,000 ms, then stores `now` and `viewing`. It returns the state unchanged when there is no session.

- [ ] **Step 5: Run them.** Run: `npm test`. Expected: 8 pass, 0 fail.

- [ ] **Step 6: Commit** `package.json src test`: "Add the session and block rules", with a paragraph saying they are kept free of browser calls so time can be tested directly.

---

### Task 3: Logout, block and countdown page

**Files:**

- Create: `manifest.json`, `src/logout.js`, `src/background.js`, `src/blocked.html`, `src/blocked.js`, `playwright.config.js`, `e2e/fake-twitter.js`, `e2e/fixtures.js`
- Modify: `package.json` (adds `@playwright/test`)
- Test: `e2e/block.spec.js`

**Interfaces:**

- Consumes: `initialState`, `isTwitterUrl`, `formatCountdown` from Task 2, and the request recorded in Task 1.
- Produces:
  - `src/logout.js`: `endLogin(): Promise<'confirmed' | 'unconfirmed' | 'not-logged-in'>` and `deleteCookies(): Promise<void>`
  - `src/background.js` internals: `enqueue(fn)` runs handlers one at a time, `loadState()`, `saveState(state)`, `reconcile()`
  - Message `{ type: 'getView' }`, which reconciles first, then returns `{ settings, sessionRunning: boolean, blockedUntil: number | null, lastLogout, incognitoAllowed: boolean }`
  - `e2e/fixtures.js`: a Playwright `test` with fixtures `context`, `extensionId`, `fake`, plus helpers `readState()`, `patchState(partial)`, `getView()`, `startTestBlock(ms)` and `restart()` (closes and reopens the browser with the same profile)

- [ ] **Step 1: Write the manifest.**
  - Permissions: `alarms`, `cookies`, `declarativeNetRequestWithHostAccess`, `idle`, `storage`, `webRequest`. Hosts: `*://*.x.com/*`, `*://*.twitter.com/*`.
  - Background: `src/background.js`, `"type": "module"`. An `action` with no popup.
  - `web_accessible_resources`: `src/blocked.html` for `<all_urls>`. Limiting it to Twitter could break the redirect when a link on another site is clicked. This gives the extension no extra access.

- [ ] **Step 2: Set up Playwright.** Run `npm install -D @playwright/test && npx playwright install chromium`.
  - `playwright.config.js`: `testDir: 'e2e'`, `workers: 1`.
  - `e2e/fake-twitter.js` is an HTTPS server with a self-signed certificate, made with `openssl` in a temp folder. It serves every Twitter host plus `other.test`. `/home` sets `auth_token` and `ct0` cookies and a partitioned cookie if they're missing, then calls `/i/api/ping` with an `authorization: Bearer fake` header. It records logout requests, and `fake.logoutMode` is `'ok'`, `'fail'` (403) or `'hang'`.
  - The fixture uses `chromium.launchPersistentContext` with `channel: 'chromium'`, `--load-extension`, `--disable-extensions-except`, `--ignore-certificate-errors` and `--host-resolver-rules` mapping those hosts to the fake server and everything else to `~NOTFOUND`, except `127.0.0.1`. No test can reach real Twitter.
  - State helpers run inside an open extension page, because Playwright can lose track of a restarted background script.
  - `startTestBlock(ms)` patches the state to `{ session: null, block: { until: Date.now() + ms, loginEnded: false } }`, then calls `getView()`.

- [ ] **Step 3: Write the failing tests** in `e2e/block.spec.js`, each starting from a logged-in `/home`:

| Test                                               | Asserts                                                                                                                                                                                             |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `blocks every way in`                              | After `startTestBlock(60_000)`, the open Twitter tab shows "Twitter is blocked". So do `goto('https://x.com/home')`, `goto('https://twitter.com/')`, a link clicked on `other.test`, and Back       |
| `blocks pages from Twitter's service worker`       | Same, after the fake site has registered a service worker that answers `/home` from its cache                                                                                                       |
| `deletes all cookies and confirms the logout`      | The fake got exactly 1 logout request with `x-csrf-token` equal to the old `ct0`. `chrome.cookies.getAll({ domain, partitionKey: {} })` is empty for both domains. `lastLogout.confirmed` is `true` |
| `a failed or hanging logout still deletes cookies` | For `'fail'` and `'hang'`: cookies empty within 8 seconds, block still on, `lastLogout.confirmed` is `false`                                                                                        |
| `no captured authorization`                        | With that key removed first: 0 logout requests, cookies empty, `lastLogout.confirmed` is `false`                                                                                                    |
| `already logged out`                               | With cookies cleared first: the block is on and `lastLogout` is unchanged                                                                                                                           |
| `survives a restart`                               | After `restart()`, `block.until` is the same number and `/home` is blocked                                                                                                                          |
| `ends on time`                                     | After `startTestBlock(3_000)`, the page says "The block is over. You can open Twitter again." within 5 seconds. `/home` then loads, with no cookies sent on that first request                      |
| `countdown page`                                   | Shows `Twitter is blocked`, a countdown matching `/^\d+:\d\d$/`, and `You can log in again at`, and has 0 buttons and 0 links                                                                       |

- [ ] **Step 4: Run them.** Run: `npm run e2e`. Expected: all FAIL, because nothing blocks yet.

- [ ] **Step 5: Implement `src/logout.js`.**
  - `endLogin()` returns `'not-logged-in'` without an `auth_token` cookie on `https://x.com`, and `'unconfirmed'` without a saved `authorization` or `ct0`. Otherwise it sends the request from Task 1 with `AbortSignal.timeout(5000)` and returns `'confirmed'` only if `response.ok`. It never throws. Add the origin rule only if Task 1 needed it.
  - `deleteCookies()` covers every store from `chrome.cookies.getAllCookieStores()` and both domains, with `partitionKey: {}`, and passes each cookie's own `storeId` and `partitionKey` to `remove`.

- [ ] **Step 6: Implement `src/background.js`.** `reconcile()` does this, in this order:
  1. **Block running:** add dynamic rule 1 (redirect `main_frame` requests for `requestDomains: ['x.com', 'twitter.com']` to `/src/blocked.html`). Send open Twitter tabs to that page, or to `about:blank` if incognito. Set alarm `block-end` for `until`. If `loginEnded` is false, run `endLogin()` then `deleteCookies()`, and save `loginEnded: true` and `lastLogout` together. `'not-logged-in'` leaves `lastLogout` alone.
  2. **Block past its end:** do the login step if it's still due, call `deleteCookies()`, remove rule 1, save `block: null`, then reload any Twitter tabs still open.
  3. **No block:** make sure rule 1 is gone.

  Listeners: `runtime.onInstalled`, `runtime.onStartup`, `alarms.onAlarm` and `runtime.onMessage` all reconcile through the queue. `tabs.onUpdated` redirects Twitter tabs during a block. `webRequest.onBeforeSendHeaders` on `https://*.x.com/*` saves an `authorization` value that starts with `Bearer `, only when it changed.

- [ ] **Step 7: Implement the blocked page.** Layout and wording follow the spec's sketch, with the time from `toLocaleTimeString` using hours and minutes. It counts down from `blockedUntil`, and at zero sends `getView` and shows the "over" message once `blockedUntil` is `null`.

- [ ] **Step 8: Run everything.** Run: `npm test && npm run e2e`. Expected: all pass.

- [ ] **Step 9: Look at it.** Screenshot the blocked page during a block and after it, and compare with the spec's sketch.

- [ ] **Step 10: Commit** `manifest.json package.json package-lock.json playwright.config.js src e2e`: "Add the logout and block", with a paragraph saying cookies are deleted even when Twitter's logout request fails.

---

### Task 4: Closing and leaving Twitter

**Files:**

- Modify: `src/background.js`
- Test: `e2e/triggers.spec.js`

**Interfaces:**

- Consumes: `nextTabKind`, `startSession`, `startBlock` from Task 2; `enqueue`, `loadState`, `saveState`, `reconcile` and the fixtures from Task 3.
- Produces: `loadTabs()` and `saveTabs(tabs)` for the `tabs` key. A session exists whenever a `'twitter'` tab is open and no block is running.

- [ ] **Step 1: Write the failing tests** in `e2e/triggers.spec.js`:

| Test                                             | Asserts                                                                                                                                                                                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `closing one of two tabs blocks the other`       | The remaining tab shows "Twitter is blocked"                                                                                                                                                                                                 |
| `closing a window with two tabs makes one block` | `block.until` read right after equals `block.until` read 2 seconds later, and the fake got 1 logout request                                                                                                                                  |
| `leaving in the same tab blocks`                 | `/home` then `https://other.test/`: a block starts, and the tab stays on `other.test`                                                                                                                                                        |
| `closing while logged out blocks`                | Cookies cleared first. A block starts                                                                                                                                                                                                        |
| `harmless moves do nothing`                      | `block` stays `null` after: reload, `/home` to `/explore`, `twitter.com` redirecting to `x.com`, a link opening in a new tab, moving the tab to a new window with `chrome.windows.create({ tabId })`, and logging in through `/i/flow/login` |
| `sign in with X does nothing`                    | `other.test` to `/i/oauth2/authorize` to `/i/flow/login` to `/i/oauth2/authorize` to `other.test`: `block` and `session` stay `null`                                                                                                         |
| `browsing on from a sign-in page counts`         | `/i/oauth2/authorize` to `/home`, then close: a block starts                                                                                                                                                                                 |
| `closing a popup does nothing`                   | `window.open('https://x.com/intent/post', '', 'width=400,height=400')` from `other.test`, then close: `block` stays `null`                                                                                                                   |
| `quitting with Twitter open`                     | After `restart()`, a block exists with `until` equal to the earlier `lastTickAt`, or the close time if the close was handled, plus 30 minutes, within 2 seconds. Cookies are empty                                                           |
| `quitting long ago`                              | With the browser closed on a session whose `lastTickAt` is an hour old: cookies are empty at launch, and `/home` loads                                                                                                                       |

For `quitting long ago`, write the old `lastTickAt`, then kill the browser process rather than closing it, so the close isn't handled first.

- [ ] **Step 2: Run them.** Run: `npx playwright test triggers`. Expected: every test that expects a block FAILS.

- [ ] **Step 3: Implement tracking.**
  - Before handling any event, check whether `tabs` is missing from session storage. If it is, a saved session was interrupted: call `startBlock(state, session.lastTickAt)`. Then rebuild `tabs` with `tabs.query` on the two host patterns. This also runs after an extension reload.
  - On every `tabs.onUpdated`, whatever changed, compute `nextTabKind` from `tab.url`. Look up the window's type for `isPopup` only when the address is on Twitter. Going from `'twitter'` to `null` is a trigger.
  - On `tabs.onRemoved`, a saved kind of `'twitter'` is a trigger.
  - A trigger is `startBlock(state, Date.now())`, saved before `reconcile()` runs. During a block, tabs are dropped from the list without triggering.
  - After `reconcile()`, if a `'twitter'` tab is open and there's no block, call `startSession`.

- [ ] **Step 4: Run everything.** Run: `npm test && npm run e2e`. Expected: all pass.

- [ ] **Step 5: Commit** `src e2e`: "End the session when a Twitter tab is closed or left", with a paragraph on treating a missing tab list as an interrupted session.

---

### Task 5: Viewing timer and icon

**Files:**

- Modify: `src/background.js`
- Test: `e2e/timer.spec.js`

**Interfaces:**

- Consumes: `tick`, `remainingMs`, `badgeText`, `startBlock` from Task 2; `loadTabs` from Task 4.
- Produces: `isViewing(): Promise<boolean>`.

- [ ] **Step 1: Write the failing tests** in `e2e/timer.spec.js`. Set the session's `viewMinutes` to 1 with `patchState`, and open the helper page before bringing Twitter to the front.

| Test                                   | Asserts                                                                                                                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `blocks when viewing time runs out`    | From `usedMs: 0`, a block starts between 55 and 90 seconds later                                                                             |
| `background tabs use no time`          | With `other.test` in front for 65 seconds, `usedMs` grows by less than 2,000 and `block` is `null`                                           |
| `switching away saves the time used`   | Viewing for 5 seconds then switching tabs gives `usedMs` between 4,000 and 7,000                                                             |
| `icon shows minutes left`              | `chrome.action.getBadgeText({})` is `'15'` in a new default session, and `''` after a block starts                                           |
| `survives a stopped background script` | Stop it from `chrome://serviceworker-internals` mid-session: a block still starts by 90 seconds. Stop it mid-block: `/home` is still blocked |

- [ ] **Step 2: Run them.** Run: `npx playwright test timer`. Expected: FAIL.

- [ ] **Step 3: Implement the timer.**
  - `isViewing()` is true when the last focused window reports `focused`, its active tab is saved as `'twitter'`, and `chrome.idle.queryState(15)` isn't `'locked'`.
  - Tick on alarm `tick` (every 0.5 minutes while a session runs), `tabs.onActivated`, `windows.onFocusChanged`, `idle.onStateChanged`, and after every tab update.
  - While viewing, also set alarm `limit` for `now + remainingMs`. Otherwise clear it. The 30-second tick is the backup that keeps the cutoff within 30 seconds.
  - When `remainingMs` is 0 or less, trigger. Clear both alarms when there's no session.
  - Set the icon's text from `badgeText(state)` at the end of `reconcile()` and after every tick.

- [ ] **Step 4: Run everything.** Run: `npm test && npm run e2e`. Expected: all pass. If windows never report focus in headless mode, set `headless: false` in the fixture and note it in `AGENTS.md`.

- [ ] **Step 5: Commit** `src e2e`: "End the session when viewing time runs out", with a paragraph on why there are two alarms.

---

### Task 6: Settings page

**Files:**

- Create: `src/settings.html`, `src/settings.js`
- Modify: `manifest.json` (`options_ui` with `open_in_tab: true`), `src/background.js`
- Test: `e2e/settings.spec.js`

**Interfaces:**

- Consumes: `saveSettings` from Task 2; `getView` from Task 3.
- Produces: message `{ type: 'saveSettings', settings: { viewMinutes, blockMinutes } }`, which returns `{ error: string | null }`. Clicking the extension's icon opens the page.

- [ ] **Step 1: Write the failing tests** in `e2e/settings.spec.js`:

| Test                                | Asserts                                                                                                                                   |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `shows defaults and saves`          | Fields read 15 and 30. Saving 20 and 60 survives a page reload                                                                            |
| `rejects bad numbers`               | Empty, 0, 1.5 and 181 each show an error, and the saved settings don't change                                                             |
| `locked during a block`             | Both fields and Save are disabled. Sending `saveSettings` directly also returns an error                                                  |
| `changes wait for the next session` | With Twitter open, saving shows "Applies from your next session" and `session.viewMinutes` stays 15                                       |
| `shows the last logout`             | "Twitter confirmed the logout" or "Logged out of this browser only", matching `lastLogout.confirmed`. Nothing when it's `null`            |
| `explains incognito`                | While `incognitoAllowed` is false, it says to open the extension's details and turn on "Allow in Incognito" ("Allow in Private" in Brave) |

- [ ] **Step 2: Run them.** Run: `npx playwright test settings`. Expected: FAIL.

- [ ] **Step 3: Implement the page and message.** Send field values as numbers (`valueAsNumber`). `action.onClicked` calls `chrome.runtime.openOptionsPage()`.

- [ ] **Step 4: Run everything.** Run: `npm test && npm run e2e`. Expected: all pass. Screenshot the page in its normal, locked and error states, and look at them.

- [ ] **Step 5: Commit** `manifest.json src e2e`: "Add the settings page", with a paragraph on why it's locked during a block.

---

### Task 7: Incognito, real browsers and docs

Needs the owner for the real-Twitter checks.

**Files:**

- Test: `e2e/incognito.spec.js`
- Modify: `README.md`, `AGENTS.md`

**Interfaces:**

- Consumes: everything above. Produces nothing new.

- [ ] **Step 1: Write the incognito tests.** Turn access on from `chrome://extensions` with `chrome.developerPrivate.updateExtensionConfiguration({ extensionId, incognitoAccess: true })`. Open incognito windows with `chrome.windows.create({ incognito: true, url })`, and check tabs and cookies from an extension page.
  - Closing a normal Twitter tab sends the incognito one to `about:blank` and empties both cookie stores.
  - Closing the incognito tab blocks the normal one.
  - Opening `https://x.com/home` in incognito during a block doesn't show Twitter.

- [ ] **Step 2: Run everything.** Run: `npm test && npm run e2e`. Expected: all pass. If Playwright can't turn on incognito access, delete this file and add its three checks to Step 3. Tell the owner.

- [ ] **Step 3: Check on real Twitter,** in a separate profile, first in Chrome and then in Brave, with 1-minute settings. Record pass or fail for each:
  - [ ] Running out of time, closing a tab and leaving in the same tab each log out and block.
  - [ ] The ended session is gone from the account's session list, and the settings page says Twitter confirmed it.
  - [ ] Twitter can't be opened during a block by address, link, bookmark or Back.
  - [ ] When the block ends, Twitter asks for a login.
  - [ ] Logging in with a password, and with Google or Apple if the owner uses them, doesn't trigger.
  - [ ] "Sign in with X" on a real site doesn't trigger. If it does, correct the sign-in paths in `src/rules.js` and add the address to its test.
  - [ ] Quitting with Twitter open logs out at next launch.

- [ ] **Step 4: Update the docs.** `README.md`: how to load it in Chrome and Brave, how to allow incognito, and that it covers only this browser. `AGENTS.md`: the current state, and the commands `npm test`, `npm run e2e` and how to load the extension.

- [ ] **Step 5: Commit** `e2e README.md AGENTS.md`: "Cover incognito and document installation", with a paragraph listing what was checked on real Twitter and in which browsers.
