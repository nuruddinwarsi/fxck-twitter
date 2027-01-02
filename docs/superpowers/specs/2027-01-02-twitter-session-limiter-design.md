# Twitter session limiter: design

Status: **approved** and built on 2027-01-02.

Items marked _(call)_ were filled in by the designer, not asked for. Everything else came from the owner or was shown to them and accepted.

## Why

The owner keeps doomscrolling Twitter and losing track of time. They can't rely on noticing when to stop, so the extension notices for them. It ends the session, logs them out, and keeps them out long enough to break the habit.

## Goals

- Viewing Twitter is capped at a set number of minutes per session.
- Closing a Twitter tab ends the session, even with time left.
- Ending a session logs the browser out of Twitter and blocks the site for a set number of minutes.

**It has failed if** it can be clicked through mid-scroll, if it logs the owner out without a reason they'd recognise, or if it stops working without them knowing.

## Non-goals

- Other browsers, other browser profiles, phones, or the Twitter app.
- Stopping someone who turns the extension off, removes it, or changes the system clock. An extension can't prevent this.
- Other websites, usage statistics, sync, or publishing to the Chrome Web Store.
- Special handling for Twitter installed as a desktop app.

## Terms

- **Twitter**: `x.com`, `twitter.com` and all their subdomains.
- **Twitter tab**: a tab whose main page is on Twitter. Tweets embedded in other sites don't count. Popup windows opened by a site don't count either, so finishing a sign-in or "share" popup doesn't end a session _(call)_.
- **X sign-in page**: the X page that another site sends you to for "Sign in with X". A tab that has only been on these pages isn't a Twitter tab: it uses no viewing time, and closing or leaving it does nothing. It becomes a Twitter tab as soon as it opens any other Twitter page, except X's own login page on the way to the sign-in page _(call)_. A tab that is already a Twitter tab stays one.
- **Viewing**: a Twitter tab is the front tab of the focused browser window, and the screen is unlocked. Watching without touching the mouse or keyboard still counts.
- **Session**: starts when a Twitter tab is open and no block is running. Ends when a trigger fires.
- **Block**: the period after a session when Twitter can't be opened.

## Behaviour

### Triggers

A session ends when any of these happens:

1. Viewing time reaches the limit.
2. Any Twitter tab is closed, even if others are open.
3. A Twitter tab goes to a site that isn't Twitter.
4. The browser quits with a Twitter tab open.

Triggers during a block do nothing. They don't extend or restart it.

### What a trigger does, in order

1. Save the block's end time.
2. Turn on the block, and send every open Twitter tab to the blocked page.
3. Ask Twitter to end the login session in normal windows. Give up after 5 seconds _(call)_.
4. Delete all Twitter cookies in this browser profile, including incognito, whether or not step 3 worked.
5. Record whether Twitter confirmed the logout.

There is no warning prompt and no way to ask for more time.

### Viewing time

- The cutoff happens at most 30 seconds after the limit _(call)_.
- Unused time carries over while the tab stays open, including overnight. Only a block resets it.
- Time the computer spends asleep doesn't count.
- While a Twitter tab is open, the extension's icon shows the whole minutes left, rounded up. Otherwise it shows nothing.

### During a block

Opening Twitter shows this page instead:

```
┌──────────────────────────────────────┐
│                                      │
│         Twitter is blocked           │
│                                      │
│               23:41                  │
│                                      │
│      You can log in again at 4:15    │
│                                      │
└──────────────────────────────────────┘
```

- There is no cancel button.
- The block survives restarting the browser and reloading the extension.
- When it ends, Twitter cookies are deleted once more in case a late response restored one _(call)_. The page then says the block is over. It doesn't reopen Twitter.

### Settings

| Setting      | Default    | Allowed _(call)_        |
| ------------ | ---------- | ----------------------- |
| Viewing time | 15 minutes | whole number, 1 to 180  |
| Block length | 30 minutes | whole number, 1 to 1440 |

- The page has the two numbers and a Save button. It opens from the extension's icon _(call)_.
- During a block, both are locked.
- While a session is running, changes are saved but apply from the next session. The page says so.
- The page also shows the last logout's result: "Twitter confirmed the logout" or "Logged out of this browser only" _(call)_. Without it, a change on Twitter's side would go unnoticed.

### Incognito

- Normal and incognito windows share one session, timer and block.
- The owner has to allow this once in the browser's extension settings. Until they do, the settings page says how.
- The blocked page can't load in incognito tabs, so those go to a blank page instead.
- Incognito logins are ended by deleting their cookies only. Twitter isn't told _(call)_. The extension's own requests use the normal window's cookies, so telling Twitter would mean saving a copy of the incognito login.

### Edge cases

| Case                                                                      | Result                                                                                                                                                                            |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Moving a tab to another window, reloading, or going between Twitter pages | Nothing                                                                                                                                                                           |
| `twitter.com` redirecting to `x.com`                                      | Nothing                                                                                                                                                                           |
| A link opening in a new tab                                               | Nothing, because the Twitter tab is still open                                                                                                                                    |
| A link opening in the same tab                                            | Trigger                                                                                                                                                                           |
| Closing a Twitter tab while logged out of Twitter                         | Trigger                                                                                                                                                                           |
| Quitting or crashing with Twitter open                                    | Handled at next launch. The block counts from when Twitter was last seen open, so it may already be over. The logout still happens, and any restored Twitter tabs reload _(call)_ |
| Using "Sign in with X" on another site, in the same tab                   | Nothing. During a block it doesn't work, because all of Twitter is blocked                                                                                                        |
| Installing the extension with Twitter already open                        | A session starts then                                                                                                                                                             |
| Several Twitter accounts logged in                                        | All are logged out of this browser. Twitter may end only the active account's session on its side                                                                                 |

