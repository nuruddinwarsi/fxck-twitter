# fxck-twitter: spec and plan

Status: **replaced** by [the 2027-01-02 design](docs/superpowers/specs/2027-01-02-twitter-session-limiter-design.md). Kept for reference only. Don't build from this.

## Goal

A Chromium extension that makes each visit to Twitter/X a single, time-limited sitting. When the sitting ends, it logs you out in this browser and blocks the site for a set time.

A sitting ends when any of these happens:

1. You have viewed X for the session limit.
2. You close any X tab.
3. You leave X in a tab by going to another site.

## Terms

- **X**: `x.com`, `twitter.com` and all their subdomains.
- **X tab**: a tab whose top-level page is on X. Embedded tweets on other sites don't count.
- **Viewing**: an X tab is the active tab of the focused browser window, and the screen isn't locked.
- **Sitting**: from the first X tab opening until a trigger fires.
- **Block**: the period after a sitting during which X can't be opened.

## Behaviour

### Settings

| Setting       | Default    | Allowed                 |
| ------------- | ---------- | ----------------------- |
| Session limit | 15 minutes | whole number, 1 to 180  |
| Block length  | 15 minutes | whole number, 1 to 1440 |

- All triggers use the same block length.
- Settings are read-only during a block. At any other time, changes apply immediately.

### When a trigger fires

1. The block starts, and its end time is saved.
2. New visits to X go to the extension's blocked page.
3. Every other open X tab is sent to the blocked page.
4. All X cookies in this browser profile, including its incognito windows, are deleted. This logs out every X account in it.

Triggers during a block do nothing: they don't extend or restart it.

### During a block

- The blocked page shows the time remaining. It has no cancel button.
- The block survives browser restarts and extension reloads.

### Incognito

- Normal and incognito windows share one sitting, one timer and one block. A trigger in either logs out and blocks both.
- Chrome only lets you turn this on by hand: extension details, then **Allow in Incognito**. Until you do, the settings page shows a warning with that instruction.
- The countdown page can't load in incognito tabs, so blocked X tabs there go to a blank page instead.

### When the block ends

- X cookies are deleted once more, in case a late response restored one. X then becomes reachable and the session timer is back at zero.
- The blocked page says the block is over. It doesn't reopen X by itself.

### Edge cases

| Case                                                 | Behaviour                                                                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Moving an X tab to another window                    | Not a close                                                                                                                              |
| Reloading, or moving between X pages                 | Not leaving                                                                                                                              |
| Going from `twitter.com` to `x.com`                  | Not leaving                                                                                                                              |
| External link opened in a new tab                    | Not leaving, because the X tab stays                                                                                                     |
| External link opened in the same tab                 | Leaving: trigger                                                                                                                         |
| Closing a window or quitting the browser with X open | Trigger. If the browser quits too fast to handle it, it is handled at next launch, with the block counted from when X was last seen open |
| Computer sleeps with X in front                      | Sleep time isn't counted as viewing                                                                                                      |

## Non-goals

- Ending the session on X's servers. Deleting cookies logs this browser out, but the old session may stay listed in X's settings.
- Other browsers, other profiles, phones, or the X app.
- Resisting someone who disables or removes the extension, or changes the system clock. An extension can't prevent this.
- Chrome Web Store publishing, sync between devices, usage statistics, or other sites.

## Design

Manifest V3, plain JavaScript modules, no build step and no runtime dependencies. Playwright is the only development dependency. Loaded unpacked. Minimum Chrome version 120.

### Files

| File                                 | Purpose                                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `manifest.json`                      | Permissions and entry points                                                                       |
| `src/session.js`                     | Pure logic: host matching, time counting, state changes, settings validation. No `chrome.*` calls  |
| `src/background.js`                  | Service worker: listens to browser events, calls `session.js`, applies the result                  |
| `src/blocked.html`, `src/blocked.js` | Countdown page                                                                                     |
| `src/options.html`, `src/options.js` | The two settings                                                                                   |
| `test/session.test.js`               | Unit tests for `session.js`                                                                        |
| `e2e/*.spec.js`                      | Playwright tests against a fake local X. Kept out of `test/` so `node --test` doesn't pick them up |

