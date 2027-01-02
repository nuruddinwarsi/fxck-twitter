# fxck-twitter

A Chromium extension that makes each visit to Twitter/X a single, time-limited sitting. It logs you out and blocks the site for a while when you:

- reach your viewing-time limit,
- close any X tab, even if others are open,
- leave X for another site in the same tab, or
- quit the browser with X open. The logout then happens the next time you open it.

The defaults are 15 minutes of viewing and a 30-minute block, and you can change both. There is no warning first, and a block can't be cancelled.

It covers only the browser profile you install it in. Other browsers, other profiles, your phone and the Twitter app aren't affected. It also can't stop you from turning it off or removing it.

## Install

Works in Chrome and Brave, version 120 or later. There is nothing to build.

1. Open `chrome://extensions` (`brave://extensions` in Brave) and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder. Keep the folder where it is, because the browser loads the extension from it.
3. To cover incognito windows, open the extension's **Details** and turn on **Allow in Incognito** (**Allow in Private** in Brave). Do this with Twitter closed, or it logs you out and starts a block.

Reloading or updating the extension while Twitter is open also logs you out and starts a block.

## Use

Click the extension's icon to change the two times. Changes made while Twitter is open apply from your next session, and both settings are locked during a block. The same page shows whether Twitter confirmed the last logout or you were only logged out of this browser.

While a Twitter tab is open, the icon shows the minutes left.

- **What uses time:** only having Twitter in the front tab of the window you're using, with the screen unlocked. Unused time carries over while the tab stays open, and only a block resets it.
- **What doesn't end a session:** reloading, moving between Twitter pages, moving a tab to another window, or opening a link in a new tab.
- **"Sign in with X" on other sites:** works as usual and uses no time, but not during a block.

## Development

Plain JavaScript with no build step. Playwright is the only development dependency.

```sh
npm test         # the rules, in Node
npm install && npx playwright install chromium    # once, before the first e2e run
npm run e2e      # the extension in a real Chromium against a fake Twitter, about 5 minutes
```

To try it on real Twitter, use a separate browser profile and 1-minute settings. It deletes your real Twitter cookies.

See [the design](docs/superpowers/specs/2027-01-02-twitter-session-limiter-design.md) for the full behaviour and the reasons behind it.