## Approaches considered

| Approach                                                                                    | Trade-off                                                                                                            |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1. Background script deletes the cookies and redirects Twitter                              | Fewest things to break, but Twitter isn't told, so old sessions stay in the account's session list                   |
| **2. The same, plus the request Twitter's own "Log out" button sends. Picked by the owner** | Also ends the session on Twitter's side. The request is undocumented and can change without notice                   |
| 3. A script inside the Twitter page                                                         | Can show a countdown on the page, but breaks with redesigns and stops when its tab closes, which is when it's needed |

Approach 1 was recommended. The owner chose 2, so the logout request is a requirement. Deleting the cookies is the fallback for when it fails, not a replacement for building it.

## Technical constraints

Manifest V3, plain JavaScript modules, no build step, no runtime dependencies, loaded unpacked _(call)_. It must work in Chrome and Brave, which are both installed on the owner's Mac.

| Fact                                                                                                                                                                          | What it means here                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| The background script stops after 30 seconds idle and loses its variables ([source](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)) | Keep all state in extension storage. Every step must be safe to repeat, so a half-finished trigger completes when the script next wakes |
| A closed tab's event gives its ID, not its address ([source](https://developer.chrome.com/docs/extensions/reference/api/tabs))                                                | Keep a list of open Twitter tabs                                                                                                        |
| Access to Twitter's sites is enough to read those tabs' addresses ([same source](https://developer.chrome.com/docs/extensions/reference/api/tabs))                            | Don't ask for the broad `tabs` permission. A tracked tab whose address is hidden has left Twitter                                       |
| Redirect rules don't affect pages produced by a service worker ([source](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest))                   | Twitter may have one, so also check tabs directly during a block                                                                        |
| Dynamic rules survive a restart, session rules don't (same source)                                                                                                            | Use a dynamic rule                                                                                                                      |
| Alarms can be lost or delayed, and don't wake a sleeping computer ([source](https://developer.chrome.com/docs/extensions/reference/api/alarms))                               | Recreate them on start. Saved times decide, not alarms                                                                                  |
| The cookies API skips partitioned cookies by default ([source](https://developer.chrome.com/docs/extensions/reference/api/cookies))                                           | Ask for them explicitly                                                                                                                 |
| Extension pages can't load in incognito tabs in the default mode ([source](https://developer.chrome.com/docs/extensions/reference/manifest/incognito))                        | Use the blank-page fallback. Stay in the default mode so there is one copy of the script                                                |

### The logout request

**Verified** on 2027-01-02 in Brave, against real Twitter. No official documentation was found.

- **Request:** a POST to `https://api.x.com/1.1/account/logout.json` with no query and an empty body.
- **What the extension sends:** the login cookies, an `x-csrf-token` header equal to the `ct0` cookie, and the fixed `authorization` value Twitter's website sends with its own requests. The website sends other headers too, such as `x-client-transaction-id`, but they weren't needed.
- **Origin:** Twitter accepted the request with the extension as its origin. No request rule is needed to rewrite it.
- **Result:** Twitter answered 200, the login cookie was gone, and the session disappeared from the account's session list.

One Twitter tab was still open during this check. The owner's final checks on real Twitter, in Chrome and Brave, then covered sending it after the only window was closed.

The `authorization` value identifies Twitter's website, not the owner. Read it from Twitter's own requests while a tab is open instead of writing it into the code, and save it so a logout at next launch can use it _(call)_. This needs the `webRequest` permission. Never log it or any cookie value.

## Testing

- The rules (time counting, triggers, block length, settings) live in one file with no browser calls, tested with Node's built-in test runner.
- Browser behaviour is tested with Playwright against a fake local Twitter. The owner approved Playwright as the only development dependency. It's needed because Node can't load an extension into a browser.
- The logout request and a full pass in Chrome and Brave are checked by hand on real Twitter, in a separate browser profile.

## Done when

1. With a 1-minute limit, viewing Twitter logs out and blocks within 1 minute 30 seconds. With Twitter in a background tab, no time is used.
2. With two Twitter tabs open, closing one blocks the other.
3. Going from Twitter to another site in the same tab starts a block.
4. Moving a tab, reloading, moving between Twitter pages, logging in to Twitter, and using "Sign in with X" on another site don't.
5. After a trigger, no Twitter cookies remain, in normal or incognito windows. A login from a normal window is also gone from the account's session list.
6. If the logout request fails or hangs, the cookies are still deleted and the block still holds.
7. During a block, Twitter can't be opened by address, link, bookmark or Back button, in normal or incognito windows.
8. Quitting and reopening during a block keeps the same end time. Quitting with Twitter open logs out at next launch.
9. Stopping the background script during a session or a block doesn't lose time or end the block.
10. Settings are locked during a block. Changes during a session apply from the next one.
11. When a block ends, Twitter opens again within 30 seconds and asks for a login.

## Left to the builder

File layout, storage format, the exact addresses of X's sign-in pages (check them on a real site), how time is sampled within the 30-second limit, wording of small messages, and the look of both pages beyond the sketch above.
