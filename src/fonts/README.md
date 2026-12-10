<!-- Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
     or distribute this software without written permission. -->

# Fonts

IBM Plex Sans (400, 600) and IBM Plex Mono (400), latin subset, as `.woff2` files: the same files as Salesforce
Capability Pack. Designed by IBM. The files come from the `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono`
npm packages. License: SIL Open Font License 1.1 (full text in `LICENSE-ibm-plex-sans.txt` and
`LICENSE-ibm-plex-mono.txt`).

`theme.css` loads them for the popup, the report and the log. The panel gets them from the service worker
(`sftl:fonts` in `background.js`). Nothing is fetched from the web. Letters outside the latin subset show in the
computer's own font.

The font files and license texts are third-party and have no license header of this project.
