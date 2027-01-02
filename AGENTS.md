# AGENTS.md

Chromium extension (Manifest V3) that logs the owner out of Twitter/X and blocks the site for a while, either when their viewing time runs out or when they close or leave a Twitter tab.

**Current state:** built and passing its automated tests. Only the logout request has been checked on real Twitter so far (in Brave). The full pass in Chrome and Brave is still to do.

## Commands

- `npm test`: the rules, in Node. Takes under a second.
- `npm run e2e`: the extension in a real Chromium against a fake Twitter. Takes about 5 minutes, because the timer tests use real time. First time: `npm install && npx playwright install chromium`.
- `npx playwright test triggers`: one file from `e2e/`.
- To load it by hand: `chrome://extensions` > Developer mode > Load unpacked > this folder.

## Source of truth

`docs/superpowers/specs/2027-01-02-twitter-session-limiter-design.md` says what to build and why. Read it before changing anything. If the code needs to differ from it, propose the spec change first.

## Rules

- Plain JavaScript modules. No build step and no runtime dependencies. Playwright is the only approved development dependency. Ask before adding another.
- Keep the rules (time counting, triggers, settings) in one file with no `chrome.*` calls, and pass the current time in, so they can be tested without a browser.
- Register event listeners at the top level of the background script, or the browser won't wake it for them.
- Save the block's end time before doing anything else in a trigger.
- Delete the cookies even if Twitter's logout request fails or hangs.
- Never log or print cookie values or the `authorization` header.

## Formatting

VS Code formats files with Prettier on save, so a file left formatted differently produces an unrelated diff the next time it's saved.

- Format each file you create or edit with Prettier's defaults plus `singleQuote` and `jsxSingleQuote`. Format the whole file, even when that touches lines you didn't change.
- This covers every file type Prettier supports except HTML, which VS Code formats with its own formatter.
- Run the Prettier bundled with the VS Code extension. This command uses the project's own Prettier config instead when there is one:

  ```sh
  node "$(ls -d ~/.vscode/extensions/esbenp.prettier-vscode-*/node_modules/prettier/bin/prettier.cjs | tail -1)" --config-precedence prefer-file --single-quote --jsx-single-quote --write <files>
  ```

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

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:

- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

# graphify

- **graphify** (`.claude/skills/graphify/SKILL.md`) - any input to knowledge graph. Trigger: `/graphify`
  When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.
