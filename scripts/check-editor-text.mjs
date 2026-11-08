// The browser steps of unit 3.1: the empty pages repair, the highlight look, hold
// to grow, text boxes, select text and comments. check-editor.mjs runs them after
// the lasso steps, once for each browser, and passes its helpers in `kit`.
//
// WHY a file for each part: this file only orders the parts. Each part keeps its
// own helpers in its own file.

import { checkHighlight } from "./check-editor-highlight.mjs"
import { checkRecovery } from "./check-editor-recovery.mjs"
import { checkTextBox } from "./check-editor-textbox.mjs"
import { checkItems } from "./check-editor-items.mjs"

export async function checkText(name, page, shot, kit) {
  await checkHighlight(name, page, shot, kit)
  await checkTextBox(name, page, shot, kit)
  await checkItems(name, page, shot, kit)
  await checkRecovery(name, page, shot, kit)
}
