<!-- Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
     or distribute this software without written permission. -->

# SF Translation Locator

## Features and PRs
- Issue labels: `enhancement` and `group: <area>` (`lookup`, `editing`, `domains`, …). Bugs keep `bug` and get a group label too.
- Name the branch `<issue#>-<short-name>`. Start every branch from `origin/main`.
- A PR for one part of a feature split over several PRs starts with `Refs #N`, not `Closes #N`. Each extra issue a PR fixes needs its own `closes #M`.
- Bump the version in `manifest.json`, `package.json` and `package-lock.json` (two places) together.

## Tests
- The test files for what you changed: `node dev/need-jsdom.mjs` once, then `node --test <files>`. CI (`.github/workflows/test.yml`) runs the full suite, `npm test`, on every PR.
- Node 22.22.2+ (CI uses the newest 22; the quoted test glob needs Node 21 or newer). Tests of browser code need jsdom, which `node dev/need-jsdom.mjs` installs. Load the content scripts (`src/content.js` and the files before it in `manifest.json`) with `test/helpers/contentPage.js`, and the extension's own pages with `test/helpers/extensionPage.js`.

## Live tests
- Live tests run in a scratch org or dev org this chat claimed in the org tracker. This project's test setup is in `sf-dev-org` and the shared `sftl-*` orgs.
- A language change on the dev org admin is a write to shared setup: one session at a time, then set it back to en_US and confirm with a query.
- Several sessions can drive Sean's Chrome at once: close only the tabs you opened yourself.

## This repo is public
- No client or employer org names, real counts or real API names anywhere public: README, docs, issues, PRs, comments in src and tests, test file names, release zips. Examples come only from the dev org.
- Check every release zip and every PR text for those names before it goes out.
- Never push a branch, tag or bundle that holds history from before the 2026-12-13 repo restart (this includes everything from before the 2026-11-24 history rewrite).
- The old history is kept private, outside the repo (the project memory says where). Never publish it.
- The GitHub repo was deleted and made again from one clean commit on 2026-12-13. Do not do this again.

## Docs
- `README.md` is the user guide and is long: read only the section you need. The decision map (which text is translated where, coded in `src/locator.js`) is in `docs/decision-map.md`; change it together with `src/locator.js`.
