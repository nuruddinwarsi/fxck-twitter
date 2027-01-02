# fxck-twitter

A Chromium extension that makes each visit to Twitter/X a single, time-limited sitting. It logs you out and blocks the site for a while when you:

- reach your viewing-time limit,
- close any X tab, or
- leave X for another site in the same tab.

Both are configurable. The defaults are 15 minutes of viewing and a 30-minute block. A block can't be cancelled.

It covers only the browser profile you install it in. Other browsers, other profiles, your phone and the Twitter app aren't affected.

## Install

Works in Chrome and Brave, version 120 or later. There is nothing to build.

1. Open `chrome://extensions` (`brave://extensions` in Brave) and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder. Keep the folder where it is, because the browser loads the extension from it.
3. To cover incognito windows, open the extension's **Details** and turn on **Allow in Incognito** (**Allow in Private** in Brave).

Click the extension's icon to change the two times. While a Twitter tab is open, the icon shows the minutes left.

Reloading or updating the extension while Twitter is open counts as leaving, so it logs you out and starts a block.

See [the design](docs/superpowers/specs/2027-01-02-twitter-session-limiter-design.md) for the full behaviour and the reasons behind it.
