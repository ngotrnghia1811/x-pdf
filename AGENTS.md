# x-pdf

## Never

- Do not write into `/Users/you/git_repo/x-editor`. Read it only, as a reference for code and patterns.
- Do not import code from x-editor. Copy and adapt it.
- Do not read, print or commit the files in `.tls/`.
- Do not commit `pen-test-logs/` or `.opencode-v2/`.
- Do not add MuPDF.js (AGPL) or tldraw (license key, watermark).
- Do not change the bytes of the original PDF. Keep ink in the annotation layer until Export.
- Do not depend on Apple Pencil features such as pressure, hover or squeeze.
- Do not ask the user for a manual test that a script can do. Only a stylus test needs the user's hand.
- Do not commit or push unless the user says so.

## Stack

- Use TypeScript, pnpm, Vite, and Electron on the Macs.
- Use pdf.js 6.5.438, @cantoo/pdf-lib 2.11.1, and Yjs over the hub.
- Keep PDF files outside the Yjs document, under a SHA-256 fingerprint.
- Draw pen and highlighter strokes as a round-pen line: a center line with even width, round ends and round corners. The stylus sends no pressure (Q-A 5.2, Q-A 23.3).
- Put every user setting in the Settings window behind the cog button (Q-A 6.3).
- Excalidraw 0.18.1 for diagrams only.
- html-to-image 1.11 for the visual issue picture only.

## Checks

- Run `pnpm typecheck` and `pnpm test` after each code change.
- Check each build in a real Playwright browser, like `pnpm check:pen-test`.
- Run only the new check part and the parts of the changed files, for example `X_PDF_CHECK_ONLY=<part>`. Run no full `pnpm check:editor`. Run `pnpm check:desktop`, `pnpm check:sync` and `pnpm check:pen-test` only when the unit touches their code. If a WebKit step fails with "could not finish", run that part once more before you change code (Q-A 3:3.5).
- `pnpm check:desktop` builds the last commit for its install step. Commit first.
- A check or an install must never take the focus from the user's work (Q-A 12.1). Run each check command in the foreground of the shell and wait for its result (Q-A 22.4).
- Look at a screenshot with visual_inspect. Use overview first, then crop_cells with a finer grid (for example 8x8) or crop_box. If crop_box refuses its numbers, use crop_cells. Read a full image only when the crops are not enough (Q-A 20.6, Q-A 23.5).
- Finish one build step per round, with a check at the end of the step.

## Writing

- Write docs, commit messages and reports in STE plain English.
- Write sentences of at most 20 words. Use the imperative for steps.
- Do not use semicolons, em-dashes or emphasis words such as IMPORTANT.
- Use bullets 3 to 4 levels deep for detail.
- Search 2026 sources first in a survey.

## Guidelines

- `docs/manual.md`: pen test, certificate, iPad steps, report lines, checks, files. Code: `packages/pen-test`, `scripts/check-pen-test.mjs`.
- `docs/manual.md`: the editor (start, iPad steps, use, offline), checks, files. Code: `packages/editor`, `packages/hub`, `scripts/check-editor.mjs`.
- `docs/manual.md`: the Mac app (install, hub switch, folder link, Settings), checks, files. Code: `packages/desktop`, `scripts/check-desktop.mjs`, `scripts/install-macs.mjs`.
- `docs/manual.md`: the visual issue tool (the round button, storage, hub routes, checks, commands for aki-main), section "Visual issues". Code: `packages/editor/src/issues`, `packages/hub/src/visual-issues.ts`, `packages/hub/src/visual-issues-routes.ts`, `scripts/check-editor-visual-issues.mjs`.
