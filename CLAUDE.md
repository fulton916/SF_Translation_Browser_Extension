<!-- Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
     or distribute this software without written permission. -->

# SF Translation Locator

## Features and PRs
- Planned work: one GitHub issue per feature, labels `enhancement` and `group: <area>` (`lookup`, `editing`, `domains`, …). Bugs keep `bug` and get a group label too.
- One feature = one issue + one branch + one PR. Name the branch `<issue#>-<short-name>`.
- Every PR body starts with `Closes #N` (or `Refs #N` for one part of a feature split over several PRs). Each extra issue a PR fixes needs its own `closes #M`.
- Tests: while working and before merge, run only the test files for what you changed: `node dev/need-jsdom.mjs` once, then `node --test <files>`. CI runs the full suite (`npm test`) on every PR, so don't run `npm test` locally; wait for CI. Node 22.22.2+ (CI uses the newest 22; the quoted test glob needs Node 21 or newer). Tests of browser code need jsdom, which `node dev/need-jsdom.mjs` installs. Load browser code with `test/helpers/contentPage.js`. Bump the version in `manifest.json` and `package.json` together.