### Permissions

| Permission                                            | Why                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------- |
| `cookies`                                             | Delete X cookies                                               |
| `declarativeNetRequest`                               | Redirect X page loads to the blocked page                      |
| `alarms`                                              | Count time and end blocks                                      |
| `storage`                                             | Save settings and state                                        |
| `idle`                                                | Detect a locked screen                                         |
| Host access to `*://*.x.com/*`, `*://*.twitter.com/*` | Required for the cookies, the redirect, and reading X tab URLs |

The `tabs` permission is left out on purpose. Without it, the URL of a non-X tab is hidden from the extension. A tracked tab whose URL is missing or not on X has therefore left X. Task 3 checks this in a real browser.

### State

- `storage.local`: `settings`, `usedMs`, `lastTickAt`, `blockedUntil`, `xOpen`, `lastSeenAt`.
- `storage.session`: IDs of tracked X tabs. Tab IDs don't survive a browser restart, so this shouldn't either. It is rebuilt with `tabs.query` if empty.

### How it works

- **One `reconcile()` function.** It reads the state and makes the browser match it. During a block, that means the rule is present, cookies are gone, X tabs are redirected and the end alarm is set. It is safe to repeat and runs on worker start, browser start, alarms and triggers, so a worker killed halfway recovers.
- **One event queue.** Handlers run one at a time. Otherwise, closing several tabs at once could corrupt the state.
- **Incognito runs in the default `spanning` mode.** One worker sees normal and incognito tabs, so there is one copy of the state. The alternative, `split`, could show the countdown in incognito, but it runs two workers that could overwrite each other's state. The cookie sweep goes through every store from `cookies.getAllCookieStores()`.
- **Save first.** `blockedUntil` is written before anything else happens.
- **Time counting.** A 30-second alarm runs while any X tab is open. It updates `lastSeenAt` and, if viewing, adds the time since the last tick, up to 60 seconds. The cap keeps sleep time out. Focus and tab changes also tick. The limit can fire up to about 30 seconds late.

### Platform facts the design depends on

