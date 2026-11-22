# Changes

Each entry names the unit, the Q-A records that it rests on, and the last commit. The newest entry comes first.

## 2026-11-20 Unit 4.9 x-pdf tools in a diagram (8cc9d77)

- Pen, Highlighter, Eraser, Lasso, color pins and sizes of x-pdf work in a diagram (Q-A 2:3.3, Q-A 2:4.3).
- A pen line becomes a hand line of even width at pen up. Hold to shape makes a normal Excalidraw shape.
- The eraser and scribble to erase remove only hand lines, never a box, an arrow or a text (Q-A 2:3.3).
- Builder choices kept: the x-pdf tool is off when a diagram opens, no Lock and Hide, floating mode hides the top bar (Q-A 2:5.2).
- aki-main fix: the editor check accepts a failed byte fetch while it stops the hub on purpose.

## 2026-11-20 Unit 4.8 diagrams in x-pdf (6178b94)

- The file list has a Diagrams part with the oc2 diagrams of all projects on both Macs (Q-A 2:1.3, Q-A 2:1.4).
- Excalidraw 0.18.1 opens a diagram full screen. Save and Back save one version with the author "you" (Q-A 2:1.5).
- Offline copies, queued saves, and a clash bar with "Keep mine" and "Load the new version" (Q-A 2:1.5).
- The my-mini runs x-pdf as a client of the MacBook hub (Q-A 2:1.7).
- aki-main fix: install-macs keeps the X_PDF_ variables of the checks out of the real app.

## 2026-11-13 Unit 4.7 polish 5 (599beb0)

- No glide after a pinch. The zoom stays open while the fingers rest, with a safety timer of 3 s. The page under the fingers renders first (Q-A 25.5).
- Size steps of 0.2 with "-" and "+" buttons. A second tap on Fit width returns to the zoom and place before it (Q-A 25.6).
- High contrast theme. Floating toolbar in Settings, Toolbar, Floating (Q-A 25.6, Q-A 25.7).
- aki-main fix: the floating Rotate button has its own circle arrow icon.

## 2026-11-12 Unit 4.6 scribble to erase (b314b9d)

- A scribble over ink deletes it at pen up. The PDF's own text never changes. Switch in Settings, Display (Q-A 24.3).

## 2026-11-10 Unit 4.5 pen, taps and sharp zoom (9448699)

- Two-finger double tap undoes, three-finger double tap redoes (Q-A 23.2).
- Own round-pen line replaces perfect-freehand. A pen tap makes a dot (Q-A 23.3).
- A detail layer keeps the page sharp above the canvas cap (Q-A 23.4).

## 2026-11-09 Units 4.3 and 4.4 (68ddfd1)

- Markdown import in the Mac app with pandoc, xelatex and mmdc (Q-A 19.3 to 19.5).
- Move and corner knobs, longer size slider, resizable panels, search match list, toolbar parts, Export button (Q-A 21.2).

## 2026-11-08 Units 3.1 to 4.2 (1eec9bd)

- Text boxes, Select text, comments, multiply highlights, hold to grow (Q-A 15.5 to 16.3).
- Fix of the white iPad pages: a pinch that lifted one finger first never ended the zoom (Q-A 17.6).
- Pictures with crop (Q-A 17.3). Recent list (Q-A 18.4). Polish 3: faster undo, My notes search, lasso on any part, visual sweep (Q-A 19.2).

## 2026-11-07 Units 1.5 to 2.2 (a90d200)

- Side panel, page tools, search in a PDF (Q-A 10.2 to 10.4).
- Export, new notebook, Keep ink copies. Checks never take the focus (Q-A 12.1, Q-A 12.5).
- Icon toolbar, color picker with pins, themes, page select mode (Q-A 13.4).
- Lasso, hold to shape, lasso Screenshot (Q-A 14.4).

## 2026-11-06 Pen test and units 1.1 to 1.4 (4354140)

- Pen test on both iPads (R32). Editor page with groups and offline storage.
- Hub with live strokes and offline merge. Mac app with the in-process hub and the PDF folder.
- Size slider, Lock, Settings, file list with color tags and drag to move (Q-A 7.4, Q-A 8.4).
