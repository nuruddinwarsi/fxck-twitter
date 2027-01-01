# AGENTS.md

Chromium extension (Manifest V3) that logs the user out of Twitter/X and blocks it for a while, after a viewing-time limit or when an X tab is closed or left.

`SPEC.md` is the source of truth for behaviour, design, acceptance criteria and the task list. Read it before changing anything. If the code needs to differ from it, propose the spec change first.

**Current state:** spec only, no code yet. Update this line, and the commands below, as tasks land.

## Commands

- Unit tests: `node --test`
- Browser tests: `npx playwright test` (arrives with task 2)
- Run it: open `chrome://extensions` (or `brave://extensions`), turn on Developer mode, choose **Load unpacked**, and select the repo root. Press the reload icon there after changing the manifest or `src/background.js`.

There is no build step and no runtime dependency. Playwright is the only approved development dependency. Ask before adding another.

## Code rules

- Plain JavaScript ES modules.
- `src/session.js` holds the logic and never calls `chrome.*`. Pass the current time in as an argument so tests control it.
- `src/background.js` is the only file that changes cookies, rules, alarms, tabs or stored state. Pages send it messages.
- Register all event listeners synchronously at the top level of the worker, or Chrome won't wake it for them.

## Traps

- The service worker is killed after 30 seconds idle. Keep state in `chrome.storage`, never in module variables, and don't use `setTimeout` or `setInterval` for timing.
- `tabs.onRemoved` doesn't include the URL. Look the tab up in the tracked IDs.
- Without the `tabs` permission, non-X tabs have no `url`. For a tracked tab, that means it left X.
- `declarativeNetRequest` can miss pages served by X's own service worker. Keep the `tabs.onUpdated` check.
- The extension's own redirects to the blocked page look like leaving X. They must not start or extend a block.
- One worker serves normal and incognito windows. Sweep every cookie store, and send incognito X tabs to `about:blank`, because `blocked.html` can't load there.
- `reconcile()` must stay safe to run twice, and `blockedUntil` must be saved before any other step of a block.

## Testing safely

- Use 1-minute settings. A block can't be cancelled from the UI. To end one in development, clear the extension's storage and its dynamic rules from the worker console.
- Triggering the extension deletes real X cookies in that browser profile. Use a separate test profile.
- Never print or log cookie values.
- Keep browser tests in `e2e/`, named `*.spec.js`. `node --test` would run anything in `test/`.
- Unit tests don't prove browser behaviour. Say which browser criteria in `SPEC.md` you checked and which you didn't.
