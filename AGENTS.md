# AGENTS.md

Chromium extension (Manifest V3) that logs the owner out of Twitter/X and blocks the site for a while, either when their viewing time runs out or when they close or leave a Twitter tab.

**Current state:** design only, no code yet. Update this line and add the real commands as they come to exist.

## Source of truth

`docs/superpowers/specs/2027-01-02-twitter-session-limiter-design.md` says what to build and why. Read it before changing anything. If the code needs to differ from it, propose the spec change first.

## Rules

- Plain JavaScript modules. No build step and no runtime dependencies. Playwright is the only approved development dependency. Ask before adding another.
- Keep the rules (time counting, triggers, settings) in one file with no `chrome.*` calls, and pass the current time in, so they can be tested without a browser.
- Register event listeners at the top level of the background script, or the browser won't wake it for them.
- Save the block's end time before doing anything else in a trigger.
- Delete the cookies even if Twitter's logout request fails or hangs.
- Never log or print cookie values or the `authorization` header.

## Traps

- The background script is stopped after 30 seconds idle. Don't keep state in variables or rely on `setTimeout`.
- `tabs.onRemoved` gives no URL. Look the tab up in the saved list of Twitter tabs.
- The extension's own redirect to the blocked page looks like leaving Twitter. It must not start or extend a block.
- "Sign in with X" on other sites sends the tab to X and back. Those sign-in pages must not count as a Twitter tab.
- Redirect rules can miss pages served by Twitter's own service worker. Check tabs directly too.
- Extension pages can't load in incognito tabs, so blocked incognito tabs go to a blank page.
- Twitter's logout request is undocumented. If logouts stop being confirmed, check it first.

## Testing safely

- Triggering the extension deletes real Twitter cookies. Use a separate browser profile.
- Use 1-minute settings, because a block can't be cancelled.
- Tests against a fake Twitter don't prove the real logout works. Say which checks ran on real Twitter and which didn't.