| Fact                                                                         | Consequence                                                           | Source                                                                                                    |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `tabs.onRemoved` gives the tab ID, not its URL                               | X tabs must be tracked in advance                                     | [tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs)                                   |
| The worker stops after 30 seconds idle and loses its variables               | All state goes in storage, and no `setTimeout` timers                 | [lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)      |
| Network rules may miss pages served by a site's own service worker           | `tabs.onUpdated` must also redirect X tabs during a block             | [declarativeNetRequest](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) |
| Dynamic rules survive restarts, session rules don't                          | Use a dynamic rule                                                    | same                                                                                                      |
| Redirecting to an extension page needs host access and a web-accessible page | Expose `blocked.html` to X hosts only                                 | same                                                                                                      |
| Alarms can be lost on restart, and don't wake a sleeping computer            | `reconcile()` recreates them, and saved timestamps decide, not alarms | [alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms)                               |
| In `spanning` mode, extension pages can't load in an incognito tab           | Incognito X tabs go to `about:blank` during a block                   | [incognito](https://developer.chrome.com/docs/extensions/reference/manifest/incognito)                    |
| The cookies API skips partitioned cookies by default                         | The cookie sweep must ask for them explicitly                         | [cookies](https://developer.chrome.com/docs/extensions/reference/api/cookies)                             |

## Acceptance criteria

**Unit** means `node --test`. **Browser** means an automated Playwright test in its bundled Chromium, with `x.com` pointed at a fake local site, so no real account is used. **By hand** means checked by you or with you in a real browser.

| #   | Criterion                                                                                                                      | Check                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| 1   | `x.com`, `twitter.com` and subdomains match. `notx.com` and `x.com.evil.com` don't                                             | Unit                                                             |
| 2   | Time counts only while viewing, and a gap adds at most 60 seconds                                                              | Unit                                                             |
| 3   | Reaching the limit starts a block of exactly the configured length                                                             | Unit                                                             |
| 4   | A trigger during a block leaves the end time unchanged                                                                         | Unit                                                             |
| 5   | Settings outside the allowed range, or sent during a block, are rejected                                                       | Unit                                                             |
| 6   | If X was open when the browser quit, the block counts from `lastSeenAt`                                                        | Unit                                                             |
| 7   | With a 1-minute limit, viewing X logs out and blocks within 1 minute 35 seconds                                                | Browser                                                          |
| 8   | With two X tabs open, closing one sends the other to the blocked page                                                          | Browser                                                          |
| 9   | Going from X to another site in the same tab starts a block                                                                    | Browser                                                          |
| 10  | After any trigger, no X cookies remain, and X asks for login once the block ends                                               | Browser                                                          |
| 11  | During a block, X can't be opened by URL, link, Back button or bookmark, including after X's service worker has been installed | Browser                                                          |
| 12  | Quitting and reopening the browser mid-block keeps the same end time                                                           | Browser                                                          |
| 13  | The extension works again after its worker is stopped from `chrome://serviceworker-internals`, both mid-sitting and mid-block  | Browser                                                          |
| 14  | Moving a tab between windows, reloading, and moving between X pages don't trigger                                              | Browser                                                          |
| 15  | Logging in to X with a password, and with Google or Apple if you use them, doesn't trigger                                     | By hand                                                          |
| 16  | When the block ends, X opens again within 35 seconds                                                                           | Browser                                                          |
| 17  | Criteria 7 to 11 also hold with the real X, in Chrome and in Brave                                                             | By hand                                                          |
| 18  | With incognito allowed, closing an X tab in a normal window logs out and blocks incognito too, and the reverse                 | Browser, or by hand if Playwright can't turn on incognito access |
| 19  | During a block, X can't be opened in an incognito tab                                                                          | Same as 18                                                       |
| 20  | The settings page warns when incognito access is off, and not when it is on                                                    | Same as 18                                                       |

## Plan

Tasks run in order. Each is done only when its check passes.

- [ ] **1. Logic.** Write `src/session.js` and its tests. _Check: criteria 1 to 6._
- [ ] **2. Logout and block.** Write the manifest, `reconcile()`, the cookie sweep for all cookie stores, the redirect rule, the blocked page and the incognito fallback. Set up Playwright and the fake X. Tests start a block directly through the worker. _Check: criteria 10, 11, 12, 16 and 19._
- [ ] **3. Close and leave triggers.** Track X tabs, then detect closing, leaving and quitting. _Check: criteria 8, 9, 14, 15 and 18._
- [ ] **4. Session timer.** Add view tracking and the 30-second tick. _Check: criteria 7 and 13._
- [ ] **5. Settings page.** Add the two fields, locked during a block, and the incognito warning. _Check: criterion 5 through the page, and criterion 20._
- [ ] **6. Final pass.** Run all tests, then the by-hand criteria in Chrome and Brave. Finish the README. _Check: all criteria._

Task 2 comes before the triggers because it carries the most risk: if the logout or the block doesn't hold, the rest is pointless.

## Decisions

| Decision                                                                                                                                   | Chosen by |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| The timer counts viewing time, not clock time                                                                                              | You       |
| Closing any one X tab triggers, not only the last                                                                                          | You       |
| Leaving X in a tab counts as closing it                                                                                                    | You       |
| No way to cancel a block, and settings are locked during it                                                                                | You       |
| Both defaults are 15 minutes                                                                                                               | You       |
| Incognito is covered                                                                                                                       | You       |
| Playwright as a development-only dependency                                                                                                | You       |
| The allowed ranges for both settings                                                                                                       | Assumed   |
| "Log in with X" popups on other sites get no exception, so finishing or closing one triggers a logout and block                            | Assumed   |
| The session limit can be raised mid-sitting, because the lock covers blocks only                                                           | Assumed   |
| All X subdomains count, including `pro.x.com` and `developer.x.com`                                                                        | Assumed   |
| Delete all X cookies, not just the login ones, so it keeps working if X renames them. X display preferences stored in cookies are lost too | Assumed   |
| Plain JavaScript with no build step                                                                                                        | Assumed   |
