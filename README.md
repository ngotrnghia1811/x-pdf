# x-pdf

x-pdf is a PDF ink editor for the Macs and iPads of one user. This repository holds two parts:

- The editor (step 1, units 1.1 to 1.5, and unit 2.1): a web page that lists PDFs in groups and lets you draw on them. It has a side panel with page tools, and a tool panel with search and Export. It makes notebooks and writes a new PDF with the ink drawn in. It keeps the PDFs and the ink on the device, works offline, and syncs through the hub on the Mac.
- The pen test (step 0): a diagnostic page for the stylus.

## The editor

### Start the editor on the Mac

1. Run `pnpm install` in this folder.
2. Run `pnpm editor`.

The command makes the certificate if it is missing, builds the page, and starts the server. It prints two groups of addresses:

- The editor: `https://my-mac.local:17028/` and the same page by IP address.
- The setup page: `http://my-mac.local:17027/` and the same page by IP address.

Press Ctrl+C to stop the server. The environment variables `X_PDF_HTTPS_PORT` and `X_PDF_HTTP_PORT` change the ports.

The same server is the hub for sync. It keeps its data in `~/Library/Application Support/x-pdf/hub`. The environment variable `X_PDF_DATA_DIR` changes the folder. The server prints the folder at start.

### Open the editor on an iPad

The iPads already trust the CA. If a new iPad does not trust it, open the setup page and follow its steps.

1. Open `https://my-mac.local:17028/` in Safari.
2. Tap Share, then tap Add to Home Screen.
3. Turn on Open as Web App, then tap Add.
4. Open x-pdf from the Home Screen.
5. Tap Add PDF and pick one or more PDFs in the Files app.

### Use the editor

- File list:
  - Groups come first, then PDFs. Each list is A to Z by name until you pick another kind with the sort button (see "Sort button") or move a row in it (see "Drag to move"). Trash is at the bottom.
  - Each level of nested groups moves the rows right by one step of 44 px (unit 4.13, Q-A 2:15.2, Q-A 2:16.5). A thin guide line runs in the middle of each step. This holds in the Diagrams part too.
    - A long name gets its "..." a little earlier, most on the iPad mini 5.
  - A PDF row shows a small picture of page 1, the page count and the date of the last change.
    - Each device makes its own pictures, one at a time, visible rows first. They do not sync.
    - The date is the time of the last ink change, or the time when the PDF came in. Each device writes it at most once a minute per PDF.
  - New group makes a group at the top level.
  - New notebook (next to Add PDF) asks a name and a page kind: Lined, Grid or Blank. It makes a real 1-page PDF of A4 size (210 x 297 mm) in the selected group.
    - The notebook is a normal PDF. It syncs, it has a file in the Mac folder, and every page tool works on it.
    - The "+" at the end of the Pages tab adds a page of the same kind as the notebook. A PDF that came from outside gets blank pages.
    - Lined and grid lines are vector lines in the PDF page, with the same look as the lined and grid pages that you add to any PDF.
  - The menu of a group has New subgroup, Rename, Color tags and Delete. Delete moves the contents of the group to its parent.
  - The menu of a PDF has Rename, Move to group, Color tags, Export and Delete. On a Mac it also has Show in Finder.
  - Color tags: 7 colors like Finder. A PDF or a group can have more than one. The tags sync to all devices.
    - The Mac app does not copy them to the Finder tags.
    - A tagged row has a light tint of its first tag color, on a group and on a PDF, closed or open, also in Recent and in a found list (Q-A 2:8.5). The dots stay.
      - The first tag is the first in the order of the colors (red, orange, yellow, green, blue, purple, gray).
      - A selected row shows the selected color over the tint. A Mac folder and a project folder of the Diagrams part have tags too (see "Color tags on the Diagrams folders").
      - Each theme has a `tintMix` share (15 or 18 percent). The text and the muted text read at 4.5 to 1 on the tint of every tag color in every theme (`themes.test.ts`).
      - An open tagged folder tints one block: its own row and every row inside it (unit 4.11, Q-A 2:10.2 line 4). A closed folder tints only its own row.
        - A row inside with its own tag shows its own tint. A tagged open subfolder starts its own block with its own color (`blockTag` in `tags.ts`).
        - The selected color stays on top. Recent and a found list show only the own tint of a row, never a block.
      - A tagged folder icon takes the first tag color of its folder, in every theme (Q-A 2:10.2 line 6). An untagged folder icon stays blue. In High contrast it is white.
        - A tag color that reads under 3:1 on the tint moves toward the text color in steps of 5 percent (`folderIconColor` in `themes.ts`). The icon then reads at 3:1 on the tint and on the selected color (`themes.test.ts`).
  - Color tags on the Diagrams folders (unit 4.13, Q-A 2:15.2, Q-A 2:16.5 line 1):
    - A Mac folder and a project folder of the Diagrams part have the "..." menu with one item, Color tags. It opens the same 7 colors.
    - The tint block and the folder icon color follow the rules above. An open tagged Mac folder tints its project folders and its diagram rows. A tagged project folder starts its own block.
    - The tags sync to every device, as a plain list in the map `folders` of the room `diagrams` (see "How sync works"). The oc2 diagram files stay unchanged.
    - A diagram row has no menu and no tag of its own.
  - A folder row has 0.5rem more space above and a darker line below it (Q-A 2:8.7 line 2). This holds for a group, and for a Mac folder and a project folder of the Diagrams part. A PDF row keeps its 56 px.
    - The size is in rem, so the UI scale of Settings scales it. Each theme has a `folderLine` color that is darker than its row line and calmer than its panel line.
  - Search: type in the search box to find PDFs by name. Case and accents do not count. Each match shows its group path.
  - Content search (unit 4.13 part 3, Q-A 2:17.4, Q-A 2:18.2, Q-A 2:18.3): a switch under the search box with two parts, "Names" and "Content".
    - "Names" is the search above, and it is the default. Each device keeps its choice (localStorage key `x-pdf.list-search-mode`). The switch looks like the "PDF text" and "My notes" switch of the tool panel.
    - "Content" finds a word in the printed text of the PDFs. The search box then says "Search PDF content".
      - The result has one row for each PDF with a match. The row shows the group path and the number of matches, for example "5 matches".
      - Under the row are up to 3 lines of text around a match, with the word in bold and a page label such as "p. 27". The bold word keeps the letters of the PDF.
      - PDFs with the most matches come first. Equal counts go A to Z by name.
      - A tap on a line opens the PDF at that page. The tool panel search opens with the word, and the page shows the word marked (the same marks as "PDF text").
      - The color dots filter the results, as they do for names. The sort button does not change them.
      - The search finds the whole phrase that you type, in that order, like the search inside a PDF. It is not a search for words in any order.
    - The rules are the rules of the search inside a PDF. Case and accents do not count. Deleted pages and blank, lined and grid pages are skipped. A joined page counts with the text of its own PDF.
      - It does not read handwriting, text boxes, comments or diagrams. A scanned PDF with no text gives no match, and x-pdf has no OCR.
      - The Trash is not searched.
    - Each device reads the text of each PDF once, in the background, one PDF at a time.
      - The line "Reading the text of N of M PDFs" shows under the search box until the reading ends. A search during that time finds what is read so far.
      - A PDF whose bytes are not on this device yet shows in the line "N PDFs not on this device yet". The reading starts when the bytes arrive.
      - The reading pauses while a PDF or a diagram is open, and goes on when the list shows again. It never blocks the list or the pen.
      - The reading starts a job only at a quiet moment: no touch, pen, key or wheel input for 1 second, and the page is not hidden. WHY: the reader must not compete with the list or the pen (Q-A 2:18.3).
      - The reading uses only the text of pdf.js. It draws no page and uses no canvas, and it frees each pdf.js document after its read. WHY: the M1 iPad logged a canvas over its limit before (Q-A 2:18.3).
    - The text stays in the IndexedDB database `x-pdf-content-text` of the device. WHY not in `x-pdf-files`: the cleanup of PDF bytes deletes each key that the library does not name (see "Diagrams").
      - The store `texts` has one record for each PDF, keyed by its SHA-256. A changed PDF has a new fingerprint, so it is read again by itself. An unchanged PDF is never read twice.
      - The store `plans` has the page plan of each PDF: which page of which PDF each page of the view comes from. A page delete, a page move or a joined page makes a new plan, a few seconds after you close the PDF.
      - The text of a PDF that you delete stays while the PDF is in the Trash, so Restore needs no new read. Empty Trash removes the text.
      - The check prints the stored size: the characters, the bytes of the text records and the bytes of the plans (LSR-7).
    - The text is not synced. Each device reads its own copy, because the bytes of the PDFs are on each device.
  - Tap a color dot under the search box to show only the items with that color. Tap it again to show all. Search and color work together.
  - Sort button (unit 4.13, Q-A 2:16.5, Q-A 2:17.2, Q-A 2:17.3): a button with two arrows in the file list bar, right of the color dots.
    - A tap opens a menu with 5 kinds and "Reverse order". A check mark shows the kind in use. It works with a finger, with the pen and with the mouse.
    - The kinds:
      - Name: A to Z. This is the default on every device, and it is the order of earlier versions.
      - Date changed: the newest change first. A PDF with no change uses the date when it came in.
      - Date added: the newest PDF first (the day it came into x-pdf).
      - Type: notebooks first, then PDFs. Each kind is A to Z by name.
      - Custom: the order that you made by drag (see "Drag to move"). It syncs to every device.
    - A folder takes the newest date of the PDFs inside it, at any depth. A folder with no PDF has no date and comes after the folders with a date, A to Z by name. A folder has no type, so Type keeps the folders A to Z.
    - Folders stay above PDFs in every kind, and the kind sorts the folders and the PDFs at every level.
    - "Reverse order" (the note of Q-A 2:17.2) turns the kind around: Name is Z to A, dates go oldest first, and Type puts PDFs before notebooks. Folders stay above PDFs, and equal dates stay A to Z by name.
      - A check mark shows it. In Custom the line is grey and a tap does nothing, and the menu stays open. A tap on Custom clears Reverse.
    - Each device keeps its own kind and Reverse (localStorage key `x-pdf.list-sort`). Only the order of Custom syncs.
    - The button shows the accent color when the kind is not Name or Reverse is on. The title of the button says the kind, for example "Sort: Date added, reversed".
    - Recent keeps "last opened". The Diagrams part keeps its own order. A found list (search or color) keeps its order, so the button has no effect there.
  - Drag to move: on an iPad, press and hold a row, then drag it. On a Mac, drag with the mouse. This works for a group and for a PDF (unit 4.13, Q-A 2:15.2, Q-A 2:16.5 line 2).
    - Drop on the middle of a group to put the item inside it, as before.
    - Drop on a line between two rows to put the item at that place. A blue drop line with a dot shows the place while you drag.
      - The line sits in the gap between two rows. A group has a line above and a line below. A PDF row has a line above (upper half) and below (lower half).
      - Where one gap fits several levels, the pointer decides. Move it left for a higher level and right for a deeper level. A line in another group moves the item into that group.
      - A line shows only next to rows of the same kind. A group goes between groups and a PDF goes between PDFs. To put an item in an empty group, drop on the middle of the group.
      - No line shows where the item would stay in the same place, or where a group would go into its own subgroup.
    - Drop on "Top level" at the top of the list to take the item out of all groups.
    - A group cannot move into itself or into its own subgroup.
    - The order syncs to every device. The names of the folders and files on the Mac disk do not change, because Finder has no order (see "The PDF folder").
    - Until you move a row in a level, that level keeps the order A to Z. After the first move in a level, a new group or PDF in that level goes at the end.
    - A drop on a line while another kind is in use switches the sort to Custom at once, and a message says "Sort: Custom" (Q-A 2:17.3 line 4). So a drag never seems to do nothing.
      - The drop goes to the line where you dropped it. The rows of that level keep the order that you saw, and the dragged row is at its new place.
      - The other levels keep the order that Custom shows for them (their own keys, else A to Z).
      - A drop on the middle of a group and a drop on "Top level" do not switch the kind.
    - Recent keeps its own order (last opened). The Diagrams part keeps its own order. Rows of a found list drop only inside a group.
  - Delete moves a PDF to Trash. Trash has Restore and Empty Trash.
  - Recent: a part above the groups with the last 8 PDFs and diagrams that this device opened, newest first (Q-A 18.4, Q-A 2:8.7).
    - Each row looks like a normal row (picture, name, pages, date) and also shows its group path. Tap the heading to fold the part.
    - A diagram counts as opened when its view opens. Its row shows the icon, the title, the version, the date and "Mac > project". A tap opens it, also with no hub when this device has a copy.
    - The menu of a Recent diagram row has only "Remove from Recent". The row has no drag. The diagram stays in the Diagrams part.
    - A diagram id stays in the list while the diagram list is not here yet. WHY: a start with no hub and no copy would lose the id for good. After the list is here, the next open drops the id of a diagram that is gone.
    - Each device keeps its own list and its fold state in localStorage. They do not sync. The iPad shows what you opened on the iPad.
    - A PDF counts as opened when its view opens. This includes a new notebook and a new PDF. Adding a PDF does not count.
    - Open a PDF again and it moves to the top. There is no duplicate.
    - The list holds ids, so a rename or a move shows at once. A PDF in the Trash leaves the part and comes back with Restore while it is still among the last 8. After Empty Trash it is gone.
    - The menu of a Recent row has the items of a normal row and "Remove from Recent". That item removes only the Recent row. The PDF stays in its group.
    - A drag from a Recent row moves the PDF like a drag from its normal row.
    - The part hides while the search box has text or a color filter is on. It also takes no space when the list is empty.
    - The Trash is a part at the bottom of the same list, not a separate view. The Recent part stays at the top when the Trash is open.
  - New PDFs go to the selected group. On a Mac you can also drag a PDF onto the window.
- Build version on the top bar (unit 4.12 part B, Q-A 2:12.1, Q-A 2:14.3):
  - A small gray text at the right end of the top bar shows the commit of the build, for example `414cbbd`.
    - It shows on the file list, in a PDF and in a diagram, on the Macs and on the iPads.
    - It is a plain text, not a button. A tap on it shows its sentence in a toast and does nothing else.
    - The folded bar of a PDF and the floating bar have no version text.
  - When a newer build waits on the iPad, the text turns orange and reads `414cbbd, update ready`.
    - Close x-pdf fully and open it again. The new build loads at the next open.
    - The page never reloads by itself, and it never drops a stroke. The old build keeps running until you close it.
    - The page looks for a new build when it opens and each time it comes back to the front.
    - The Mac app has no service worker. It gets a new build with each install, so it shows only the commit.
  - The text never pushes a button off the bar.
    - In the PDF bar the text is the last item. A full row sends it to a row of its own at the right end. No button changes its row.
    - In the file list bar and the diagram bar the text hides when it does not fit. No button moves.
    - On a row with room the buttons of the right group move left by the width of the text.
  - The code is `app/build-badge.ts` (the element, its fit and its toast) and `app/build-update.ts` (pure: the text and the watch of the service worker registration).
    - A first visit has no older worker. The first worker passes through "waiting" for a moment, and the watch ignores it.
- PDF view:
  - The stylus draws on the iPads. One or two fingers scroll. Two fingers zoom when their distance changes by 8 percent or more. Touches do nothing while the pen is down (Q-A 17.6).
    - When one finger lifts, the zoom ends and the other finger scrolls. A pinch never starts a fling (Q-A 25.5).
      - Resting fingers keep the zoom open. A 3 s safety timer ends a zoom when a lift event is lost.
      - One-finger scrolling keeps its glide. A touch with two or more fingers never glides, also a small pan that stays under the 8 percent zoom start (Q-A 2:8.7).
      - Each glide start logs the finger count and the speed to the private hub client log, for example `glide|start, fingers 1, speed 1.75 px/ms`. A refused glide logs nothing.
    - WHY: before this fix a pinch that lifted one finger first never ended the zoom. No page rendered again, so the other pages stayed white on the iPads (Q-A 15.4, Q-A 17.6).
    - During a pinch the app scales the shown pages as one picture (a CSS transform on the page column). It does no layout and no page render per finger move (Q-A 19.2 line 7).
      - When the zoom ends, the app removes the transform, lays out the pages once and renders them sharp. The point between your fingers stays put.
      - The pages look soft during the pinch. The page under the fingers renders first after the lift, then nearest neighbors.
      - The note icons, lasso box and text editor hide during the pinch. They return after the lift.
      - Each pinch logs zoom, both scroll positions, "fling no" and lift-to-sharp time to the private hub client log. The text is true because a pinch never glides.
      - Pen down during a pinch ends the zoom first. Ctrl+wheel, a trackpad pinch and the Safari gesture events use the same path.
  - The page takes a contact as the stylus when Safari reports a pen, when the Touch has touchType `stylus`, or when the contact is 1 px or smaller. WHY: Safari can report the stylus as a finger, for example after a color tap.
  - Pen and highlighter strokes use an even-width center line with round ends and joins (Q-A 23.3).
    - Light curves soften freehand samples. Each curve reaches its real last point, so the tip does not trail.
    - A pen tap makes a round dot as wide as the line. Only the highlighter can grow during a hold.
    - A lift within 2 screen pixels of the last sample adds no point. WHY: small lift movement can make a hook.
    - The live pen adds only new pieces. Saved strokes, remote strokes, page pictures and Export use the same geometry.
    - A saved stroke draws as one path. WHY: separate pieces left thin seams at their joints, visible at 4x zoom.
    - Predicted points stay out. WHY: a later real sample can take back guessed ink and cause flicker.
  - On a Mac, a mouse or trackpad drag draws with the pen tool. Pinch or Ctrl+wheel zooms.
  - The size slider sets the size of the current tool. Each tool keeps its own size on this device.
    - The slider is at least 240 px long on the screen (Q-A 21.2).
    - Pen runs from 0.4 to 8 and highlighter from 4 to 30, each in steps of 0.2 (Q-A 25.6).
      - Eraser stays at 4 to 40 screen px, in steps of 1. Text size stays unchanged.
      - Minus and plus change one step. Each button has a 44 px touch area.
      - Pen and highlighter show one decimal. Eraser shows a whole number. Saved sizes move to the nearest step.
      - There is no color dot (Q-A 19.2 line 3).
    - Old strokes keep their width.
  - The eraser has two modes: whole stroke and part of a stroke.
  - Highlights multiply with the PDF page. Letters stay dark, also under overlapping marks.
    - Hold the highlighter still for 0.6 seconds to grow its width. It reaches full size 1 second later. Move to stop the growth (Q-A 19.2 line 2).
    - Lift the pen to reset the width to the slider value. A mouse hold works too.
  - Text boxes: choose T, then tap the page with the stylus, finger or mouse and type.
    - Tap outside to finish. Tap a box with T to edit it again.
    - Noto Sans is the font on screen and in Export. It covers Vietnamese and works offline.
    - The slider sets 8 to 48 points, starting at 14. The color button and pins set the color.
    - Text wraps inside the box. Drag the right edge handle to change its width.
    - One edit session is one undo step. Size, color and width changes have their own steps.
  - Select text is separate from the freehand highlighter. Drag over the PDF words to highlight them at once.
    - The ends snap to whole words. Backwards and multi-line drags work too.
    - The words of one line join into one bar. A sans font measure finds the word edges inside a PDF text run. The search marks use the same measure.
    - The menu has Copy text, Color and Delete. Tap an existing mark to open its menu again.
    - Color uses the highlighter pins. The select tool keeps its own current color.
    - A scanned page has no words to select. There is no OCR.
  - Comment: choose the note button and tap the page. A note icon and a typing card appear.
    - Tap outside to close the card. Tap its icon with any drawing tool to reopen it.
    - Delete removes the comment. There are no authors, replies or comment lists.
    - Export writes real PDF comments that Preview and Acrobat can open, not flattened comment text.
  - Picture: choose the picture button after Comment. Choose a photo, camera picture or file on the iPad.
    - On a Mac, choose a file. You can also drop a picture onto a page or paste an image.
    - Paste inside an open text box stays with the text editor. Lock blocks picture insertion.
    - PNG, JPEG, WebP and GIF work. Only the first GIF frame stays.
    - A long side over 2048 pixels shrinks to 2048 pixels. Transparent pictures stay PNG. Other pictures become JPEG at quality 0.9.
    - A picture starts at the page center, within half its width and height. A drop uses its drop point.
    - Pictures sit above the PDF and template lines, under highlights and ink. Text and comment icons stay on top.
    - With Lasso, tap a picture or loop over any part of it. Move it or resize it with a corner.
      - Resize keeps its shape. Duplicate and Delete each have one Undo step.
      - For one picture, choose Crop. Drag any of its four edges. Choose Done to save one Undo step.
      - Esc or a tap outside cancels. A later crop can widen the picture again. The full picture stays stored.
    - Export and Keep ink copies embed cropped pictures under the ink. Lasso Screenshot includes their pixels.
    - If decoding fails, the app shows "This picture could not be read." The page stays unchanged.
  - If a PDF page fails to render, it shows "Page did not load. Tap to try again."
    - Tap the note to retry. A timed-out render restarts the PDF worker and reopens cached PDF bytes.
    - The canvas budget is 64 million pixels on touch devices and 400 million on desktops.
    - Near pages render again as you scroll. The saved PDF and ink stay on the device.
    - Error lines go to `logs/client.log` in the hub data folder. They hold no PDF text or comment text.
  - Above the whole-page canvas cap, one sharp detail layer covers the visible area of the middle page (Q-A 23.4).
    - It draws the PDF, pictures, highlights, text boxes and pen at the device resolution, with a 48 screen pixel margin.
    - It starts about 0.2 seconds after scrolling or zooming stops. It never renders during a pinch.
    - The softer whole-page picture stays underneath. WHY: scrolling must show the page before its new sharp picture is ready.
    - New ink redraws the detail ink. The live stroke uses screen-sized canvases at device resolution, also at 4x.
    - Its pixels count in the canvas budget. Whole-page pictures yield resolution to keep the visible part sharp.
    - Fit width, a page leaving the view and closing the PDF free the detail layer.
  - Hold to shape: draw a line, a box, a circle or an oval, then hold the pen still for 0.5 s at the end.
    - The stroke turns into a clean shape at once, while the pen is still down. Lift the pen to keep it.
    - Resize (unit 4.12, Q-A 2:12.4): keep the pen down after the snap and move it. The shape follows the pen until the lift.
      - A box, a circle or an oval grows or shrinks around its center. The ratio of its sides and its angle stay, so a square stays a square and a circle stays a circle.
        - The size follows the distance of the pen from the center. The pen at the place of the snap gives the first size.
        - The shape never turns. WHY: you did not pick "Also turn it" (Q-A 2:12.4 line 1).
      - A line keeps its start. The other end follows the pen. A line within 3 degrees of horizontal or vertical still snaps to it.
      - The shape changes only after the pen moves more than 4 screen px from the place of the snap. A shaky hand changes nothing.
        - After that the shape follows the pen at all times. The pen back at the place of the snap gives the first size again.
      - The shortest side of the shape is at least 12 screen px. WHY: a scale of 0 would write a dot.
      - The width of the line stays the same.
      - One Undo removes the whole shape, not each step of the resize.
      - The other screens show the new size live. Each move sends the shape again in the live message with `reset`. The live shape has only the corners of a box and the two ends of a line. The saved stroke has the dense points of every shape.
      - It works with the pen, the highlighter line and the mouse. It works in a diagram too (see "Diagrams").
      - The code is `ink/shape-resize.ts` (pure) and `LiveStroke.reshape`. A move before the snap costs no new work.
    - If no shape fits, nothing changes. The detector refuses writing, zigzags, scribbles, spirals and half circles. A missed shape costs less than a false shape.
    - Why a hold did not snap (unit 4.12 part C, Q-A 2:12.4 "also sometime the snapping does not work?", Q-A 2:14.4): x-pdf writes one line in the hub log for each hold that does not snap. A diagram writes the same lines.
      - The line has the kind `shape-miss`. For example `shape-miss pen size=158x158 rule=box-error value=12% limit=6.5% also=oval-error:14.1%/6%`.
        - The hub log is `~/Library/Application Support/x-pdf/hub/logs/client.log`. The client log keeps its cap of 200 lines for each hour.
      - `pen` or `highlighter` is the tool. `size` is the width and the height of the stroke in screen px.
      - `rule` names the rule that refused the stroke. `value` is the number that the stroke had. `limit` is the number that the rule allows.
        - Many rules can refuse one stroke. The line shows the rule that came nearest to a pass: the smallest value divided by its limit, or the limit divided by the value for a rule with a lowest limit.
        - `also` shows the nearest oval rule when a box rule shows, and the nearest box rule when an oval rule shows. WHY: the stroke can be a box or an oval, and the rule to change depends on which one you meant.
        - A rule with no number (`box-degenerate`, `oval-fit`, `no-scale`) shows `rule=<id>` only.
      - A pen that moves after a pause writes `rule=hold-moved value=<moved>px limit=4px paused=<ms>ms shape=<kind or none>`.
        - The pen was still for 300 ms or more, then it moved more than 4 px. The 4 px move starts the hold timer again, so the stroke does not snap.
        - `shape` is the kind that the stroke looked like at that moment (`box`, `ellipse`, `line`) or `none`. A line with `shape=none` is a pause in a plain stroke.
        - It writes once for each stroke. A stroke with no such pause writes nothing, so normal writing does not fill the log.
      - A hold that snaps writes no line.
      - No snap limit changed with this unit. After your try, aki-main reads the log and proposes one rule change with the numbers.
      - The rule ids, with the unit of `value` and `limit`:
        - `few-points` (points, lowest 3) and `no-scale` (the view has no size).
        - `path-short` (px, lowest 40): the whole path is shorter than the smallest shape.
        - `line-short` (px, lowest 40): the two ends are closer than the smallest shape. `line-bow` (percent of the chord, highest 6 or 16 px): a point is too far from the line. `line-path` (times the chord, highest 1.15): the path is much longer than the chord.
        - `close-gap` (percent of the path, highest 20): the end is far from the start.
        - `turns-low` and `turns-high` (turns around the center, lowest 0.85 and highest 1.4): a half circle or a spiral.
        - `box-sides` (points on the side with the fewest, lowest 2). `box-error` (percent, highest 6.5). `box-size` (px, lowest 40). `box-aspect` (percent, lowest 10). `box-degenerate` (the points have no area).
        - `oval-fit` (no oval fits). `oval-error` (percent, highest 6). `oval-size` (px, lowest 40). `oval-aspect` (percent, lowest 10).
        - `hold-moved` (px, highest 4).
      - The highlighter tries only a line, so its lines have `line-` rules. A highlighter loop shows `line-short`.
      - The code is `ink/shape-miss.ts` (the rules and the text), `explainShape` in `ink/shape-detect.ts` and `ink/shape-log.ts` (the log). `detectShape` and `explainShape` use one code path, so a stroke that snaps never writes a line.
    - A line within 3 degrees of horizontal or vertical snaps to it on the screen. A box or an oval within 3 degrees of the axes snaps too. A turned box stays turned.
    - The highlighter makes only a straight line. A highlighter circle stays as drawn. Use it to mark one line of text.
    - The mouse on a Mac works the same way, with the button held still. There is no shape tool.
    - The other screens show the clean shape while you hold. A device with an older build skips the new live message and shows the stroke at pen up.
    - A shape is a normal stroke with the extra field `shape` (`line`, `box` or `ellipse`). `v` stays 1, so an older build draws it as a normal stroke.
      - A shape keeps its exact corners without smoothing. `ink/stroke-line.ts` shares its center line across screen and Export.
      - The corner has a round join of half the line width.
      - The eraser, the lasso, Export, undo and sync work on a shape. A part erase makes normal pieces that keep the field `shape`, so a box keeps sharp corners.
  - Scribble to erase (unit 4.6): scribble over your own ink with the pen to delete it (Q-A 23.3, Q-A 24.3).
    - It works with the Pen tool only, with the stylus on an iPad or the mouse on a Mac. The highlighter never erases.
    - A scribble is one stroke that goes back and forth at least 3 times in a narrow band. The band can be horizontal, vertical or slanted.
      - The detector reads the path in screen pixels, so the feel is the same at every zoom. It runs once at pen up (`ink/scribble-detect.ts`).
      - It finds the main axis of the points and cuts the path into passes along that axis. A pass is a run in one direction.
      - A turn counts when the pen goes back by 20 percent of the length. The length is at least 36 screen px.
      - Each inner pass is at least half the length, so the passes lie on top of each other. The band across the passes is at most 45 percent of the length.
      - WHY it refuses so much: a false erase loses your writing. A missed scribble only leaves a zigzag that you can undo. When in doubt, the stroke stays.
      - It refuses the letters m, w, n, u, e and l, a cursive word and rows of loops, a zigzag with 2 turns, a spiral, a circle, a box, a check mark, a line and a dot.
      - It refuses hatching that moves across the paper while it goes up and down. WHY: that stroke is shading, and shading must stay (Q-A 24.3 line 8). Many separate parallel strokes are separate strokes, so they never erase.
      - A dense up and down scribble in a narrow band counts, because it looks like a scribble. You can undo it.
    - At pen up, the app deletes what the scribble covers and does not save the scribble.
      - What goes: each pen or highlighter stroke and each text highlight that the scribble touches and whose middle lies inside the scribble area.
      - The middle of a stroke is the center of its bounds. The middle of a highlight is the center of all its word boxes.
      - The scribble area is the convex hull of the scribble, grown by half the line width.
      - WHY the middle: a long line that the scribble only crosses must stay. Its middle lies far away.
      - What stays: text boxes, comments and pictures. Delete them with the Lasso. The printed PDF text always stays.
      - If the scribble covers no ink, it stays as a normal stroke, so you can still draw a zigzag.
    - One Undo (a button, Cmd+Z or a two-finger double tap) brings back all deleted ink. Redo deletes it again. The other screens show the change at pen up.
      - A scribble that ends in a still hold stays a scribble. The shape detector refuses it. A stroke that a hold made a shape never erases.
      - The live stroke ends at pen up as for any stroke, so the other screens drop the live zigzag and show the deleted ink from the document.
    - Settings, Display has the switch "Scribble to erase". It is on by default and each device keeps its own value. Turn it off if it ever erases shading.
      - The Settings search finds it with "scribble" and "erase".
  - Lasso: the Lasso button is after the Eraser. Draw a loop around ink with the stylus or the mouse.
    - An item is selected when any part of it is inside the loop or when the loop line crosses it (Q-A 19.2 line 5). A dashed box with 4 corner handles shows around the selection. The loop closes with a straight line.
    - The lasso selects strokes, shapes, text boxes, text highlights, comment icons and pictures.
      - A stroke counts when one sample point is inside the loop or one segment crosses the loop. A text box, a comment icon, a picture and each word of a highlight count when a corner is inside, a loop point is inside the box, or an edge crosses the loop.
      - Risk, by design: a loop that lies wholly inside a big picture selects the picture too. Ink drawn on a picture is selected together with it.
    - An outside tap, Esc, another tool, Lock or a page pick clears the selection.
      - A short loop also clears it, except that a tap inside a picture selects that picture.
    - Drag inside the box to move. Drag a corner to resize. The size keeps its proportions, the opposite corner stays, and the line width scales with it. The box stays inside the page.
    - The round move handle shows four arrows outside the top right corner. Drag it to move the selection.
      - The circle has 20 px and the touch target has 44 px (Q-A 21.2).
      - Each corner has a round 14 px knob with a 44 px touch area. Drag it to resize.
      - The box of a selection with ink is at least 44 px wide and 44 px high on the screen. A thin line gets a box that is padded to 44 px and centered on the line, so its corner handles are easy to reach.
      - A resize scales the real bounds of the items, not the padded box. A flat line stays flat and only its length changes. The corner follows the distance that the pointer moved, so the box does not jump when you press.
      - The move handle, corner knobs and menu stay apart.
    - The menu above the box (below it if there is no room) has Color, Duplicate, Delete and Screenshot.
      - Color shows the pinned colors. A highlighter stroke takes the color and stays see-through.
      - Duplicate puts copies 16 page units right and down. The selection moves to the copies.
    - A loop with no ink in it shows only Screenshot. A finger still scrolls and pinches. Taps on the menu work with a finger, the stylus and the mouse.
    - Each move, resize, Color, Duplicate and Delete is one undo step of this device. Other screens show the result when you lift the pen, not during the drag.
    - The selection is view state of this device. It never enters Yjs. If another device erases a selected stroke, the stroke leaves the selection.
    - Merge result, by design: a stroke never changes in place. A move is a delete of the old stroke and an insert of a new stroke with a new id.
      - If two devices move the same stroke while offline, both copies stay.
      - If one device erases a stroke while the other moves it, the moved stroke stays.
      - No stroke is lost. A stroke that another device erased is never put back by a move.
  - Screenshot (in the lasso menu) makes a PNG of the area of the dashed box. It holds the PDF page (or the lined or grid page) and the ink, as the screen shows them, with the page turn.
    - The picture has 2 pixels for each page unit (144 dpi) and at most 4096 pixels on the longer side. The page part is drawn again with pdf.js at that size, so a low zoom does not make it blurry.
    - The dashed box, the handles and the menu are not in the picture. Around the ink there is a margin of 3 page units.
    - The Mac app copies the picture to the clipboard and shows "Picture copied". An iPad opens the share sheet with the file (Copy, Save Image, Save to Files). A desktop browser copies to the clipboard. If it cannot, it downloads the file.
    - The file name is `<PDF name> page <N>.png`. The picture never goes into the PDF or the PDF folder. The code of the delivery is in one file, `export/deliver-picture.ts`.
    - A failed Screenshot shows one plain line.
  - Undo and redo act only on changes of this device, including text, comments and pictures.
    - Use the buttons, Cmd+Z, Cmd+Shift+Z, a two-finger double tap for undo, or a three-finger double tap for redo.
    - Each second tap acts at once. Four fast two-finger taps undo twice. Six fast three-finger taps redo three times.
    - WHY separate fingers: a fast second undo must never become redo (Q-A 23.2).
    - A pair allows 0.45 seconds between taps. Another finger count, a slow touch or movement ends the run.
    - Three fingers never scroll or pinch. WHY: movement during a redo gesture must not move the page.
    - Each run logs its finger count, tap count and action to the private hub client log.
      - The log shows whether Safari passes three-finger taps. It holds no page content.
  - Lock: nothing draws or erases. The stylus and the mouse scroll like a finger. The tools (Pen, Highlighter, Eraser and Lasso), the color button, the pins, the slider, Undo and Redo hide. Lock clears a lasso selection.
    - Lock holds for all PDFs on this device and stays after a restart. It does not sync. Strokes from other devices still show.
  - The button at the right end of the toolbar hides the toolbar. The round button in the top right corner shows it again.
    - The pen still draws with the last tool while the toolbar is hidden.
  - The toolbar shows icons, no words. The name of a button shows when the pointer rests on it. A screen reader reads the same name. The page number stays as text, "12 / 240".
    - Tap Fit width to fit the page. Tap again to return to the previous zoom, at the page and the spot that you look at now (Q-A 25.6, Q-A 2:8.7).
      - The return takes the old zoom and the old sideways scroll from the memory. It takes the up-and-down place from the page in view now, so a scroll after Fit never sends you to the old page.
      - Each tap logs one line to the private hub client log: `fit` or `return`, the zoom from and to, and the page and spot before and after. The line holds no page content.
      - A small back mark shows when a return is possible. Scrolling keeps the return, but a zoom change clears it.
      - Each open PDF keeps its own return. Closing the PDF drops it. It is not saved.
    - At UI scale 100%, the toolbar wraps to at most two rows at 768, 1180 and 1200 px.
      - Each button has 44 px. A color pin is 44 px high and 28 px wide.
    - The toolbar has Left, Middle and Right parts. The Right part stays at the right edge.
      - Left starts with Files, Side panel, Page number and Fit width.
      - Middle starts with the tools, then Color and Size. Pinned colors stay next to Color.
      - Right starts with Undo, Redo, Search and Export. Bookmark, Lock, Sync, Settings, Fold and Hide follow.
    - The sync status is a small dot. Its name is Synced, Syncing or Offline. The zoom in percent is in the name of the Fit button.
    - The fold button shrinks the toolbar to a small bar. It has the current tool, its color, Undo and the unfold button. Each device keeps its own fold, also after a restart.
    - Settings, Toolbar shows Left, Middle, Right and Floating. Drag an arrow grip to change the order.
      - Move buttons between the three top parts. Floating has its own order and check boxes.
      - On an iPad, hold the grip first. A normal swipe scrolls the list.
      - An unchecked box hides its button. Files and Settings always stay shown, but you can move them.
      - Reset restores the default parts, order and visibility. Each device keeps its own choices.
      - A new button enters its default place when an older saved order lacks it.
    - A shortcut works when its button is hidden. For example, Cmd+Z undoes when the Undo button is hidden.
  - Floating toolbar (Q-A 25.7): turn on "Show the floating toolbar" in Settings, Toolbar. It starts off.
    - It starts with Pen, Highlighter, Eraser, Lasso, Color, Size, Undo and Redo. Choose its buttons under Floating.
    - Drag its grip with a finger, the stylus or the mouse (Q-A 2:8.3, it replaces Q-A 25.7). The stylus also taps every button.
      - Nothing draws or scrolls when a contact starts on the bar, also a stylus contact. The bar stays inside a resized window.
      - In a diagram, an open stylus line ends when a new contact starts on the bar or when the browser takes the pen from the canvas (`lostpointercapture`). The next tap then reaches the bar.
    - The bar shows the same pinned colors as the top bar, right after the Color button (unit 4.10, Q-A 2:8.4).
      - A tap picks the color. A press of 0.5 s removes the pin. Each tool keeps 12 pins at most.
      - In a column the pins stack, 2 in each row, so that 12 pins use 6 rows. WHY: one column of 12 pins is 336 px high. It would clip the bar on the iPad mini 5 at 736 px high. A folded bar hides them. It works on a PDF and in a diagram.
    - Rotate (a circle arrow) switches between a row and a column. Fold leaves one round button with the current tool and color.
      - Tap the round button to unfold. Each device keeps its place, direction and fold state.
      - The place uses window fractions, so it follows a window resize or an iPad rotation.
    - The top toolbar stays. Both bars show the same tools, colors, Fit return mark and undo state.
      - Color and Size open beside the floating bar. Lock hides its drawing controls. Reset restores its defaults.
  - Pen taps on bars (unit 4.11, Q-A 2:10.2):
    - Every button of the floating bar, the top bar, the diagram bar (Back and Save), the color picker, the size popup and a row menu works with a pen tap. This holds on a PDF and in a diagram.
    - WHY: an iPad may send no click after a stylus tap. The button runs at pen up and does not wait for a click.
    - A tap is a pen contact of under 450 ms that moves under 12 px. The click of the same tap, if it comes within 0.8 s, is dropped. A button never runs twice.
    - A pen hold on a pin still removes the pin. A pen drag of the grip still moves the floating bar.
    - Each pen tap writes one line to the client log: the bar, the button and `click=yes` or `click=no`. The line holds no page content.
    - The sort button of the file list bar works with a pen tap (unit 4.13, Q-A 2:17.3 line 1). The rest of the file list bar and the Settings window keep the click rule.
    - The rule is `input/pen-tap.ts` (pure code). `input/pen-tap-dom.ts` listens on the window.
  - Color and pins:
    - One color button shows the color of the current tool. A tap opens the picker: a grid of 24 colors, a color input that opens the color wheel of the system, and the Pin button.
    - A pin is a color button on the toolbar. It is 28 px wide and 44 px high, so that 6 pins fit in a row and no two pins overlap. One tap picks the color. The picker stays open after a pick. Esc, a second tap on the color button or a tap outside closes it.
    - Pin puts the current color on the toolbar. A long press of 0.5 s (finger, stylus or mouse) or a right-click on a pin removes it. No question follows, and the press does not pick the color.
    - The pen and the highlighter each have their own pins and their own current color. The eraser and the lasso have no color. The highlighter stays see-through in every color. The lasso has no size slider.
    - The start pins are 6 pen colors and 3 highlighter colors. Each tool holds 12 pins at most. At the limit the picker says "12 pins at most. Remove one first."
    - The pins sync to all devices through the library. If two devices change the pins at the same time, the last write stays. The current color of each tool is per device.
    - Old strokes keep their colors. Export draws any color.
  - The side panel button is at the left end of the toolbar. It opens and closes the side panel.
    - Below 900 px width (the iPad mini 5) the panel lies over the page, and a pick of a page closes it. On a wider screen it sits beside the page and stays open.
    - Open or closed stays after a restart. It is per device and does not sync. Both panels start closed.
    - Drag the inner edge of either panel to change its width, also when it lies over the page.
      - The edge has a 44 px touch area. The width stays between 200 px and half the window.
      - Double-tap or double-click the edge to reset. Each device keeps its two widths.
      - Nothing draws or scrolls during the drag. The page column lays out once when you stop.
    - Pages: a picture of each page with its number. The page that you see has a frame. Tap a picture to go to the page.
      - Each device makes its own pictures, one at a time, visible ones first. A picture redraws about 1 s after its ink changes.
      - The button "..." on a picture (a long press on an iPad, a right click on a Mac) opens the page menu. It has 4 lines: "Add page ›", "Rotate ›", Bookmark or Remove bookmark, and Delete page.
        - "Add page ›" opens a fold with a back line. The switch "After | Before" is at the top. After is the default each time the menu opens.
        - The fold has Blank, Lined, Grid, "Copy of this page" and "From another PDF". Each line adds the page or pages after or before this page, as the switch says.
        - "Copy of this page" makes a new page with a new page id, the same source and rotation, and a copy of the ink. A bookmark is not copied. One Undo removes the copy.
        - "Rotate ›" opens a fold with Left and Right.
      - The button "+" at the end of the list adds a page at the end. The page is blank, or it has the kind of the notebook.
      - Drag a picture to move the page. On an iPad, press and hold, then drag. On a Mac, drag with the mouse. A normal swipe scrolls the list.
      - Delete page asks first. Undo brings the page back with its ink. The last page of a PDF cannot go.
      - Select (button at the top of the Pages tab) marks many pages:
        - A tap on a picture marks or unmarks it with a check mark. It does not go to the page. A drag does not move pages in this mode.
        - The bar shows "N selected", Copy, Delete and Done. Copy and Delete are off when no page is marked.
        - Copy puts copies of the marked pages, in their order and with their ink, right after the last marked page. One Undo removes all copies. The marks clear after a copy.
        - Delete asks once ("Delete 3 pages?"). One Undo brings all pages back. If all pages are marked, Delete says "A PDF keeps at least one page." and does nothing.
        - Done, Lock, a closed side panel and another file leave the select mode.
    - Contents: the table of contents that the PDF holds. Tap an entry to go to its page. A button folds the nested entries. An entry of a deleted page is grey and does nothing. A PDF with none shows "This PDF has no table of contents."
    - Bookmarks: the pages that you marked, with their pictures. Tap one to go to it.
  - The page number "12 / 240" in the toolbar shows the place of the page in the page list. Tap it, type a number and press Enter to go to that page.
  - The ribbon button in the toolbar marks or unmarks the page that you see.
  - A blank, lined or grid page has the size of the page before it. Lined pages have a line about every 8 mm. Grid pages have a square about every 5 mm.
  - Add pages from another PDF opens a list of the PDFs of the library with a name search. The pages of the PDF you pick go after the page that you chose.
    - A joined page starts with no ink. The ink of the other PDF stays with that PDF.
    - A joined page says "Downloading" until this device has the bytes of the other PDF.
  - Rotate turns the page and its ink together. The ink keeps its place in the page.
  - Page tools change the page list only. The PDF file and the PDF file in the Mac folder keep their bytes. Export writes the added, moved, rotated and deleted pages into a new PDF.
  - Lock hides the page tools that change the page list: the "+" button, the Select button, the page menu items except Bookmark, the drag, and the join. It also hides the color button and the pins. Pages, Contents, Bookmarks, the bookmark button, the page number and Search still work.
  - The search button in the toolbar opens the tool panel on the right side. Cmd+F opens it on a Mac and puts the cursor in the field. Esc closes it.
    - Below 900 px width the tool panel lies over the page. On a wider screen it sits beside the page. Only one panel lies over the page at a time.
    - Search is the first tool in the panel. Export is the second. A later tool gets its own titled section.
    - Type a word. The panel shows "3 of 12", and the page shows every match in yellow. The current match is orange. Enter or the arrows go to the next or the previous match.
    - The list shows each match with its page number and a short line of text (Q-A 21.3).
      - Tap a row to go there. The current row stays marked and follows the arrows.
      - Both "PDF text" and "My notes" use the list. The PDF list grows as pages are read.
      - Only the rows near the visible part enter the page, even with hundreds of matches.
    - Search ignores case and accents. It reads the text of the PDF pages and of joined pages. It skips deleted pages and blank, lined and grid pages. It does not read the ink.
    - A PDF with no text shows "This PDF has no searchable text." x-pdf has no OCR.
    - A switch under the search box has two parts, "PDF text" and "My notes" (Q-A 19.2 line 4). Each device keeps its choice (localStorage key `x-pdf.search-mode`).
      - "PDF text" is the search above. "My notes" finds the text of your text boxes and comments in this PDF, page by page in page list order. Handwriting is not searched.
      - "My notes" ignores case and accents. It uses the same "3 of 12" count, arrows, Cmd+F and yellow marks. A far page scrolls into view.
      - A text box match marks the matched letters, from the same text layout as the box. A comment match marks its note icon and opens its card without taking the focus.
      - The count updates when a text box or a comment changes, also a change from another device.
    - The page reads the text a few pages at a time in the background and updates the count. It keeps the text in memory for the open PDF only.
  - Export writes a new PDF of the whole file. It has no page range and no settings.
    - Tap Export on the toolbar, "Export PDF" in the right panel, or "Export" in a file row menu.
    - One toolbar tap starts Export and opens the panel to show its result. Lock keeps the button shown.
    - The new PDF has the pages of the page list in their order. Deleted pages are not in it. Rotations, added blank, lined and grid pages and joined pages are in it.
    - Ink uses stroked vector paths with round ends and joins, with the same center line as the screen.
    - The pen is solid. The highlighter is see-through with multiply blending. Ink stays sharp at any zoom.
    - The text of the PDF stays selectable and searchable. The table of contents stays for the pages that stay.
    - The original PDF never changes. Export reads the stored bytes and builds a new file.
    - Text boxes become selectable PDF text with an embedded Noto Sans subset. Screen and Export share the line wrapping.
    - A Mac writes `<name> (ink).pdf` next to the original in the PDF folder, in the same group folder. A new export replaces an older copy. Then Finder shows the file.
      - A PDF with no folder path gets its copy in the root of the PDF folder.
      - On a Mac, a PDF that is named like `Notes (ink)` cannot export. Rename it first.
    - An iPad opens the share sheet (Save to Files, AirDrop, Mail). A browser with no share sheet downloads the file `<name> (ink).pdf`.
    - A PDF whose bytes, or the bytes of a PDF that it joins, are not on this device yet shows "Not on this device yet" and writes nothing.
    - A PDF with a password cannot export. A form stays on the page as flat marks, with no fields.
    - Lock does not block Export, because Export changes nothing in the PDF.
    - The page shows "Exporting..." while it works and one plain line when it ends or fails.
  - Report a visual issue (unit 4.11, Q-A 2:10.3): a round button at the bottom right of every screen. See the section "Visual issues".

### What works offline

- A service worker keeps the files of the page. The page opens with no server after one visit.
  - A new build waits in the background. It has no `skipWaiting`, so an open page keeps the files of its own build. See "Build version on the top bar".
- IndexedDB keeps the PDFs, the file list and the ink. You can open and edit every PDF with no server.
- The page asks Safari to keep the data for good. Settings, Storage shows the result and the used and free storage.
  - The Noto Sans font is part of the offline app cache.
- Diagrams work offline too. See "Diagrams" for the copies and the queued saves.
- The content search works offline (unit 4.13 part 3). The text of each PDF is in IndexedDB, so a search needs no server. A PDF whose bytes arrive later is read when they arrive.
- A refused write loses no update (unit 4.10, Q-A 2:8.2).
  - The browser can refuse a write of IndexedDB, for example while the page goes to the background. The iPad mini 5 did this with "ConstraintError: Error storing new key generator value in database".
  - `y-indexeddb` does not look at the result of its write. The update then stayed in memory only.
  - The store guard (`storage/store-guard.ts`) watches the transactions of each Yjs store. A stopped transaction marks the store as dirty.
  - A dirty store writes the full state of its document again through a new connection. The memory document stays the source of truth until a write works.
    - The retry runs 0.5 s after the failure. A failed retry waits twice as long, up to 30 s.
    - The retry runs at once when the page shows again (`visibilitychange`, `pageshow`) and when it goes to the background (`visibilitychange`, `pagehide`).
    - While the page is hidden, a failed retry waits for the next show.
    - A close of the document tries once, for at most 2 s. If it still fails, the document stays open in memory and closes after a good write.
  - The client log gets one line for the first failure of a run, and one line for each retry. The lines hold the database name and the error name. They hold no page content.
    - `x-pdf-ink-<id> write failed: ConstraintError`, then `x-pdf-ink-<id> retry failed: ...` or `x-pdf-ink-<id> retry ok after 3 failed writes`.
  - If the page dies before a retry works, an update that no hub got is lost on that device. A device that is on the hub gets the update back from the hub.

### How sync works

- Each device connects to the hub over a WebSocket on the page address (`wss://my-mac.local:17028/sync/<room>`).
  - The room `library` holds the file list. The room `ink-<file id>` holds the ink of one PDF.
  - The order of the rows in a level (unit 4.13, Q-A 2:16.5 line 2):
    - Each group and each PDF in the library has one plain field `order` with the level (`in`, the id of the parent group or an empty string) and a key (`key`, a short string that sorts between its neighbors).
    - WHY a plain value and not a nested Y.Array: two devices that move at the same time then never lose or double a row. Each row has its own value (Q-A 2:16.5).
    - A key counts only while the row is still in the level that `in` names. After a move to another level, the row has no key there and goes to the end.
    - A level sorts by key, then by id when two keys are equal. A row with no key comes after the rows with a key, in name order.
    - The first move in a level gives a key to every row of that list. Later, a move writes one key between its two neighbors. It writes new keys for the whole list only when the neighbor keys do not rise.
    - The list of groups and the list of PDFs of a level have their own keys. Groups stay above PDFs.
    - `sortLevel(items, mode)` in `library/level-order.ts` sorts by these keys. It is the kind Custom of the sort button.
    - The other kinds (Name, Date changed, Date added, Type) read no key. `sortFiles` and `sortGroups` in `library/list-sort.ts` sort by name, date or type, so a kind needs no change of the data. WHY: each device keeps its own kind (Q-A 2:17.3 line 3).
    - A drop in another kind (unit 4.13, Q-A 2:17.3 line 4) gives keys to the level that the user saw, in the order that the user saw. The row is at its new place. The device then switches to Custom.
  - The hub keeps each room in `rooms/` of its data folder. A restart of the hub keeps every room.
- The live stroke:
  - While you draw, the other devices with the same PDF open show the stroke at once.
  - The live stroke is not saved. The stroke enters the ink of the PDF when the pen lifts.
  - A live stroke goes away when the saved stroke arrives, when the sender cancels, or after 2 s with no new points.
  - Hold to shape (unit 2.2): the live message can carry `shape` and `reset`. A message with `reset` replaces all points of the live stroke with the clean shape. A device that cannot read the field skips it. A resize after the snap (unit 4.12) sends a new `reset` message for each frame with the new points.
  - A lasso move, resize, Color, Duplicate and Delete write at pen up in one transaction. The other devices show no change during the drag.
  - Two devices that move the same stroke while offline keep both copies. If one device erases a stroke while the other moves it, the moved stroke stays.
- Each device keeps a full copy:
  - Text boxes and comments use nested Y.Text values. Other screens update while you type.
  - Concurrent typing merges. Undo removes only the changes of its own device.
  - New items use random ids in a top-level `items-<page key>` map per page. Old stroke arrays stay unchanged.
  - Pictures use item kind `pic`, with a byte fingerprint, page frame, crop fractions, pixel size, device and time.
    - Insert and crop each use one transaction. A copied page gives its picture items new ids and shares their bytes.
    - Offline inserts from both devices stay. Concurrent edits merge by field, using the Yjs winner for each shared field.
      - A move changes only x and y. A concurrent crop keeps its dimensions and crop fractions.
      - If both edits change x or y, that field uses the Yjs winner. Both screens converge.
      - When remote edits prevent field recovery, Undo keeps that field. It does not remove the picture.
  - After the file list syncs, the device syncs the ink of every PDF, not only the open one.
  - The device downloads the PDF bytes that it lacks and uploads the bytes that the hub lacks.
  - The PDF bytes go over HTTPS at `/files/<sha256>`, outside the Yjs documents. The hub keeps them in `files/` of its data folder.
  - A PDF from another device shows in the list at once. Its row says Downloading until the bytes arrive.
- Offline work:
  - You can draw, add, rename, move and delete with no hub. The device sends the changes when it reaches the hub again.
  - Strokes of two devices on the same page merge. An erase on one device never removes a new stroke of the other device.
  - After a merge, two PDFs in one group can have the same name. The Mac app renames the newer one with " 2", " 3", and the new name syncs to every device. Two groups with the same name get the same rule.
  - The device tries again after a short delay. The delay doubles each time, up to 30 s. It tries at once when the page shows again or the network comes back.
- The page list of a PDF lives in its ink document (room `ink-<file id>`):
  - Each page has an id. A page of the PDF has the id `p<N>` (N is the PDF page number). Its ink array stays `page-<N>`, so old ink keeps its place with no change.
  - An added or joined page has a random id of 12 letters. Its ink array is `page-<id>`.
  - Five top-level maps hold the list, all keyed by page id: `pages-info` (the added pages), `pages-order` (an order key), `pages-rotation`, `pages-deleted` and `pages-bookmarks`.
  - A page with no entry has the default: it exists, in the PDF order, not turned. A PDF that nobody changed has no entry.
  - Two devices that change different pages or different fields both win. Two devices that change the same field of one page keep one change.
  - A delete keeps the ink. Undo on the device that deleted brings the page and all its ink back.
  - Each page action is one undo step of this device. A change from another device never enters the undo stack.
  - The live stroke names the page by its ink array name, so a device draws it on the right page even when the order differs for a moment.
  - The current page and the open panels are view state. They never enter Yjs.
- Joined pages need the bytes of the other PDF on every device:
  - The entry of the PDF in the library holds a plain list `sources` of SHA-256 values.
  - Each device downloads and keeps the bytes in `sources`. The cleanup after Empty Trash and the hub cleanup keep them.
  - The Mac folder link ignores `sources`.
  - Pictures use the same IndexedDB byte store and hub `/files/<sha256>` endpoint as PDFs, outside Yjs.
    - The library entry keeps their hashes in the plain `pictures` list. Devices and the hub retain each known hash.
      - They repair concurrent lists with their known union, also when another device is closed.
    - Each device downloads all named bytes and keeps a full offline copy. Offline inserts upload after reconnect.
    - Missing bytes show "Picture not on this device yet" in a light gray box.
    - Picture deletion does not remove a hash. Undo and deleted-page Undo can still recover the picture.
    - Trash keeps these bytes. Empty Trash frees bytes that no other entry names. The Mac folder link ignores them.
    - Hub file names still end in `.pdf`. The endpoint stores bytes. The suffix stays for historical files.
    - A PDF view caches up to 16 million decoded picture pixels. Closing the PDF frees the cache.
- Empty Trash on one device deletes the PDF and its ink on every device and on the hub. A PDF in Trash keeps its bytes and its ink. Bytes that another PDF names in `sources` stay.
- The status in the file list and in the PDF view shows `Synced`, `Syncing` or `Offline`.

### Diagrams

The file list shows the oc2 project diagrams of the Macs. You view and edit them with Excalidraw (unit 4.8). OpenChamber keeps the diagram files. x-pdf never writes them.

1. Find the part "Diagrams" in the file list, below "Recent".
2. Open the folder of a Mac. Then open the folder of a project.
3. Tap a diagram row. The diagram opens on the full screen.
4. Edit the diagram. Tap Save.
5. Tap Back to return to the list.

- The rows:
  - A Mac folder shows each project of that Mac. A project folder shows its diagrams.
  - A row shows the title, `Version N` and the time of the last change. It says "Downloading" until the scene reaches this device.
  - A draft that the Diagrams tab has not drawn yet says "Not drawn yet. Open it once in the Diagrams tab." It opens as a read only note.
  - A name search or a color filter hides the part.
- Hands and keys:
  - On an iPad, the stylus draws. One finger scrolls. Two fingers zoom.
  - A two-finger double tap undoes. A three-finger double tap redoes. Cmd+Z and Cmd+Shift+Z work on the Macs.
  - A mouse and a trackpad work as in the Diagrams tab.
  - A hand line has an even width, like the round pen of a PDF (Q-A 5.2, Q-A 23.3).
    - WHY: a pen or mouse stroke gets one pressure value (0.55) and Excalidraw does not simulate pressure. A touch stroke is not changed.
  - The theme of Excalidraw follows the theme of x-pdf. The saved scene never changes because of the theme.
  - The Library button is hidden. It links to a web site. The main menu has only the two items "Reset the canvas" and "Canvas background".
- The x-pdf tools in a diagram (unit 4.9, Q-A 2:3.3 and Q-A 2:4.3):
  - A hand line is an Excalidraw element of type `freedraw`. Every such element counts as a hand line, also one from the Diagrams tab or an earlier version.
  - The toolbar:
    - The diagram view shows the x-pdf toolbar below the top bar: Pen, Highlighter, Eraser, Lasso, the color pins and the size. The Excalidraw bar (boxes, arrows, text) sits below it.
    - The pins, the colors and the sizes are the settings of the PDF tools. A change in a diagram changes the PDF tools, and the other way round.
    - The rule `shownParts` (`app/toolbar-buttons.ts`) has the context `diagram`. It hides the parts that need a PDF page: Side panel, Files, Select text, Text, Comment, Picture, Fit, page number, Bookmark, Search, Export, Lock and Hide. Back and Save stay in the top bar of the diagram view.
    - The toolbar setting of a PDF holds: the top bar, or the floating toolbar. With the floating toolbar, the top x-pdf bar hides and the Excalidraw bar moves down if the floating toolbar covers it (`avoid-bar.ts`).
    - The Excalidraw buttons for the pencil, the eraser and the lasso are hidden in CSS.
  - No x-pdf tool is on when a diagram opens. Tap a tool to turn it on. A pick of an Excalidraw tool (a box, an arrow, the hand, the selection tool) turns the x-pdf tool off.
    - WHY: no Excalidraw tool draws at the same time. A pick of an x-pdf tool sets the Excalidraw tool to Selection. The pencil or the eraser of Excalidraw never stays on, also with a key.
    - The keys P and 7 pick the x-pdf Pen. The keys E and 0 pick the x-pdf Eraser. A text field keeps its keys.
  - Input:
    - A pen contact (stylus) and a mouse draw. A touch never draws, so a palm is safe and the finger rules above hold. A trackpad wheel and pinch go to Excalidraw.
    - Excalidraw gets no touch event of its canvas while an x-pdf tool is on. In pen mode it gets no touch event of a finger either. A double click with an x-pdf tool on does not reach Excalidraw (Q-A 2:6.1).
      - WHY: Safari on an iPad sends touch events after the pointer events of each contact. Excalidraw reads two touches within 300 ms as a double tap. In its selection tool, a double tap opens a text box. An x-pdf tool keeps that selection tool on, so quick pen strokes and rubs opened text boxes.
      - So a finger in a diagram only scrolls, zooms, undoes and redoes. Add a text with the Excalidraw text tool.
    - A new pen or mouse contact ends a contact whose up got lost, as if its pen went up at the last point. WHY: before, a lost up blocked every later stroke and rub.
    - The live line shows on a canvas over the Excalidraw canvas (`diagram-hand-layer`, no pointer events). In the dark theme the layer gets the same CSS filter as Excalidraw, so the live line and the saved line have the same color.
    - The scene point of a contact uses the rect of the stage and not `appState.offsetTop`. WHY: Excalidraw updates its offset late when the toolbar changes its height, and a line that started in that gap landed 48 px off.
  - Pen and highlighter:
    - The pen shows the round-pen line while you draw. At pen up, one hand line goes into the scene with the same points, color and width (`hand-line.ts`). Roughness is 0 and the pressure is the one value 0.55.
    - The size is in page units. WHY 96 / 72: a pen of size 2 is as thick on the screen at zoom 1 as on a PDF at 100%. `STROKE_FACTOR` (6.283) turns the width into the `strokeWidth` of Excalidraw. Step 4 of the check measures it.
    - The highlighter is a wide hand line at opacity 40, with hold to grow as on a PDF. Excalidraw has no multiply mode, so text under it looks a little lighter than on a PDF.
  - Eraser and scribble:
    - They remove or cut hand lines. The eraser also removes the shapes that the pen made with a hold (Q-A 2:7.3). A box, an arrow, a line or a text of the Excalidraw tools, a picture and a frame never go by a slip. A locked element stays too.
    - Whole: a rub deletes each hand line that it touches. Part: a rub cuts a hand line where it touches, and the pieces stay as separate hand lines with the same style.
    - A pen shape goes whole in both modes when the rub touches its outline. A rub inside an empty box leaves the box.
    - A scribble over hand lines removes them and itself, with the rule of a PDF (`ink/scribble-erase.ts`, `scribbledIds`). A scribble over nothing stays as a hand line.
    - WHY NEVER, then one change: the eraser updates the scene while you rub, then it goes back and applies the result at pen up. So one Undo brings back every hand line of the rub.
  - Hold to shape: a hold at the end of a line makes a normal Excalidraw element (a `line` of two points, a `rectangle` or an `ellipse`, `hand-shape.ts`). Keep the pen down after the snap and move it: the shape grows, shrinks or follows the pen like on a PDF (unit 4.12, `ink/shape-resize.ts`). The layer shows it live and the lift writes one element. A hold that does not snap writes the same `shape-miss` lines as on a PDF (see "Hold to shape"). After the lift you can move and resize it with the handles. It carries the mark `customData.xPdfPenShape`, so the x-pdf eraser can remove it. A shape from before this mark (2026-11-22) has no mark: delete it with select and Delete.
  - Lasso: a loop picks every element that it touches, with the "any part" rule of a PDF (`hand-lasso.ts`). A box is picked by its outline. Then the Excalidraw selection tool is on, and its handles move, resize and delete the picked parts.
  - Undo and redo cover every tool line, because each result is one Excalidraw history step.
- Save:
  - The Save button saves one version. Back, a switch to another file, a closed page and a hidden page also save an edit.
  - Each save is one version in the history of the Diagrams tab. The author is "you". The reason is `Saved in x-pdf on <device>`, for example `iPad 3fa9`.
  - x-pdf also stores a PNG picture of the version, so the agent can see your hand strokes.
  - x-pdf sends no note to a chat. The agent sees your change at its next `diagram_read`, in "Changes since version N".
  - A scene over 8 MB is refused with a plain message. A picture over 4 MB is not stored. The save still goes through.
- Other screens:
  - A new version (a save on another device, a Save in the Diagrams tab, an agent write) loads in a few seconds. The open diagram has no unsaved edit in this case.
  - If the open diagram has an unsaved edit, a clash bar shows two buttons.
    - "Keep mine": your scene becomes the newest version. The other version stays in the history.
    - "Load the new version": your unsaved edit goes away.
  - Save does nothing while the clash bar shows. It says "Choose Keep mine or Load the new version first."
- Offline and "Not saved yet":
  - Each device keeps a copy of every scene. You can view all diagrams with no Wi-Fi.
  - An edit with no Wi-Fi stays on the device. It saves when the device reaches the hub again. The clash rule applies then.
  - A save needs the Mac app of the owning Mac and an OpenChamber server of its workspace. Until both run, the row shows "Not saved yet" and the reason.
  - A device keeps the unsaved edit of an open diagram in IndexedDB 0.4 s after each change. A crash or a closed page loses nothing.
- How it works:
  - The room `diagrams` of the hub holds four maps, all with plain values.
    - `entries`: one entry for each diagram. The key is `<mac>|<project path>|<slug>`. The fields are the Mac name, project, title, version, time, `drawn`, `sha` (the scene) and `pic` (the PNG).
    - `requests`: one save request from a device. The fields are the entry key, the base version, `sha`, `pic`, the device, the time and `keep` (true for "Keep mine").
    - `results`: the answer of the bridge for one request: `saved`, `conflict` (with the current version), `waiting` or `failed`, with a reason.
    - `folders` (unit 4.13): the color tags of the folders of the Diagrams part. The key is `mac:<mac>` or `project:<mac>|<project path>`. The value is the plain list of tag colors. An empty list deletes the key.
      - WHY a new map: a diagram folder is no file. x-pdf never writes an oc2 diagram file for a tag (Q-A 2:1.5).
      - The hub and the bridge ignore this map. A tag of a Mac or a project that is gone stays in the map and shows nowhere.
  - The scene (JSON) and the PNG go to the hub at `/files/<sha256>`, outside Yjs, like a PDF.
    - The hub cleanup keeps each hash that an `entries` or `requests` field names (`packages/hub/src/diagram-retention.ts`).
  - A device keeps scenes, pictures and unsaved edits in its own IndexedDB `x-pdf-diagrams`. It uses the room copy `x-pdf-diagrams-room` for the maps.
    - WHY not `x-pdf-files`: the PDF byte cleanup deletes each key that the library does not name.
  - A save uploads the scene and the PNG. Then it writes a request. The bridge of the owning Mac takes it, calls OpenChamber, and writes the result (see "The diagram bridge" in "The Mac app").
  - A request always names its base version. OpenChamber answers 409 when the diagram moved on, and nothing is written. "Keep mine" sends the current version from that answer.
- Excalidraw:
  - Excalidraw 0.18.1 and React 19 load only when a diagram opens (`import()` of `excalidraw-mount`). The main chunk has no Excalidraw or React.
  - The fonts are in the app at `/excalidraw-assets/fonts/`. The window sets `EXCALIDRAW_ASSET_PATH` to that folder before Excalidraw loads.
    - The service worker keeps the Excalidraw chunk and all fonts except Xiaolai (12 MB, Chinese) in the app cache. It keeps a Xiaolai file in the cache `x-pdf-fonts` when a diagram first needs it.
    - Excalidraw adds a fallback address on esm.sh to each font. x-pdf removes it (`font-source.ts`), so no font comes from a network host.
  - On a touch device, the diagram view runs in pen mode. Excalidraw does not scroll or zoom in pen mode, so x-pdf pans with one finger and zooms with two.

## The Mac app

The Mac app (`packages/desktop`) is the editor in an Electron window. It runs on the MacBook my-mac and on the my-mini. It links the library with a PDF folder in Finder.

### Install the Mac app

1. Commit the changes that you want in the app. The build uses the current commit, not the working tree.
2. Run `pnpm install-macs` on the MacBook. It builds and installs `/Applications/x-pdf.app` on this Mac and on `my-mini`.
3. Read the lines. Each phase prints one `PASS`, `FAIL` or `SKIP` line per Mac.

- Options:
  - `--host this` or `--host my-mini`: install on one Mac only.
  - `--dest <folder>`: install into `<folder>` and not into `/Applications`. Use it for a test install.
  - `--restart`: quit the running app first, and start it again after the install. The start uses `open -g <app> --args --no-focus`, so the app opens in the background and never takes the focus.
    - `open -g` alone still made the app the front app for a moment. The flag `--no-focus` makes the first window show with `showInactive()`.
    - The script removes every `X_PDF_` variable before it runs a command on this Mac. WHY: `open` passes the environment to the app. A run under `scripts/dev/cleanenv.sh` once started the real app with a throwaway data folder.
- The script keeps one backup of the replaced app, `x-pdf.app.previous`, next to the new app.
- The app has no code signing and no auto-update. The first start can need a right-click on the app and Open.
- On the MacBook, the script copies the TLS files of `.tls/` into `~/Library/Application Support/x-pdf/tls`. The hub inside the app needs them for the iPads.

### The hub inside the app

- Settings, Sync has the switch "Run the hub on this Mac". It is on by default on my-mac and off on any other Mac.
- With the switch on, the app serves the iPad web app on port 17028 (HTTPS) and the Mac apps on port 17027 (HTTP).
  - The hub data stays in `~/Library/Application Support/x-pdf/hub`, the same folder as `pnpm editor`. `X_PDF_DATA_DIR` changes it.
- With the switch off, the app uses the hub at the address in Settings, Sync. The default is `my-mac.local`.
- The Mac app reaches the hub over plain HTTP and WebSocket on port 17027. The Macs do not trust the mkcert CA, and the plain port needs no certificate.
  - The plain port accepts only the page of the Mac app (origin `x-pdf://app`) and clients with no origin.
- If the port is busy, for example because `pnpm editor` runs, the app works as a client of that hub. Settings, Sync shows the reason.
- The app opens and works with no hub. The page and its data are inside the app and in its own storage.
- A close of the window keeps the app and the hub open. Cmd+Q quits.

### The PDF folder

The default PDF folder is `~/Documents/x-pdf`. Each group is a subfolder, nested like the groups. Each PDF is the file `<name>.pdf` in the folder of its group. The files hold the original bytes. The ink stays in x-pdf.

- What a change in Finder does in x-pdf:
  - Copy a PDF into the folder: x-pdf adds it in the group of its subfolder, on every device.
  - Make a folder: x-pdf makes a group.
  - Rename or move a PDF: x-pdf renames or moves it. The ink stays.
  - Rename or move a folder: x-pdf renames or moves the group.
  - Delete a PDF, or move it to the Trash or out of the folder: x-pdf moves it to the x-pdf Trash.
  - Delete a folder: x-pdf deletes the group and moves its PDFs to the x-pdf Trash.
  - Save new bytes into a PDF with another app: x-pdf uses the new bytes. The ink stays on the same page numbers.
- What a change in x-pdf does in the folder (from this Mac or from any other device):
  - Add, rename and move a PDF or a group: the file or the folder changes the same way.
  - A change of order inside one level writes nothing in the folder (unit 4.13, Q-A 2:16.5 line 2). WHY: Finder has no order. The files and folders keep their names. The unit tests `folder-order.test.ts` prove it.
    - A drop on a line in another group is a move. The file or the folder goes to that subfolder as for any move.
  - Delete a group: its PDFs and subgroups move to the folder above it. An empty folder goes.
  - Trash a PDF: its file goes to the macOS Trash. Restore writes the file again.
  - Empty Trash changes nothing in the folder.
  - A PDF from another device gets its file when its bytes arrive.
- x-pdf leaves alone every file that is not a PDF, and every hidden file. A folder that holds such a file stays.
- x-pdf also leaves alone every file whose name ends with ` (ink).pdf`. Export and Keep ink copies write these files (see below).
  - Such a file never becomes a PDF in x-pdf. The folder link never moves, renames or trashes it, also after a restart, in a new folder or after a folder path change.
  - A PDF in x-pdf that gets a name like `Notes (ink)` gets no file in the folder. A file that it already has stays where it is.
  - A rename of `Notes.pdf` in Finder to `Notes (ink).pdf` takes the file out of the library, so x-pdf moves the PDF to the x-pdf Trash. Do not do it.
- Export writes `<name> (ink).pdf` next to the original, in the same folder. The write goes to a temp file and then renames it, so a cut write never leaves a broken file.
  - A rename or a move of a PDF in x-pdf does not rename or move an older copy. The next Export writes the copy under the new name.
  - A PDF that goes to the Trash keeps its copy in the folder. x-pdf never deletes a copy.
  - x-pdf never writes outside the PDF folder, except temp files in the temp folder of macOS.
- A change while the app is closed shows at the next start. x-pdf compares the folder with what it saw last.
  - At the first start, and in a new folder, x-pdf moves nothing to Trash. It adds the files and writes the missing ones.
- Change the folder in Settings, Folder with "Change...". x-pdf writes the library into the new folder. The old folder stays as it is.
- If the folder is missing, for example on a drive that is not there, x-pdf changes nothing. Settings, Folder shows the error.
- Right-click a PDF or a group in the file list and choose Show in Finder.
- Each Mac links its own folder. A change in Finder on one Mac reaches the folder of the other Mac through sync.

### The figure folder

A figure is a PNG picture that you draw on (unit 4.14, Q-A 2:16.2, Q-A 2:16.3, Q-A 2:16.4). The Mac writes the result as a PNG copy next to the picture. x-editor shows that copy.

1. On the MacBook, open Settings, Folder. Find the line "Figure folder".
2. Tap "Change..." and choose the folder, for example `~/Documents/x-editor/blog-figures`.
3. Find the part "Figures" in the file list, below "Diagrams". Tap a figure row.
4. Draw with the pen. Wait about 5 seconds. The Mac writes `<name> (ink).png` next to the picture.

- The setting:
  - The setting `figureFolder` belongs to one Mac. It is empty at first. With it empty, the Mac scans nothing and writes nothing.
  - "Clear" in Settings, Folder empties it again. The line "Figure state" shows Off, Linked or the error of the scan.
  - Set it on the MacBook only. Every other device gets the figures through the hub and draws on them.
  - An iPad has no figure folder and writes no copy. A second Mac with the setting empty writes no copy.
- Which files count:
  - Only `.png` files in the folder and in its subfolders are figures.
  - x-pdf leaves alone every hidden file, every `.pptx` file and every script. It never follows a link out of the folder.
  - A file whose name ends with ` (ink).png` is never a figure. x-pdf never moves, renames or trashes it.
  - x-pdf never renames, moves, trashes or changes a PNG on the disk. It reads the PNG files and writes the copies.
  - A PNG with more than 25 million pixels, an empty file and a file that is not a PNG are skipped. One message gives the path and the reason.
    - WHY the limit: an iPad mini 5 must decode the page. A 2560 x 1440 picture has 3.7 million pixels.
- The Figures part (`figures-part.ts`):
  - A folder row shows the folder name and the number of figures below it. A subfolder is nested like a group. All folders start open. Each device keeps its own open state.
  - A figure row shows a small picture, the name, the time of the last ink change and the color tags. The row says "No ink yet" until the first ink change.
  - The "..." menu of a figure has one item, Color tags. A figure has no Rename, Move or Delete, because x-pdf never changes the PNG.
  - A figure is not in the name search, not in Recent and not in the PDF folder. A search or a color filter hides the part, as for Diagrams.
- The page of a figure:
  - A figure opens as one page with the pixel size of the PNG. One pixel is one page unit. All ink tools work as on a PDF.
  - The page tools are off: add, copy, delete, rotate, join, move, select and the page menu. The bookmark stays.
  - The pen scale (Q-A 3:5.3, `figure-scale.ts`): the pen, the highlighter and the text are in page units, and one page unit is one PNG pixel. So on a figure the size on the page is the size that you pick times (picture width / 1000). A 2560 pixel figure draws a pen of 2 as 5.12 pixels. A PDF keeps its sizes.
    - The size slider and the saved settings keep the size that you pick. A stroke keeps the width that it had when drawn, so a changed picture does not change old ink.
    - The eraser has no scale. Its radius is in screen pixels, so it looks the same on every page.
    - A new text box gets the scaled size, box width and edge. A move with the lasso keeps a text size outside 8 to 48. A resize of a text still stops at 48 on the large side.
- The ink copy:
  - The Mac with the figure folder writes `<name> (ink).png` about 5 seconds after the last ink change. A change from any device counts. It uses the same queue as Keep ink copies (`copy-queue.ts`), one figure at a time.
  - The copy has the pixel size of the original. The Mac draws the original and then the ink in a canvas, with the same painter as the Screenshot.
    - The copy has no `eXIf` chunk of the original. The pixels outside the ink are the same.
  - The write goes to a hidden temp file `.x-pdf-<12 characters>.tmp` in the same folder, and then one rename. A cut write never leaves a broken copy, and the copy name never disappears.
  - A failed write keeps the old copy and shows one message. x-pdf never deletes a copy.
  - A figure that never had ink gets no copy. When you erase all ink, the Mac writes the plain picture. That file has the same bytes as the original.
  - Export writes the copy at once. The button in the tool panel and the Export button of the top bar say "Export PNG". The Empty Trash question counts "items". The note says `Saved "<name> (ink).png" in the figure folder.` An iPad has no figure folder, so Export there makes the normal PDF of the one page.
  - After each start, the first scan of the folder writes the copy of every figure that has ink once. WHY: a Mac that sets the folder later gets the ink of other devices into copies.
- A change in the folder:
  - A new PNG becomes a new figure on every device.
  - A changed PNG (same path, other bytes) shows the new picture. The ink stays at the same pixel, counted from the top left. Nothing scales. The Mac writes the copy again.
  - A deleted or moved PNG sends its figure to the x-pdf Trash with the ink. The `(ink).png` file stays. Restore brings the figure back. The next scan does not trash it again.
    - If the PNG returns, the figure returns, and the Trash mark goes away.
  - A rename of a PNG is a deleted figure and a new figure. The ink stays with the old figure in the Trash. WHY: x-pdf never follows a rename, and the figure id comes from the path.
  - A scan that fails, for example because the folder is missing, changes no figure. A PNG that changes between the scan and the read waits for the next scan.
  - Figures of an earlier folder stay in the list. No copy is written for them, and Export says so.
- How a figure is stored (the id, the page and the bytes):
  - A figure is an entry of the library. It has three extra fields:
    - `figure`: the path, with the folder name first.
    - `figureSha`: the SHA-256 of the PNG.
    - `figureGone`: the time that the PNG went.
  - The name of a figure is the file name without `.png`.
  - The id is the first 20 hex characters of the SHA-256 of `x-pdf-figure:` and the path. WHY: it stays the same when the PNG changes, so the ink room `ink-<id>` keeps the ink.
  - The Mac builds a PDF of one page with `@cantoo/pdf-lib` (`figure-pdf.ts`). The page size is the pixel size and the picture fills the page.
    - The PDF is stored by SHA-256 like any PDF. Sync, offline, the first-page picture, the Trash and the byte cleanup need no new code.
    - The PDF re-encodes the pixels. The ink copy is drawn from the original PNG bytes.
  - `library.pdfFiles()` lists the library without figures. The PDF folder link, Keep ink copies, the content search, the join list and the name rules use it. `library.allFiles()` includes figures, so the hub keeps their bytes.
  - The bytes of the figure PDF stay outside Yjs, at `/files/<sha256>` on the hub. Only the Mac with the folder reads the PNG files, for the scan and for the copy.

### Import Markdown

- On a Mac, open the "+" menu in the file list and choose Import Markdown.
  - Add PDF and New notebook are above it. The iPads keep their existing buttons and show no Markdown import.
  - Choose File, Import Markdown… or press Cmd+Shift+O.
  - You can also drop a `.md` or `.markdown` file onto the window.
  - The file list shows "Importing name.md…". It blocks another import of that file until the first one ends.
- The result is `name.pdf` in the selected group. A name clash gives `name 2.pdf`.
  - The PDF syncs like an added PDF. The folder link writes it into the linked folder.
  - Import makes one copy. Later changes to the Markdown do not change the PDF.
- Install pandoc and MacTeX, which provides xelatex.
  - Run `brew install pandoc` and `brew install --cask mactex-no-gui`.
  - The app finds tools in `/opt/homebrew/bin`, `/usr/local/bin` and `/Library/TeX/texbin`, even after a Dock start.
  - The PDF uses Letter paper, 8 pt text, Arial Unicode MS and Menlo, with the weekly review styles.
- Keep linked pictures next to the Markdown, or use relative paths such as `assets/plot.png`.
  - The app tries the folder of the `.md` file first. Then it tries up to 4 parent folders, nearest first.
    - WHY: x-editor does the same. A post in `BLOGPOST/` with `![](blog-figures/a.png)` finds `blog-figures/` at the top of the sync folder. The app never looks in the home folder or above.
  - A raw `<img src="…" alt="…" width="…">` tag becomes a normal picture. The width is ignored, so the picture fits the page.
  - A caption that is only a number, such as the alt text `1.00` of an x-editor post, is not printed. A real caption stays.
    - The my-mini has pandoc 2.18, the MacBook has pandoc 3. Pandoc 2 marks a lone picture with the title `fig:`. The import drops that title for a number-only caption, so both Macs print the picture alone.
  - PNG, JPEG and PDF pictures work directly. macOS `sips` converts WebP and GIF to PNG.
  - Install `rsvg-convert` with `brew install librsvg` for SVG pictures.
  - A missing or unsupported picture becomes italic alt text. The result message gives the count.
- Install Mermaid with `npm install -g @mermaid-js/mermaid-cli` to draw fenced `mermaid` blocks.
  - The app runs headless Chrome and keeps the diagram as a vector PDF with selectable labels.
  - It uses the browser that is installed: Google Chrome, then Chromium, Edge or Brave in `/Applications`. Without one, `mmdc` uses its own download in `~/.cache/puppeteer`.
    - WHY: a new `mmdc` asks puppeteer for a newer Chrome than the cache holds, and a cleared cache holds none. Then every diagram failed and stayed as code.
  - Without `mmdc`, the blocks stay as code and the result explains why. A failed diagram also stays as code, and the result gives the first line of the error as "Reason:".
- A failed import shows "Markdown import failed" and the first eight error lines, with long lines cut.
  - The whole import has a 120 second limit. Its temp folder is removed at the end.
  - The app uses its own converter. It reads no script from the interview-prep repository.

### The diagram bridge

Each Mac app links the oc2 workspaces of its own Mac to the hub (unit 4.8). Every device then sees the diagrams of all Macs, grouped by Mac name, project and diagram.

- The Mac name comes from `scutil --get LocalHostName`, for example `my-mac` or `my-mini`.
- The bridge starts after the hub starts. It restarts when the hub address or the hub switch changes. Cmd+Q stops it.
- The scan:
  - The roots are `~/git_repo` and `~/projects`, one level deep. A project is a folder with `.opencode-v2/diagrams/` inside.
  - The variable `X_PDF_DIAGRAM_ROOTS` (a list split by `:`) replaces the roots. An empty value means no roots.
    - WHY: every check and test must use a throwaway folder and never a real workspace. A test run (`X_PDF_TEST`) with no variable has no roots. `scripts/dev/cleanenv.sh` sets an empty one.
  - A workspace is `<project>/.opencode-v2/local/<name>/ports.env`. The line `OC2_UI_PORT=<port>` names the port of its OpenChamber server on 127.0.0.1.
- The server choice for a diagram:
  - The bridge asks each running server `GET /api/oc2/diagrams?directory=<project>`. A server that answers 200 can serve the project.
  - A server of a workspace in another folder can serve a project, for example the xedit server serves x-pdf.
  - The bridge picks the server with the highest `versionCount` for the diagram. A tie goes to the workspace inside the project folder, then to the lowest port.
  - With no server, the bridge reads the two files `<slug>.json` and `<slug>.excalidraw` (read only).
- The loop:
  - Every 3 s the bridge reads the list and the scenes, and writes the changes in the room `diagrams`. It uploads each new scene to the hub first.
  - It removes an entry only when the diagram is gone from the Mac.
  - It takes each save request for its own Mac and answers in `results`.
- A save request:
  - The bridge downloads the scene from the hub and checks its SHA-256. A scene over 8 MB fails with a plain reason.
  - It calls `PUT /api/oc2/diagrams/<slug>?directory=<project>` with `author "you"`, the base version as `expected`, and a reason. It sends no `sessionId`, so no note goes to a chat.
    - The reason is `Saved in x-pdf on <device>`. For "Keep mine" it is `Kept mine in x-pdf on <device>. It replaced version N.`
  - After a save it calls `PUT /api/oc2/diagrams/<slug>/picture?version=<new version>` with the PNG. A failed picture never fails the save.
  - The answers:
    - 200: `saved` with the new version.
    - 409: `conflict` with the current version. Nothing is written.
    - No server runs, or the network fails: `waiting`. The bridge tries again at each loop. The row shows "Not saved yet".
    - 401, 403, 404, 400 or any other answer: `failed` with a plain reason. The bridge never crashes.
- The bridge never writes a diagram file or the `collab.db`. It uses only the routes of OpenChamber.
- A 401 answer means that OpenChamber of that workspace wants a login. The bridge cannot log in.

### Settings

- Click the cog button in the file list or in the PDF view. Close with Close or Esc. The iPads use the same window.
- Type in the search box to find a section or a line. "No match" shows when nothing fits.
- Display: the theme, the UI scale and the switch "Scribble to erase".
  - Scribble to erase is on by default. The help line says "Scribble over your ink with the pen to delete it." The page keeps it in `x-pdf.scribble-erase` in local storage, so each device has its own value (Q-A 24.3 line 7).
  - WHY in Display: a new Settings section would change the tab list that `check-editor.mjs` and `check-desktop.mjs` assert.
  - Theme: System, Light, Dark, Sepia, Solarized light, Solarized dark, Nord or High contrast. System is the default.
    - System follows the light or dark mode of the device.
    - High contrast has a black frame, white text, yellow tool and focus marks, and 2 px button borders.
      - Its text and icon colors have contrast of at least 7:1. It never colors the PDF pages (Q-A 25.6).
  - A theme colors the toolbar, the panels, the file list, Settings, the dialogs, the menus and the area around the pages. It never changes a PDF page, a blank, lined or grid page, the ink, the page pictures or Export.
  - The colors of Sepia, Solarized light, Solarized dark and Nord come from the x-editor themes of the same name. x-editor has no plain dark theme, so Dark is its high-contrast dark theme with softer colors and a blue accent. Solarized light and Solarized dark have another accent, so that text reads at 4.5 to 1.
  - The Mac app tells the main process the area color of the theme. The next start opens the window with that color, so no white flash shows.
  - UI scale: from 80% to 150%, in steps of 10%. It scales the toolbar, the list and the dialogs, not the PDF zoom.
- Toolbar: a check box for each toolbar button, and Reset. Files and the cog always show, with the note "Always shown, so you can reach Settings."
- Folder (Macs only): the path, "Change...", "Show in Finder", the state of the link or its error, and the switch "Keep ink copies".
  - The lines "Figure folder" and "Figure state" come after them (unit 4.14). They have "Change..." and "Clear". Each Mac keeps its own value, empty at first. See "The figure folder".
  - Keep ink copies is off by default and belongs to this Mac. Each Mac keeps its own copies in its own folder.
  - When it is on, the Mac rewrites `<name> (ink).pdf` about 5 seconds after the last change of the ink or the page list of a PDF. A change that comes from another device counts too.
  - It writes copies only for PDFs that have ink or page changes, one PDF at a time.
  - When you turn it on, the Mac writes the copies of all PDFs with changes once. The Mac does not repeat this at each start. Turn the switch off and on to write them again.
  - When you turn it off, the copies stay. x-pdf deletes no file. A PDF in the Trash keeps its copy.
  - A PDF whose bytes are not on this Mac yet gets its copy when the bytes arrive.
- Sync: the state (`Synced`, `Syncing` or `Offline`) and the hub address. On the Macs also the hub switch, the hub state and the address of the hub on another Mac.
  - On the Mac that runs the hub, "Address for the iPads" shows the address to open on an iPad.
- Storage: the "kept" state of the storage, and the used and free space.
- Visual issues: the count of open and resolved reports, and the reports with "Mark resolved". See the section "Visual issues".
- About: the app version, the git commit of the build and the build id of the service worker.
- Each device keeps its own settings. The Mac app keeps them in `~/Library/Application Support/x-pdf/settings.json`. The page keeps the theme, the UI scale, the switch "Scribble to erase", the choice of toolbar buttons and the fold of the toolbar in the local storage of the page. The Mac app keeps the window color in `window-color.json` in the same folder.

## Visual issues

A visual issue is a screen problem that you report with a picture and a comment (unit 4.11, Q-A 2:10.3, Q-A 2:10.4). The look and the words follow the skill `visual-issue-tool`.

### What you see

- A round button, 40 x 40 px, 16 px from the bottom and right edges. Its label is "Report a visual issue".
  - It shows on the file list, the PDF view and the diagram view, on every device.
  - A touch on it never draws. In a diagram the help button of Excalidraw moves left of it.
- Tap the button. The page dims. Drag over the part of the screen with the issue, with a finger, the pen or the mouse.
  - An area under 16 x 16 px takes no picture.
  - Esc drops a running drag. A second Esc stops the selection. A second tap on the round button stops it too.
- The picture shows the area as on screen, without the tool. html-to-image 1.11.13 makes it. The page loads the library at the first tap of the round button.
  - The limit is 4 MB. The page shrinks the picture to 3/4, 1/2 and 1/3 until it fits.
  - `capture-area.ts` passes `imagePlaceholder` and `onImageErrorHandler`. WHY: one image that does not load must not stop the capture.
  - `capture-area.ts` moves the children of each scrolled box back by its scroll offset. WHY: html-to-image draws each box at scroll 0. The code is a copy of the openlab fix.
  - The picture shows the PDF page, the ink and the diagram (unit 4.12 part D, Q-A 2:12.6). The cause of the fault was found in WebKit: the picture had a plain white page with no text and no ink.
    - html-to-image copies each canvas into an `<img>` with a data address inside an SVG. WebKit loads and decodes these inner pictures AFTER the first draw of the SVG into a canvas. A draw at once shows no canvas. A draw 300 ms later shows all of them. Chromium shows them at once.
    - `capture-settle.ts` draws the picture again every 150 ms until it stays the same for 450 ms. The longest wait is 4 s. The test is a hash of a 160 x 120 px copy.
    - `capture-canvases.ts` counts the canvas copies and keeps the capture alive when `toDataURL` throws. A canvas that gives `data:,` (for example a canvas over the memory of an iPad) is painted straight from the live canvas onto the picture. WHY: the picture must hold the ink even when a copy fails. The painted canvas lies over the parts above it on the screen, in this rare case only.
    - If a canvas cannot be read, it stays out of the picture. The editor still opens and the report still goes.
  - Each capture writes ONE line of kind `issue-capture` to the client log (`logs/client.log` in the hub data folder). WHY: a script cannot run Safari on the iPad, so a fault there is read from the log.
    - Fields: `area=<w>x<h> canvases=<copied> empty=<empty copies> repaired=<painted again> svg=<bytes of the SVG> bytes=<bytes of the PNG> draws=<draws> settled=<yes or no> ms=<time>`.
    - `canvases` counts the canvases with pixels that html-to-image copied. A canvas of 0 x 0 px is not counted. `empty` counts the copies that came out empty.
    - A plain white picture has a PNG of a few kB. A picture with the page and the ink has tens of kB. So `bytes` tells the two apart.
    - A failed capture writes the line too, with `failed=<message>`. The 200 lines per hour cap of the client log stays.
- The editor shows the picture, a red pen with an even width (the round-pen line of the ink), "Undo", "Clear" and a comment of 1 to 5,000 characters. The buttons are "Cancel" and "Send issue".
  - The red strokes merge into the PNG that is sent.
  - A sent report shows the toast "Issue sent. Thank you."
- When the hub is not reachable, the report waits on the device. The toast says "Issue saved. It goes to the hub when you are home."
  - The device keeps the report in IndexedDB (`x-pdf-issues`, store `outbox`).
  - It sends the report at the next start, when the browser reports online, when the page shows again, and every 20 s.
  - The report has its id from the start. A create with a known id gives the stored report and no copy. So a report is never lost and never stored twice.
  - The hub refuses a bad report with 400 or 413. That report stays on the device with a mark and is never sent again.
- Settings, tab "Visual issues": the line "N open, M resolved", then the reports. Open reports come first, then resolved ones, newest first in each group.
  - A card shows the status, the time, the comment, the picture, the screen, the device, the window size, the theme and the zoom.
  - An open report has a note field and "Mark resolved". A resolved report shows its note and the time. It has no button.
  - No delete, no reopen, no priority.
  - A line says how many reports wait on this device.

### Storage on the hub

- Folder: `<hub data>/visual-issues/<id>/report.json` and `picture.png`.
  - The hub data folder is `~/Library/Application Support/x-pdf/hub`. `X_PDF_DATA_DIR` changes it.
  - The hub writes both files into a hidden temp folder `.<id>.<hex>.tmp`, then renames the folder. A half-written report never shows.
  - The folder lies outside the repository. No picture goes to git.
- The id is `YYYYMMDDTHHMMSSZ-<6 hex digits>`.
- `report.json` fields:
  - `version` (1), `id`, `status` (`Open` or `Resolved`), `comment`, `screen` ("File list", "PDF view" or "Diagram view").
  - `device`, `window` (`width` and `height`), `theme`, `zoom` (a number or null), `createdAt`.
  - `picture` (`file`, `width`, `height`, `bytes`) and `resolution` (null, or `note` and `time`).

### Routes of the hub

- The routes run on the HTTPS port 17028 (the iPads) and on the plain port 17027 (the Mac apps, origin `x-pdf://app`).
  - `GET /visual-issues?status=open` or `resolved`: the answer is `{ open, resolved, reports }` in list order. Another status gives 400.
  - `POST /visual-issues`: creates a report and gives 201. A known id gives 200 and the stored report.
  - `GET /visual-issues/<id>`: the report, or 404.
  - `GET /visual-issues/<id>/picture.png`: the PNG, or 404.
  - `POST /visual-issues/<id>/resolve` with `{ "note": "..." }` (optional): the resolved report, 200. A second resolve gives 409.
- A `POST` needs an `Origin` header that passes `origin-policy.ts` (`isAllowedOrigin` on 17028, `isAllowedPlainOrigin` on 17027). Else it gives 403.
  - A `GET` with a wrong `Origin` gives 403. A `GET` with no `Origin` works.
  - x-pdf has no sign-in. The home Wi-Fi and the origin rule guard the routes, like the file routes.
- The body limit is 6 MB. A picture over 4 MB gives 413. A bad comment, picture or field gives 400.
- Other methods give 405. There is no delete route and no reopen route.

### Commands for aki-main

- Run these at the first round of a session and when the user mentions an issue. Name the count of open reports in the next question batch.
- The hub of the MacBook listens on port 17027 (plain HTTP). Run the commands on the MacBook.
  - List the open reports: `curl -s 'http://127.0.0.1:17027/visual-issues?status=open'`
  - Read one report: `curl -s 'http://127.0.0.1:17027/visual-issues/<id>'`
  - Save the picture to a temp file, then look at it with `visual_inspect`: `curl -s -o "$TMPDIR/visual-issue-<id>.png" 'http://127.0.0.1:17027/visual-issues/<id>/picture.png'`
  - Resolve with a note that names the commit and the check:
    - `curl -s -X POST -H 'Origin: x-pdf://app' -H 'Content-Type: application/json' --data '{"note":"Fixed in commit <hash>. Checked at 1024 x 736, dark."}' 'http://127.0.0.1:17027/visual-issues/<id>/resolve'`
- Then follow the steps of the skill `visual-issue-tool`, part 2: look at the picture, reproduce at the same size and theme, fix, compare a new screenshot, and resolve. Ask the user first when a fix is a guess. Never delete a report.

### Checks of the tool

- `packages/hub/tests/visual-issues.test.ts` tests the routes and the store (see "Checks").
- `X_PDF_CHECK_ONLY=visual-issues scripts/dev/cleanenv.sh pnpm check:editor` runs the browser steps P11-13 to P11-45 and P12-1 to P12-11 (see "Checks").
- `X_PDF_CHECK_ONLY=issue-picture scripts/dev/cleanenv.sh pnpm check:editor` runs only the PDF steps P12-1 to P12-8. Add `X_PDF_CHECK_BROWSER=webkit` for one browser.

## The pen test

The pen test is a web page. It shows one PDF page and lets you draw on it. It records what Safari sends for the stylus and for the fingers. It posts the numbers to the Mac.

The test answers these questions:

- Does Safari report your stylus as a pen or as a finger?
- Does the stylus send pressure and tilt?
- Does Safari lose the first touch of the pen? This is WebKit bug 269535.
- Do the pen events stop during long writing? This is WebKit bug 301405.
- Which tap gestures reach the page? The page counts taps with 1, 2 and 3 fingers.
- How big is the contact area of a stylus, a finger and a palm?

## Requirements

- Node.js 20.19 or newer, and pnpm.
- mkcert, with the CA that x-editor uses, in `~/Library/Application Support/mkcert`.
- The Mac and the iPad must be on the same Wi-Fi network.

## Start the server on the Mac

1. Run `pnpm install` in this folder.
2. Run `pnpm pen-test`.

The command makes the certificate if it is missing, builds the page, and starts the server. It prints two groups of addresses:

- The pen test page: `https://my-mac.local:17026/` and the same page by IP address.
- The setup page: `http://my-mac.local:17025/` and the same page by IP address.

Press Ctrl+C to stop the server.

## The certificate

`pnpm cert` makes the certificate with mkcert. `pnpm editor` and `pnpm pen-test` run it only when the files are missing or do not fit. The code is in `packages/hub/src/make-cert.ts`.

- The files go to `.tls/` (`cert.pem`, `key.pem`, `ca.pem`) with mode 600. Git ignores the folder.
- The certificate names are `my-mac.local`, `localhost`, `127.0.0.1` and the IP address of `en0`.
- The command never reads or prints the key of the CA. It copies only the public file `rootCA.pem` as `ca.pem`.
- If the IP address of the Mac changes, run `pnpm cert` again.

## Use it on an iPad

1. Open the setup page in Safari. Use the HTTP address, not the HTTPS address.
2. If the iPad does not trust the CA yet, follow the steps on that page.
3. Open the pen test page by its HTTPS address.
4. Type a short name in the field Device, for example `mini5` or `m1`.
5. Tap Stylus under "I write with". Write on the page for about 2 minutes.
6. Tap Finger. Write with one finger for 20 seconds.
7. Tap Palm. Rest the side of your hand on the screen and write with the stylus.
8. Tap two fingers on the page a few times, then three fingers, then tap one finger twice and three times.
9. Tap "Send log now".

The page also sends its log every 15 seconds while there is new data. It sends when you leave the page, but this last send is best effort.

To use the page as a Home Screen web app, tap Share in Safari, tap Add to Home Screen, and turn on Open as Web App.

## Read the report

Run `pnpm pen-test:report`. It prints one block for each log file in `pen-test-logs/`.

| Line | Meaning |
| --- | --- |
| Stylus type guess | `pen` means Safari reports an active stylus. `touch` means Safari reports a finger or a capacitive stylus. |
| Pressure, tilt | The range that the stylus sent, and whether it varied. |
| Events per second | Move events per second while the contact is down. Only seconds with 10 or more events count. |
| Duplicate coalesced samples | Copies in the list of getCoalescedEvents (WebKit bug 316105). |
| Input-to-frame time | Time from `event.timeStamp` to the next animation frame. This is not the full pen-to-pixel delay. |
| Lost pen-downs | A touchstart with touchType stylus and no pen pointerdown within 50 ms. |
| Gaps over 100 ms | A contact that stays down with no move event. A gap with the other path active points to a real event stop. A still pen also makes a gap. |
| Taps | Taps with all fingers down and up within 300 ms. Double and triple taps have a pause of 350 ms or less. |
| Contact size | Width and height (Pointer Events) and radius (Touch Events) for each label under "I write with". |

The log files are in `pen-test-logs/`. They hold the totals and the first and last 3000 raw events of each path. Git ignores the folder.

## Checks

- Run checks through `scripts/dev/cleanenv.sh`, for example `scripts/dev/cleanenv.sh pnpm test`.
  - WHY: inherited app paths must never direct a check into live data. The wrapper sets isolated paths and background mode.
  - Run one check at a time in the foreground. Wait for its result. Background mode prevents focus changes.
- `pnpm typecheck` checks the types.
- `pnpm test` runs the unit tests of the pen test analysis, the editor, the hub and the Mac app.
  - The hub package runs its tests through `scripts/dev/cleanenv.sh` by itself. WHY: the report route tests need a temp `X_PDF_DATA_DIR`, and a plain `pnpm test` must pass (AGENTS.md, Checks).
  - The folder link tests run two Macs on in-memory folders: Finder changes, changes while closed, a first run, a missing folder and name clashes.
  - The sync tests start the real hub in the test process and connect two Yjs clients over WebSocket.
  - The page list tests (`packages/editor/tests/pages.test.ts`) cover order keys, defaults, old ink documents, the merge of two devices offline, delete with Undo, rotation and the Contents map.
  - The search tests (`packages/editor/tests/search.test.ts`) cover case and accents, matches across text items, mark boxes, and the skip of deleted and template pages.
  - The scribble tests (unit 4.6) use seeded hand-like paths, 12 seeds for each case.
    - `scribble-detect.test.ts`: scribbles that horizontal, vertical and slanted, small and large, at 1.3 and 3.9 screen px for each page unit, must be found. The letters m, w, n, u and e, a cursive word, loops, a 2-turn zigzag, spirals, shapes, shading and a dot must give null. It also keeps a stroke of 2,000 points under 5 ms.
    - `scribble-erase.test.ts`: a word of 4 strokes goes, a long underline stays, a highlight goes, a text box, a comment and a picture stay, empty paper keeps the scribble, one undo brings all back, and a stroke of the other device never enters the local undo.
  - The hub tests cover the cleanup that keeps bytes named in `sources` and `pictures`, also for trashed PDFs.
    - Picture tests cover field validation, crop recovery, fit, pixel limits, lasso transforms, Undo, page copies and offline merges.
    - Export tests read image objects and crop clips back from the PDF. They check that source bytes stay unchanged.
  - The export tests (`export-plan.test.ts`, `export-pdf.test.ts`) build PDFs from a page list and read them back with pdf.js: page order, deleted pages, rotation, joined pages, template pages, ink paths, the highlighter, the outline, "Not on this device yet", the SHA-256 of the original, and the position of ink on pages with a crop box, a rotation and a UserUnit.
  - The unit 1.6 tests cover:
    - `toolbar-buttons.test.ts`: the default (all buttons shown), Files and the cog that always show, the saved list, Reset, and the parts that show in Lock, with the eraser and when folded.
    - `pins.test.ts`: the start pins, add, remove, the limit of 12, the pins in the library with two devices, an old library that gets the start pins once, and a list that a broken device wrote.
    - `themes.test.ts`: the table of colors, System that follows `prefers-color-scheme` (`resolveTheme`), the `:root` block of `style.css` that equals Light, the contrast of 20 pairs of text and ground in each theme (at least 4.5 to 1), the contrast of the text on the tint of each tag color (`tintGround`, unit 4.10) and the folder line.
    - `page-copy.test.ts`: copy pages (new ids, new stroke ids, after or before, source and rotation, no bookmark, one Undo, two devices, a stroke from another device during the copy), delete many pages (one Undo, never all pages), the marks of the select mode, and Export of a copied page.
    - `packages/desktop/tests/window-color.test.ts`: the window color file.
  - The unit 2.2 tests cover:
    - `shape-detect.test.ts`: 12 seeded hand paths for each case. Positive: lines at 7 angles, boxes (straight and turned 20, 35 and 70 degrees), circles, ovals (straight and turned), and a highlighter line. Negative (must give no shape): the letters o, l, e and m (small and large), a word, a zigzag, a scribble, a spiral, a half circle, an out-and-back line, a triangle, a check mark, an L, a U, an S, an arc, a tiny line, a dot, a tiny circle, a thin loop and a double circle. The line snap at 2.5 and 5 degrees.
    - `shape-live.test.ts`: the hold timer, live replacement, shape messages and fields, exact shape corners and stable freehand curve prefixes.
    - `lasso-select.test.ts`: a point in a loop (concave loop, loop that crosses itself), the rule "any part inside or crossing" (one end of a long line, a loop that holds nothing, a box cut by the loop), and the speed with 300 strokes.
    - `lasso-transform.test.ts`: bounds, move inside the page, resize with proportions, the opposite corner fixed, the minimum size, the page bounds, the width scale, and the copy offset. Unit 4.2 adds the padded box (`padBox`), the corner that follows the pointer distance, and a flat line that stays flat.
    - `lasso-ink.test.ts`: move, resize, Color, Duplicate and Delete each make one undo step. A remote change never enters the undo stack. A stroke that another device erased is not put back. The merge results of the lasso.
    - `lasso-picture.test.ts`: the area of the Screenshot with the page turned 0, 90, 180 and 270 degrees, the cap of 4096 pixels, the file name, and the place of the menu.
    - `toolbar-buttons.test.ts` covers 24 buttons, including Text, Select text, Comment, Picture and Export.
  - Unit 3.1 tests cover item storage, concurrent Y.Text edits, per-device undo and mixed item geometry.
    - IME tests keep remote inserts during Vietnamese composition, also when remote edits delete the original letters.
    - Text tests cover shared wrapping, Vietnamese Export text, embedded font subsets and real Unicode PDF comments.
    - Word tests cover reversed selection, line breaks, empty pages, turned geometry and seeded long text.
    - Recovery tests cover timeouts, worker restarts, canvas budgets, retries and private client log content.
  - The unit 4.1 tests (`recent.test.ts`) cover the Recent list: add, move to the top, the cap of 8, remove, the drop of trashed and missing ids, a broken saved value, and the diagram ids (unit 4.10: the cap, the keep rule before the diagram list is here, and the drop of a gone diagram).
  - The unit 4.2 tests cover polish 3:
    - `pure.test.ts`: finger pairs, repeated fast undo and redo, mixed counts, empty undo, movement, slow gaps and long presses.
    - `hold-grow.test.ts`: the start after 0.6 s and the full size after 1 s.
    - `note-search.test.ts`: the text of a note, the matches of a text box and a comment over a page list (case and accents), the rectangles of a match, the engine (count, next, previous, wrap, refresh after a change).
    - `lasso-picture.test.ts`: the place of the move handle and the menu that avoids it. `picture-item.test.ts` and `item-geometry.test.ts`: the any-part rule for pictures, text boxes, comments and highlights.
    - `pinch-frame.test.ts`: the transform of a pinch against the real layout (300 seeded cases), the clamp of the zoom range and the scroll.
  - The unit 4.4 tests cover polish 4:
    - `toolbar-order.test.ts`: defaults, moves within and between parts, and an older order without Export.
    - `panel-width.test.ts`: width limits, resets and invalid saved values.
    - `search-rows.test.ts`: page rows, context text, notes and the visible row window.
    - `corner-hit.test.ts`: square corner targets, overlapping targets and a rotated selection.
  - Unit 4.5 tests cover the shared line, lift jitter and round stroked Export operators.
    - `detail-rect.test.ts` checks visible bounds, margins, page clamps and the canvas cap, including 500 seeded rectangles.
  - The unit 4.8 tests cover the diagrams:
    - `packages/desktop/tests/diagram-bridge.test.ts`: the scan with `ports.env`, the roots and `X_PDF_DIAGRAM_ROOTS`, the server choice, the answers to a save request (saved, conflict, Keep mine, waiting, failed, a scene over 8 MB), and reading a project from a server or from files.
    - `packages/editor/tests/diagram-save-state.test.ts`: the save state of an edit (editing, queued, sent, clash, failed), Keep mine, the row note, and the room model (validators, grouping, the scene hash).
    - `packages/hub/tests/diagram-retention.test.ts`: the cleanup keeps each scene and picture that an entry or a request names.
    - `packages/editor/tests/font-source.test.ts`: the removal of the esm.sh font fallback.
  - The unit 4.11 tests cover the pen taps, the tint and the visual issues:
    - `packages/editor/tests/pen-tap.test.ts`: the guard `PenTapGuard` (a tap by time and move, the dropped click by time and place, a hold, a cancel), the button name and the log line.
    - `packages/editor/tests/tint-block.test.ts`: `rowTint` and `blockTag` (the nearest tagged open ancestor wins). `themes.test.ts` also tests the folder icon contrast (`folderIconColor`, 7 themes and 7 tags).
    - `packages/editor/tests/issue-model.test.ts`: the selection (area, clamp, the 16 px minimum, Esc), the picture sizes, the report id and the red pen sketch.
    - `packages/editor/tests/issue-queue.test.ts`: the outbox (send, wait, never lost, never sent twice, a refused report stays).
    - `packages/editor/tests/issue-panel.test.ts`: the panel of the Settings tab (the 5 s cache, a hub that is off, notes, resolve and the picture cache).
    - `packages/hub/tests/visual-issues.test.ts`: the routes and the store. It needs `X_PDF_DATA_DIR` with a temp folder. `packages/hub/tests/temp-data-dir.ts` fails the test when the variable is missing or names the real hub folder.
  - The unit 4.12 tests (`packages/editor/tests/issue-capture.test.ts`) cover the picture of a visual issue (part D):
    - `drawSettled` with a fake clock: it ends after 450 ms of quiet, it goes on while the picture changes, and it stops at 4 s. `hashBytes` tells one changed byte.
    - `watchCopies`: it counts the copies and the empty copies, keeps the canvases that failed, turns a throw into an empty copy, and puts `toDataURL` back. `clipTo` cuts a box at the clip boxes.
  - The unit 4.12 tests (`packages/editor/tests/shape-resize.test.ts`) cover the resize after hold to shape:
    - The frame of a detected line, box and oval makes the same points again.
    - The dead zone of 4 screen px, the latch, the scale around the center, the ratio and the angle of a turned box and oval, the least size, and the corners of the live shape against the dense points of the saved shape.
    - The line: the start stays, the end follows the pen without a jump, the snap at 2.5 and 5 degrees, and the least length.
    - A scale of 0, a negative scale, a point that is not a number, and `LiveStroke.reshape`.
  - The ink copy tests cover the folder rule (`folder-ink-copy.test.ts` and `packages/desktop/tests/folder-agent.test.ts`), the schedule of Keep ink copies (`copy-queue.test.ts`, `ink-copy-keeper.test.ts`) and the write of a copy (replace, temp file, refused names).
- `pnpm check:editor` builds the editor, starts the real server on test ports 17048 and 17047, and tests the editor in WebKit and Chromium. It prints `PASS` at the end when no step failed.
  - The steps: groups, Add PDF, pen, highlighter, touch, mouse, the stylus reported as a touch after a color tap, taps, Cmd+Z, eraser, zoom, reload, offline and Trash.
    - 10b: a pinch that lifts one finger first. The last page must render at the new zoom. 10c: two fingers that move together scroll and do not zoom (Q-A 17.6).
  - Unit 1.4 steps: the size slider, a touch after a slider tap, Lock, hide the toolbar, Settings search and UI scale, the file list (icons, picture, date, color tags, search, 3 levels) and drag to move.
    - WebKit runs the file list at 768 px width with a long press drag. Chromium runs it at 1180 px with the mouse.
  - Unit 1.5 steps 21 to 33:
    - 21 and 22: the side panel (over the page at 768 px, beside it at 1180 px, kept after a reload), the Pages tab, the frame, the page number and a typed jump.
    - 23 and 24: a blank, a lined and a grid page with ink after a reload. A reorder by drag (a long press drag in WebKit, a mouse drag in Chromium) and a swipe that moves nothing.
    - 25 and 26: Rotate (the ink turns with the page, a stroke on the turned page lands under the pointer) and Delete with Undo.
    - 27: join the pages of a second PDF. 28: Contents with fold, go and a deleted page. 29: Bookmarks.
    - 30: Search (count, next, previous, case, accents, joined pages, deleted pages, template pages, Cmd+F, Esc, a PDF with no text).
    - 31: Lock. 32: the toolbar has at most 2 rows at 768 px and every button has 44 px (a pin is 28 px wide). 33: the PDF bytes in IndexedDB keep their SHA-256.
    - The steps make test PDFs with text and an outline with `packages/editor/make-test-pdf.mjs`.
  - Unit 2.1 steps 34 to 38:
    - The check stubs `navigator.canShare` so that Export downloads the file, as a desktop browser does.
    - 34: Export in the tool panel after a pen stroke, a highlighter stroke, a lined page, a turned page and a deleted page. pdf-lib reads the file back: 3 pages, sizes, turns, ink as path data, and the original keeps its SHA-256.
    - 35: the app opens the exported file: the page count, the turned page, the ink in the page, the lines of the lined page, the text of the kept pages and no text of the deleted page.
    - 36: Export in the menu of a file row. 37: Lock does not block Export.
    - 38: New notebook (lined, grid): the dialog, A4 size, lines in the page, the "+" adds a page of the same kind, and Export of the notebook.
  - Unit 1.6 steps 39 to 46 (`scripts/check-editor-polish2.mjs`):
    - 39: the icon toolbar. Rows at 1180, 1200 and 768 px, an icon and a name for each button, and the sync dot with its word.
    - 40: Fold (the 4 parts, a smaller bar, a reload, Unfold). 41: Settings, Toolbar (search, Files and the cog fixed, hide Redo and Bookmark, Cmd+Z and Cmd+Shift+Z, a reload, Reset).
    - 42: the color picker. A grid color and a color input color draw with that color. Pin, tap, right-click, a long press with the mouse and with the stylus, the limit of 12, and the highlighter with its own pins and a see-through stroke.
    - 43: the seven themes and System (`page.emulateMedia`). The frame colors change. PDF pages and ink keep their pixels.
    - 44: the select mode (mark, Copy, Undo, Delete with the question, Undo, all pages marked, Done, a closed panel). 45: the nested page menu (After, Before, Copy of this page, Rotate). 46: Lock.
    - The steps changed three older steps: the page menu helper opens the fold first, step 7b taps a pin (`.pin[data-color="#1f4fbf"]`) and step 16 looks for `.color-button` and `.pin`. Step 18a lists the Settings section Toolbar.
  - Unit 2.2 steps L1 to L9 (`scripts/check-editor-lasso.mjs`). All input is synthetic Pointer Events of type `pen` or `mouse`, on seeded rough paths.
    - L1: a rough line, box, circle and oval with a 0.6 s hold become shapes (`data-shapes` of the page), and the same paths with no hold stay as drawn. The corners of a clean box are sharp in the pixels. L2: a wiggle and a cursive word with a hold stay as drawn.
    - L3: the highlighter with a hold gives a line, and a highlighter circle stays. The mouse with the button held still makes a line too.
    - L4: a loop around 2 of 3 strokes selects 2 and shows the box and the menu. L5: move, resize (proportions kept), Color, Duplicate, Delete, each with one Undo, and Redo. Esc, a tap outside and a change of tool clear the selection.
    - L6: a loop with no ink shows only Screenshot. L7: the Screenshot PNG (size at 2 pixels per unit, ink pixels, page pixels), the PNG of a loop with no ink, and the download when the clipboard refuses.
    - L8: Lock hides Lasso and clears the selection. Settings hides and shows its button.
    - L9: the toolbar has at most two rows at 1180 and 768 px.
    - Run only these steps with `X_PDF_CHECK_ONLY=lasso pnpm check:editor`. The full check does not use the variable.
    - Step 41b counts 24 buttons, including the text, comment, picture and Export buttons.
  - Unit 3.1 (`scripts/check-editor-text.mjs`) checks multiply highlights, overlapping marks and hold to grow.
    - It checks Vietnamese typing, wrapping, width changes, undo, empty boxes, Export and the offline font cache.
    - It checks word selection, Copy text, Color, Delete, comment cards, real PDF comments, lasso and page copies.
    - Recovery steps force failures and timeouts, check hub logs, and scroll 30 pages with 300 saved strokes.
    - Run these steps alone with `X_PDF_CHECK_ONLY=text pnpm check:editor`.
  - Unit 3.2 (`scripts/check-editor-picture.mjs`) checks file picking, drop, paste, offline reload, shrink, crop, lasso, Export and Screenshot.
    - It checks Lock, the Toolbar check box and unreadable files in WebKit and Chromium.
    - Run only these steps with `X_PDF_CHECK_ONLY=picture pnpm check:editor`.
    - Pictures: `editor-<browser>-picture-inserted.png`, `picture-lasso.png`, `picture-crop.png` and `picture-export-page-1.png`.
  - Unit 4.1 steps RL1 to RL14 (`scripts/check-editor-recent.mjs`) run at 768 x 1024 px in both browsers.
    - RL1: a broken saved list gives no part. RL2 and RL3: three opened PDFs show newest first, and an open again moves to the top with no duplicate. RL4: the look of a row.
    - RL5: the list and the fold stay after a reload. RL6: the search hides the part. RL7: the Trash removes a row and Restore brings it back.
    - RL8: the menu items and "Remove from Recent". RL9: a new notebook counts when it opens. RL10: a move and a rename show at once. RL11: a drag from a Recent row.
    - RL12: 44 px targets, the theme color and the rem sizes. RL13: a second browser context (another device) keeps its own list. RL14: ids of PDFs that are gone show no part.
    - Each reload waits for the "Synced" status first. WHY: a reload in the middle of the byte checks cancels fetches, and WebKit reports each one as a page error.
    - The cap of 8 is a unit test only. The steps do not open 9 PDFs.
    - Run only these steps with `X_PDF_CHECK_ONLY=recent pnpm check:editor`.
    - Screenshots: `editor-<browser>-recent-list.png`, `recent-folded.png` and `recent-search.png`.
  - Unit 4.2 steps P3-1 to P3-8 run in WebKit and Chromium. Input is synthetic Pointer Events.
    - The files are `scripts/check-editor-polish3.mjs` and `scripts/check-editor-sweep.mjs`.
    - P3-1: the second two-finger tap undoes within 100 ms. A three-finger pair redoes once. Empty undo changes nothing.
    - P3-2: a hold of 0.35 s does not grow the highlight. A hold of 1 s has grown it. P3-3: the size slider has no color dot and keeps its track, knob and number.
    - P3-4: the search switch. "My notes" finds a text box word and a comment word on two pages, marks them, opens the card, keeps the switch after a reload, and a Delete changes the count. "PDF text" still finds the PDF word.
    - P3-5: a loop around one end of a long line selects the line. A tall thin loop that cuts through a picture selects it. A loop that holds nothing selects nothing.
    - P3-6: the box of a thin line is at least 44 px high. The handle has a 44 px target at the top right corner and does not cover the menu. A mouse drag and a stylus drag on the handle move the line. A resize keeps the flat line flat.
    - P3-7: a 20 step pinch. The check counts layouts with a mutation observer on the page boxes: 0 during the moves and 1 at the end. It prints the time per move (style and layout, no paint). The pages are one scaled picture during the pinch, and the point between the fingers stays put.
    - P3-8: the visual sweep takes 31 screens at 768 x 1024, 820 x 1180, 1180 x 820 and 1440 x 900.
      - Each size runs in Light, Dark and High contrast, with the floating toolbar on.
      - Overlaps above 1 px fail and name the two controls. The bar parks below the panel controls.
      - Buttons under 44 px print as information. Color pins stay 28 px wide by design.
    - Run only the P3 steps with `X_PDF_CHECK_ONLY=polish3 pnpm check:editor`. Run only the sweep with `X_PDF_CHECK_ONLY=sweep`. Add `X_PDF_CHECK_BROWSER=webkit` or `chromium` to run one browser. `X_PDF_SWEEP_QUICK=1` takes one size in one theme.
    - Screenshots: `editor-<browser>-polish3-size-slider.png`, `polish3-search-notes.png`, `polish3-search-comment.png` and `polish3-lasso-handle.png`. The sweep writes `check-logs/sweep/<size>-<theme>-<screen>.png` for WebKit and `check-logs/sweep/chromium/` for Chromium.
  - Unit 4.4 steps P4-1 to P4-8 run in WebKit and Chromium (`scripts/check-editor-polish4.mjs`).
    - P4-1 checks the move icon, round corner knobs, targets and overlap.
    - P4-2 resizes a thin line with a pen and mouse, then a picture with a pen.
    - P4-3 checks the 240 px slider and a mouse drag beyond its edge.
    - P4-4 drags both panel edges, checks limits, reset and reload, and counts one final page layout.
    - P4-5 checks PDF and note rows, page jumps, arrows and visible marks in a 200 px panel.
      - A 300-match PDF keeps fewer than 20 rows mounted.
    - P4-6 moves toolbar buttons with a mouse and long-press touch. It checks reload and Reset.
    - P4-7 exports from the toolbar under Lock. P4-8 checks overlap and right alignment at both iPad sizes.
    - Run only these steps with `X_PDF_BACKGROUND=1 X_PDF_CHECK_ONLY=polish4 pnpm check:editor`.
    - Screenshots use `check-logs/editor-<browser>-polish4-` followed by `knobs`, `slider`, `panel-resized`, `search-list`, `settings-toolbar` or `toolbar-768`, then `.png`.
  - Unit 4.5 steps PEN-1 to PEN-10 run in both browsers (`scripts/check-editor-pen.mjs`).
    - PEN-1 and PEN-2 check repeated undo, three-finger redo, slow pairs and one client log line per run.
    - PEN-3 records every short-stroke frame. It rejects retreating ends and disappearing ink, and compares a predicted-point reference.
    - PEN-4 checks end widths and gaps. PEN-5 measures the dot. PEN-6 checks saved pixels before the live clear.
    - PEN-7 measures detail and live resolution, edge sharpness and canvas pixels at 4x on a 768 x 1024 view.
    - PEN-8 checks detail cleanup. PEN-9 reads round stroked Export paths and selectable text. PEN-10 checks page errors.
    - Run alone with `X_PDF_CHECK_ONLY=pen scripts/dev/cleanenv.sh pnpm check:editor`.
    - The isolated contexts mock log delivery and save traces. The real hub data stays untouched.
    - Screenshots use `editor-<browser>-pen-short-strokes.png`, `pen-dot.png`, `pen-ends-4x.png`, `zoom-4x-detail.png` and `zoom-4x-text.png`.
      - Each name starts with `editor-<browser>-`. Traces use `editor-<browser>-pen-trace.zip`.
  - Unit 4.6 steps SC-1 to SC-7 run in both browsers (`scripts/check-editor-scribble.mjs`). They use a 768 x 1024 touch view with a synthetic stylus (pointerType `pen`, width 0.5) and a 1180 x 820 desktop view with the mouse.
    - SC-1 writes a word of 4 strokes and a long underline, then scribbles over the word. The word goes, the underline stays, the scribble is not saved and no pixel stays on the stroke canvas.
    - SC-2 checks that one two-finger double tap brings the word back and a three-finger double tap deletes it again.
    - SC-3 checks that a zigzag over empty paper stays. SC-4 checks that 7 parallel strokes of shading over the word erase nothing.
    - SC-5 checks that a text highlight under a scribble goes and one Undo brings it back, and that a text box and a picture under a scribble stay.
    - SC-6 checks the Settings switch: the search finds it, the switch off keeps the scribble as a stroke, the switch on erases again.
    - SC-7 checks the mouse in the desktop view, Cmd+Z and Cmd+Shift+Z.
    - Run alone with `X_PDF_CHECK_ONLY=scribble scripts/dev/cleanenv.sh pnpm check:editor`.
    - Screenshots use `editor-<browser>-scribble-before.png`, `scribble-after.png`, `scribble-zigzag-kept.png` and `scribble-settings.png`.
  - Unit 4.8 steps 0 to 18 run in both browsers (`scripts/check-editor-diagrams.mjs`). They start two fake Macs.
    - Each fake Mac has a throwaway project root, a FAKE OpenChamber server with the route rules of `diagrams.js` (list, read, PUT with `expected` and 409, picture PUT, 403 for an unknown folder) and a real bridge in a child process (`bridge-cli.ts`).
    - The big scene has 90 boxes that the check makes. The check reads no real diagram file (unit 4.9). WHY: the user redraws the real diagram, and its element count broke the check. A real OpenChamber server (ports 4700 to 4799) is never called.
    - Steps 2 to 4: the list (a folder for each Mac, titles, times, no Excalidraw loaded), the main chunk (no Excalidraw or React) and a draft that stays read only.
    - Steps 5 and 6: the diagram opens with 90 elements, and dark mode changes the look and not the scene.
    - Step 7: a stroke of the x-pdf Pen has one pressure value. The measured line width is even along the stroke. The control stroke with the Excalidraw pencil is gone (unit 4.9), because that pencil never stays on.
    - Step 9: one finger scrolls, two fingers zoom, the stylus draws, a two-finger double tap undoes and a three-finger double tap redoes.
    - Step 10: Save sends one PUT with author `you`, the right `expected` version, no `sessionId` and one PNG picture.
    - Step 11: a second browser context (device B) shows the new version with no reload.
    - Steps 12 and 13: the clash bar with "Keep mine" (the scene of A becomes the newest) and with "Load the new version" (no save).
    - Step 14: Back with no Save still saves. Step 15: a save goes to the Mac that owns the diagram.
    - Step 16: with the fake server stopped, the diagram opens from its files, the row shows "Not saved yet", and the save goes through when the server starts again.
    - Step 17: offline (the hub stops and the page goes offline), an edit saves when the device reaches the hub again.
    - Step 17b: a diagram change redraws only the Diagrams part of the list. WHY: a full redraw closes an open row menu.
    - Step 18: no request to a host other than the hub, and no console problem.
    - Run only these steps with `X_PDF_CHECK_ONLY=diagrams scripts/dev/cleanenv.sh pnpm check:editor`.
    - Screenshots use `editor-<browser>-diagrams-` followed by `list-ipad-light`, `draft-note`, `diagram-ipad-light`, `diagram-ipad-dark`, `even-width-pen`, `diagram-mac-dark`, `diagram-mac-light`, `clash-bar`, `not-saved-yet` or `list-after`, then `.png`.
  - Unit 4.9 steps 1 to 19 run in both browsers (`scripts/check-editor-diagram-tools.mjs`, helpers in `check-editor-diagram-tools-kit.mjs`).
    - They use a fake Mac, a fake OpenChamber server and the bridge of unit 4.8. The scenes are made by the check (a Board with two boxes, an arrow and a text, and a Blank). No real diagram file is read.
    - Step 1: the set up. Step 2: the x-pdf bar has Pen, Highlighter, Eraser, Lasso, 6 pins and the size. The PDF-only parts and the Excalidraw pencil and eraser are hidden. No tool is on at the start.
    - Step 3: the x-pdf bar and the Excalidraw bar never overlap, with the top bar and with the floating toolbar (high and low, iPad size and Mac size). Each size has its own context, because the place is read once at start.
    - Step 4: the width factor in `hand-line.ts` matches the width that Excalidraw draws (measured in pixels). Step 5: a stylus stroke makes one hand line with the points and the color, one pressure value, even width, and the same width as the live line (within 10%).
    - Step 6: a mouse stroke with the pen on makes the same hand line at Mac size. Step 7: the highlighter makes opacity 40 and hold to grow makes it wider.
    - Step 8: the eraser mode Whole erases hand lines and leaves a box, an arrow and a text. One Undo brings back all. Step 9: the mode Part cuts one hand line into two pieces with the same style.
    - Step 10: a scribble removes the hand line under it. A scribble over only a text stays as a hand line. Step 11: a hold makes a rectangle, an ellipse or a line element. Step 11b: each pen shape carries the mark, the eraser removes a pen box and a pen line at the outline, a rub inside a pen oval leaves it, and Undo brings them back (Q-A 2:7.3).
    - Step 12: a lasso loop picks the parts that it touches, then the Excalidraw selection tool is on and the x-pdf tool is off. Step 13: a pick of an Excalidraw tool turns the x-pdf tool off. The keys P and E pick the x-pdf Pen and Eraser.
    - Step 14: the two-finger and three-finger double taps, the Undo and Redo buttons, and Cmd+Z and Cmd+Shift+Z cover the tool lines. Step 15: with the pen on, one finger pans, two fingers zoom and a touch never draws.
    - Step 16: in the dark theme, the live line and the saved line have the same color on the screen (a pixel test that also requires a line color, not the background).
    - Step 17: a tool line changes the scene signature, and Save sends a version with the hand lines. Step 18: the pen color and size go to the setting of the PDF tools.
    - Step 19: the event order of Safari on an iPad, a touch event after each pointer event (`ipadContacts`). Quick pen strokes, quick rubs, a two-finger double tap, a one-finger double tap with no tool on, and a double click with the pen on open no text box. The rubs erase the lines. A pen contact after a lost pen up ends the old line and draws its own.
    - Unit 4.10 polish 6 runs P6-19 to P6-25 for the list (`scripts/check-editor-polish6-list.mjs`, lines 5 and 6, Q-A 2:8.5, Q-A 2:8.7).
      - The check makes a red folder (open), a folder with two tags (closed), a plain folder, a blue PDF and a plain PDF, then opens the blue PDF so that Recent has a tagged row.
      - P6-19 to P6-23 run in Light, Dark and High contrast. The tint pixel equals the first tag color mixed into the list ground. A plain row has no background, except a row inside an open tagged folder. That row shows the block tint (unit 4.11). A selected row shows the selected color. The dots stay. The name and the sub line read at 4.5 to 1 on the tint.
      - P6-24 and P6-25: a folder row has 0.5rem more space above and the folder line. A PDF row keeps 56 px and its 1 px line. At a UI scale of 150 percent the space is 0.5rem of the larger text.
      - Screenshots: `polish6-05-list-tint-light`, `polish6-05-list-tint-dark`, `polish6-05-list-tint-high-contrast`, `polish6-06-list-folder-space-100` and `polish6-07-list-folder-space-150`.
    - Unit 4.10 adds steps 19a to 19i to the diagrams check (`check-editor-diagram-recent.mjs`, Q-A 2:8.7): the diagrams in Recent, and the space of the Diagrams folders (19i).
      - 19a: the rows in the order of the opens, with "Mac > project", and not as rows of the Diagrams part. 19b: a PDF and the diagrams share one list.
      - 19c: a tap opens the diagram and moves it to the top. 19d: it opens with no hub. 19e and 19f: the menu has one item, the row has no drag, and the diagram stays in its part.
      - 19g: a search hides the part. 19h: a diagram that is gone shows nowhere, and the next open drops its id.
      - P6-17 and P6-18 of polish 6: with no hub and no copy of the list, a diagram id stays when a PDF opens. On the old code both fail (the id is dropped).
    - Unit 4.10 adds steps 20 to 22 (`check-editor-diagram-bars.mjs`, Q-A 2:8.3, Q-A 2:8.4). They use one context for each iPad size, 1024 x 736 (iPad mini 5) and 1590 x 1160 (M1 iPad).
      - Step 20: the top bar, the open floating bar and the folded floating bar show the x-pdf tools and never overlap the Excalidraw bar. A tap on the round button unfolds the bar. The width factor of step 4 holds at each size.
      - Step 21: the floating bar of a diagram shows the pins right after Color. A pen tap, with and without a stylus Touch, does the action of every floating button and draws no line. A pen drag of the grip moves the bar.
      - Step 22 (once): a stuck pen. A pen contact on the floating bar, or a lost pen capture, ends the open pen line, so that the next tap reaches the bar.
      - The width measure counts only the pixels on the ramp from white to the line color. WHY: at other window sizes the boxes of the scene came into the old measure and gave 22.8 instead of 6.3. Each size draws its line in its own color and row, because the contexts open the same saved Board.
      - `X_PDF_TOOLS_SIZE=1024x736` runs steps 1 to 19 at another window size.
    - Run only these steps with `X_PDF_CHECK_ONLY=diagram-tools scripts/dev/cleanenv.sh pnpm check:editor`.
    - Screenshots use `editor-<browser>-diagram-tools-` followed by `01-toolbar-ipad-light`, `02-saved-hand-line-ipad`, `03-highlighter-over-box`, `04-eraser-part-result`, `05-hold-to-shape-result`, `06-lasso-selection`, `07-toolbar-mac-light`, `08-live-line-mac-dark`, `09-saved-line-mac-dark`, `10-toolbar-floating-ipad-top`, `10-toolbar-floating-mac-top`, `11-toolbar-floating-mac-dark`, `12-ipad-order-no-text-box` or `diagram-bars-01-top-<size>` to `diagram-bars-04-floating-folded-<size>` (size `mini5-1024` or `m1-1590`), then `.png`.
    - Unit tests: `diagram-coords`, `hand-line`, `hand-erase`, `hand-shape`, `hand-lasso` (also the bar shift rule) and the diagram context of `toolbar-buttons`.
  - Unit 4.9 fixed two random WebKit fails of the full check.
    - `check-editor-polish5.mjs` and `check-editor-pen.mjs` open the address of the app with no hash. WHY: in a full run the parent page shows a PDF, so its address is a deep link. The PDF is on the hub, so the new context opened it late and hid the list row.
    - The sweep waits until the page DOM is quiet for 400 ms before it opens a menu. `rowMenu` in `check-editor.mjs` and the menu screens open a menu again when a redraw closed it. WHY: `list/file-list.ts render` calls `closeMenu` on each library update, on purpose.
  - The screenshots go to `check-logs/`. Git ignores the folder.
    - Unit 4.10 runs P6-1 and up in both browsers (`scripts/check-editor-polish6.mjs`). Run alone with `X_PDF_CHECK_ONLY=polish6 scripts/dev/cleanenv.sh pnpm check:editor`.
      - P6-1 to P6-7 (line 0, Q-A 2:8.2): a context with no hub (its sockets close at once). An init script makes the page refuse the writes of `y-indexeddb` on demand and sets `document.visibilityState`.
        - The page hides and refuses writes. The check draws a stroke and requires the log lines `write failed` and `retry failed`.
        - The page shows and accepts writes. The check requires `retry ok`, then reloads with no hub and requires both strokes.
        - On the old code P6-2, P6-3, P6-4 and P6-6 fail (one stroke is lost).
      - P6-8 to P6-16 (lines 1 and 2, Q-A 2:8.3, Q-A 2:8.4): the floating bar on a PDF.
        - P6-8: the floating bar shows the same pins as the top bar, right after Color.
        - P6-9: a pen tap and a pen tap with a stylus Touch on each floating button does its action and draws nothing. `check-editor-pen-tap.mjs` makes the taps and the drags.
        - P6-10: a pen drag of the grip moves the bar. P6-11: a new pin shows in both bars, and a 750 ms press removes it. P6-12: 12 pins at most.
        - P6-13 to P6-15: at 1024 x 736 and 1590 x 1160, the bar stays inside the window and off the other parts, 12 pins in a column bar fit in 6 rows of 2, and the folded bar shows no pin. P6-16: no page error.
        - On the old code P6-8, P6-9 and P6-10 fail.
      - P6-26 to P6-29 (line 7, Q-A 2:8.7, `scripts/check-editor-polish6-zoom.mjs`): the zoom on a 40-page PDF at 1024 x 736.
        - P6-26: zoom in, read page 5, tap Fit, scroll 10 pages, tap Fit again. The zoom is the old zoom and the page in view is page 15 at the same spot.
        - P6-27: the Fit taps write the two log lines `fit` and `return` with the zoom, the page and the spot, and no page content.
        - P6-28: a small two-finger pan scrolls and stops. It does not glide, does not zoom, and writes no glide line. Two fingers that lift together do not glide.
        - P6-29: a one-finger fling still glides and logs `start, fingers 1`.
        - On the old code P6-26 to P6-29 fail. The old pan glided 1774 px.
        - `scripts/check-editor-zoom-kit.mjs` holds the helpers `placeOf`, `pageStep`, `wheelZoom` and `touchPan`. P5-5 of polish 5 uses them too.
    - Unit 4.11 runs P11-0 and up in both browsers. Run alone with `X_PDF_CHECK_ONLY=visual-issues scripts/dev/cleanenv.sh pnpm check:editor`.
      - The variable runs the tool steps first, then the pen tap steps and the tint steps. `X_PDF_CHECK_ONLY=pen-bars` and `X_PDF_CHECK_ONLY=tint` run those two parts alone.
      - The full check runs the pen tap steps (P11-0 to P11-6) and the tint steps (P11-7 to P11-12). The tool steps run only with the variable, like the diagram steps.
      - P11-0 to P11-6 (Part 1 lines 1 to 3, `check-editor-pen-bars.mjs`): pen taps with NO click.
        - P11-1: every floating bar button works with a pen tap and with a pen tap plus a stylus Touch, and no stroke starts. P11-2: the color picker (cell, Pin) and the size popup (+ and -).
        - P11-3: a click after the pen up runs the button once. P11-4: a 0.75 s pen hold on a pin removes it and picks no color.
        - P11-5: the hub log has one `pen-tap` line for each tap, with `click=yes` or `click=no`. P11-6: the top bar, its popups and the cog.
        - On the old code (fc26d64) P11-1 and P11-2 fail. The old code ran a button only at the click.
      - P11-7 to P11-12 (Part 1 lines 4 to 6, `check-editor-tint.mjs`): the block tint in Light, Dark and High contrast.
        - P11-8: the open folder and its rows share one tint. P11-9: rows outside stay plain. P11-10: the selected color stays on top. P11-11: Recent shows only the own tint. P11-12: the folder icon colors and their contrast.
        - On the old code 13 steps fail.
      - P11-13 to P11-34 (Part 2 and 3, `check-editor-visual-issues.mjs`), at 1024 x 736 and 1590 x 1160:
        - P11-13 to P11-14: the round button size, place and label, and no control under it (file list). P11-15: no pointer event of a mouse, pen or finger tap on it reaches the page. P11-15b: an event sent to the window causes no page error.
        - P11-16: the dim and the second tap. P11-17: a small or thin drag takes no picture. P11-18: Esc. P11-19 and P11-20: the picture of a drag with a mouse, a pen and a finger equals the screenshot of the area.
        - P11-21: the red pen has an even width of 3 px, with Undo and Clear. P11-22: the comment rules and the buttons. P11-23: Send issue, the toast, the files on the temp hub and the fields.
        - P11-24 and P11-25: the Settings tab and Mark resolved. P11-26 to P11-30: the PDF view with 40 pages (the button, no stroke from a touch on it, the picture in under 30 s, the screen and the zoom).
        - P11-31: a page with images that do not load still gives a picture. P11-32 to P11-34: the hub is off, the report waits, goes once when the hub is back, and a stored report goes at the next start.
        - P11-34b to P11-39 (`check-editor-visual-issues-diagram.mjs`): the same in a diagram, with a fake Mac, a fake OpenChamber and a bridge. The help button of Excalidraw moves left of the round button. The picture holds the boxes, the arrow and the text.
        - P11-40: no page error and no console error.
      - P11-41 to P11-45: pen taps with NO click in a diagram (the floating bar, the top bar, the color picker, the size popup, Save and Back), and the hub log lines. P11-44 requires that Save sends once.
        - With the pen tap guard off, P11-41 to P11-43 fail.
      - The tool is new, so P11-13 and up have no old code to fail on.
      - Pictures use `editor-<browser>-visual-issues-<NN>-<name>`: 01 to 03 pen taps, 04 to 06 tint and folder icons, 07 round button on the list, 08 selection (dim and drag), 09 editor, 10 toast, 11 and 15 Settings tab, 12 and 13 PDF, 14 offline toast, 16 to 19 diagram. The sizes end the name where there are two.
    - Unit 4.12 part A runs SR-1 to SR-8 in both browsers (`scripts/check-editor-shape-resize.mjs`, Q-A 2:12.4). Run alone with `X_PDF_CHECK_ONLY=shape-resize scripts/dev/cleanenv.sh pnpm check:editor`. The full check runs it too.
      - The window is 1024 x 736. A pen holds 650 ms after a rough shape, stays down, and moves. The check reads the live canvas `canvas.live-ink` for the live size and the saved stroke for the final size.
      - SR-1a to SR-1d: a square grows to 1.5 times and shrinks to 0.5 times around the same center and stays a square. The lift saves one box. One undo takes it away.
      - SR-2a to SR-2c: a move of 3 px changes nothing. A move of 12 px grows the shape. With the pen back at the snap the shape has its first size.
      - SR-3a to SR-3c: a circle stays a circle. An oval at 20 degrees keeps its ratio. Both are saved as ellipse strokes.
      - SR-4a to SR-4c: the start of a line stays and the end follows the pen. A line within 3 degrees is flat. A line that the pen turns away from flat follows the pen. The lift saves a line stroke.
      - SR-5 and SR-6: the highlighter line and the mouse resize the same way.
      - SR-7a to SR-7c: the lasso selects the resized box, the eraser cuts it, and one undo brings it back.
      - SR-8a to SR-8c: a second browser context on the same hub shows the snapped box and then the grown box while the pen is down. After the lift it shows the saved shape and no live shape. An undo on the first device takes the shape away on the second.
      - Steps 11c to 11h of the diagram tools check (`scripts/check-editor-shape-resize-diagram.mjs`, run with `X_PDF_CHECK_ONLY=diagram-tools`) do the same in a diagram, at 820 x 1180.
        - 11c a box grows 1.5 times around its center with its proportions, and the live layer shows the grown box before the lift. 11d a circle shrinks and stays a circle.
        - 11e a line keeps its start, and the end follows the pen and snaps flat. 11f the end follows a pen that moves up. 11g the mouse works. 11h a shake under 4 px changes nothing.
        - Each step ends with one undo, so the next steps find the same scene.
      - Old code (2ed2490): 10 steps fail in each browser, SR-1a, SR-1b, SR-2b, SR-3a, SR-3b, SR-4a, SR-4b, SR-5, SR-6 and SR-8a. The diagram steps 11c to 11g fail in each browser. The other steps pass because they check what did not change.
      - Pictures use `editor-<browser>-shape-resize-<NN>-<name>`: 01 snapped square, 02 grown, 03 shrunk, 04 saved, 05 circle grown, 06 oval shrunk, 07 line snapped, 08 line end moved, 09 and 10 the second device. The diagram pictures are `editor-<browser>-diagram-tools-05b-resize-box-live`, `05c-resize-line-live` and `05d-resize-after-shake`.
    - Unit 4.12 part B runs B1 to B5 in both browsers (`scripts/check-editor-build-badge.mjs`, Q-A 2:14.3). Run alone with `X_PDF_CHECK_ONLY=build-badge scripts/dev/cleanenv.sh pnpm check:editor`. The full check runs the list, PDF and fake worker steps. The diagram steps run only with `X_PDF_CHECK_ONLY=build-badge`.
      - B1 (list, PDF, diagram, at 1024 x 736 and 1590 x 1160): the badge shows the commit of `git rev-parse --short HEAD`, small and gray, at the right end, as the last item of the bar. It is a `span` with no button role, tab stop or action. No bar button is cut, moved to another row or outside the window.
        - The check builds from a tree with changes, so the text is `<commit> with changes`. That text is longer than the real one. It makes the fit harder.
      - B3: a tap on the badge shows the sentence "Build ..." in the toast and changes nothing else. B4: the folded bar has no badge and the unfolded bar has it again.
      - B5: a real service worker. The step changes the bytes of `dist/service-worker.js`, asks the browser to update, and puts the file back. The new worker waits, the badge is orange and reads `<commit>, update ready`, and the page does not reload (a marker in the page stays). It runs in WebKit and in Chromium.
      - B2 (fake worker, every browser): an init script gives `navigator.serviceWorker` a fake registration, so the page code of `main.ts` and `watchUpdate` run for real. No update at start is gray. A new worker that installs, or one that waits at start, is orange. The first worker of a first visit is never orange. A return to the front calls `update()`.
      - The label of the orange text is `Build <commit>, update ready. Close x-pdf fully and open it again.` The text is orange (red above green above blue by at least 80).
      - The first full run of unit 4.12 showed three faults in the checks. Each is fixed:
        - B1 taps Back first when a PDF is open, because the full check runs it after the steps that leave a PDF open.
        - P4-8 (`check-editor-polish4.mjs`) waits two frames after a resize. It expects the Right part to end where the badge starts when both share a row. WHY: the badge ends the bar, so the Right part moves left by the width of the badge.
        - The console check of `check-editor.mjs` accepts a failed request of `/service-worker.js`. WHY: the update check runs while step 12 stops the hub, and WebKit prints that to the console.
      - Old code (414cbbd): the first B1 step of the list and of the PDF fails at both sizes. The run then stops at B3, because no badge exists to tap. So the later steps did not run on old code.
      - Pictures use `editor-<browser>-build-badge-<NN>-<name>`: 01 list, 02 PDF, 03 and 04 orange with the real worker, 05 to 07 orange with the fake worker, 08 and 09 diagram.
    - Unit 4.12 part C runs SM-1 to SM-6 on a PDF and DM-1 to DM-5 in a diagram, in both browsers (`scripts/check-editor-shape-miss.mjs`, `check-editor-shape-resize-diagram.mjs`, Q-A 2:14.4). The PDF steps run at the end of `X_PDF_CHECK_ONLY=shape-resize`. The diagram steps run in `X_PDF_CHECK_ONLY=diagram-tools`.
      - The check patches `fetch` in the page and keeps the lines that the client log sends. The log sends every 5 s, so each step waits up to 16 s for its lines and then 6.5 s more, to be sure that no extra line comes.
      - Five strokes: a box with sides that bow out by 19 percent, three quarters of a circle, a good square with a pause of 400 ms and a move of 14 px, a good square with a hold of 650 ms, and a highlighter loop.
      - SM-1 and DM-1: the bent box writes `rule=box-error`, a value over the limit of 6.5, the size of the stroke and `also=oval-error:...`. SM-2 and DM-2: the open loop writes `rule=close-gap` with a value over 20.
      - SM-3 and DM-3: the pen that moves after a pause writes `rule=hold-moved` with a move over 4, a pause between 300 and 900 ms and `shape=box`. The stroke stays a plain stroke.
      - SM-4 and DM-4: the good square still snaps to one box, and the check counts exactly 4 lines for the 5 strokes. SM-5 and DM-5: the highlighter loop writes a line with the tool `highlighter` and a `line-` rule.
      - SM-6: the 4 lines are in the hub log file `client.log` (the check reads the part of the file that came after the steps started).
      - The unit tests are `packages/editor/tests/shape-miss.test.ts` (each rule, the nearest rule, the text) and `hold-break.test.ts` (the pause and the break).
        - `detectShape` gives the same answer as before: a one-time comparison of 414cbbd and this build used 20000 random strokes, each at 3 scales and with 2 tools. It compared 120000 results (18193 were shapes) and found no difference. The comparison is not in the repository.
      - Old code (414cbbd): in Chromium SM-1, SM-2, SM-3 (the line), SM-5, the count and SM-6 fail (no line comes). DM-1, DM-2, DM-3, DM-5 and the count fail. The steps that check what did not change pass: the stroke that the pen moved stays plain, the good square still snaps.
      - Pictures: `editor-<browser>-shape-miss-01-pdf-strokes` and `editor-<browser>-diagram-tools-05e-miss-strokes`.
    - Unit 4.12 part D runs P12-1 to P12-11 in both browsers (`scripts/check-editor-issue-picture.mjs`, Q-A 2:12.6). It is part of `X_PDF_CHECK_ONLY=visual-issues`. `X_PDF_CHECK_ONLY=issue-picture` runs the PDF steps alone.
      - WHY it exists: the steps P11-20 and P11-29 took the area at the bottom right of page 1, which has no text and no ink. A plain white picture passed them (mean difference under 12 of 255).
      - The steps P12-1 to P12-8 run at 1024 x 736 and 1590 x 1160 on a PDF with 40 pages. They scroll to page 3, draw a pen line, a highlighter stroke and a pen box that snaps, and take the picture of the page area.
        - P12-1 and P12-2: the page holds 3 strokes and a box. The screenshot of the area has ink pixels (saturated) and text pixels (dark, no color) to count.
        - P12-3 and P12-4: the picture holds at least 60 percent of the ink pixels and of the text pixels of the screenshot. P12-5: the size of the picture is the size of the area, and it takes under 30 s.
        - P12-6: the capture writes ONE `issue-capture` line with the area, the canvases, the empty copies, the bytes and the time. The check reads the line in the page, as the diagram steps read the `pen-tap` lines.
        - P12-7 and P12-8: a patched `toDataURL` gives `data:,` (P12-7) or throws (P12-8) for the page, ink and highlight canvases. The picture still holds the ink and the text. The log line counts the empty copies and the canvases that were painted again. The report goes to the hub, and its picture is over 20,000 bytes.
      - The steps P12-9 to P12-11 run in a diagram (`checkIssuePictureDiagram`, called from `check-editor-visual-issues-diagram.mjs`). They draw two pen lines and a pen box that snaps, count the pixels of the pen color, take the picture, and check the log line. Undo takes the ink away.
      - Old code (2ed2490): the picture of desktop WebKit has 0 ink pixels and 0 text pixels in a PDF (P12-3 and P12-4, both sizes) and in a diagram (P12-10, both sizes). P12-6 and P12-11 fail in both browsers (no log line). P12-7 fails in both browsers (no ink). P12-8 stops: the editor does not open ("The picture failed: canvas refused").
      - Pictures use `editor-<browser>-visual-issues-<NN>-<name>`: 20 the picture of page 3 (the canvas of the editor), 21 the screen, 22 the picture with empty or throwing copies, 23 the picture of a diagram.
    - Unit 4.13 runs LO-0 to LO-18 and LS-0 to LS-6 in both browsers at 1024 x 736 and 1590 x 1160 (`scripts/check-editor-list-order.mjs`, Q-A 2:15.2, Q-A 2:16.5, Q-A 2:17.2, Q-A 2:17.3). Run alone with `X_PDF_CHECK_ONLY=list-order scripts/dev/cleanenv.sh pnpm check:editor`. The full check runs it at the end of the steps.
      - The steps start a fake Mac with two projects and the real bridge, and open two devices A and B through the hub. A touch uses a finger (touch pointer) or a stylus (pointer type `pen`) and the floating bar is on.
      - LO-1 to LO-4 (line 1): the menu of a Mac folder has 7 colors, a red tag tints the Mac folder, the project folders and the diagram rows (pixel test), a blue tag on a project folder starts its own block, the icon colors follow, device B shows the tags, a reload keeps them, and a second tap takes them off.
      - LO-5 and LO-6 (line 3): a level steps 44 px and the guide line is in the middle of the step, in the file list and in the Diagrams part. A level that nobody moved keeps the order A to Z.
      - LO-7 to LO-14 (line 2): a finger drags a folder between two folders, a pen drags a folder to the end, the mouse drags a folder to the top, a pen drags a PDF between two PDFs, a finger drops a PDF on a line in another group, and a mouse drops a PDF on the middle of a group.
        - Each drag reads the drop line while the pointer is down. The line must sit at the gap (within 6 px) and at the depth of the pointer.
        - Device B shows the same order. A reload keeps it. LO-9: a new folder in an ordered level goes at the end.
      - LO-15: two devices move a folder at the same time. Every folder stays once and both devices show the same order. LO-17: a group cannot go into its own subgroup by a line. LO-14: every PDF shows once. LO-18: no page error and no console problem.
      - LS-0 to LS-6 (the sort button): a probe sets known dates. The page puts its file list data on `window.__xPdfLibrary` when the init script sets `window.__xPdfTest = { libraryProbe: true }` (`app/test-hooks.ts`). Nothing in the page sets it.
        - The data: one folder that holds a notebook (Kappa book), 3 PDFs and 4 subfolders (one empty, one with two subfolders that hold a PDF each), with added and changed dates in known days.
          - WHY one folder: in the full run the hub also holds the PDFs of earlier steps at the top level. The sort rows are the only rows of their folder.
        - LS-1: the button is in the file list bar after the color dots, 44 px at least, the default kind is Name (after a reload with no saved kind), and the menu has the 5 kinds and "Reverse order". The check mark is on Name and the menu is inside the window.
        - LS-2: each kind and its Reverse sort the folders, the PDFs and the folders of a level below. The folder dates come from the PDFs inside at any depth, an empty folder is last, a notebook is first in Type, and Reverse flips the rule.
        - LS-3: Custom clears Reverse, the line is grey, a tap on it does nothing and the menu stays open. LS-4: a reload keeps the kind of the device, and the second device keeps its own kind.
        - LS-5: a finger drag between two rows in Date changed switches to Custom with the message "Sort: Custom", the drop goes to the line, and the second device shows the order in Custom. A mouse drop on the middle of a folder keeps the kind and shows no message.
        - LS-6: the button and its menu work with a finger (tap), with the pen (pointer events of type `pen`, the pen tap rule) and with the mouse.
        - Device B starts in Custom (an init script sets `x-pdf.list-sort`), so LO-7 to LO-15 see the order that device A makes. LO-7 also checks that the first drag of device A, in the default kind Name, switches it to Custom with the message.
        - Old code (a2f1ee9, with only the probe added): LO-7 fails (no sort button, no message) and LS-1 stops, because the page has no sort button.
        - Pictures: 08 the open menu, 09 Date changed, 10 Date added, 11 Type, 12 Reverse on Date changed, 13 the message after a drag (the names are `sort-menu`, `sort-changed`, `sort-added`, `sort-type`, `sort-reverse`, `sort-toast`).
      - On the old code (50ca402) LO-1 stops, because a Mac folder has no menu. With the tag steps skipped, LO-5 and the 44 px step of LO-6 fail with 22 px. The drag steps cannot read the structure, because the old rows have no `data-parent`.
      - Pictures use `editor-<browser>-list-order-<NN>-<name>-<width>x<height>`: 01 and 02 the tags of the Diagrams folders (device A and B), 03 the drop line of a folder drag with a finger, 04 after two moves at once, 05 the drop line of a PDF drag with a pen, 06 the drop line in another group, 07 after a drop on the middle of a group.
    - Unit 4.13 part 3 runs LSR-0 to LSR-11 in both browsers at 1024 x 736 and 1590 x 1160 (`scripts/check-editor-list-search.mjs`, Q-A 2:17.4, Q-A 2:18.2, Q-A 2:18.3). Run alone with `X_PDF_CHECK_ONLY=list-search scripts/dev/cleanenv.sh pnpm check:editor`. The full check runs it after the list order steps.
      - The steps make test PDFs: a 40-page PDF with the word on pages 27 and 33, a 5-page PDF with 5 matches, a PDF in a group with 3 matches on one page, a PDF with 1 match, a PDF with accents, a PDF with no text (two pages) and a PDF with no match. Device A and device B work through the hub.
      - LSR-0 and LSR-1: the switch sits under the search box with two 44 px buttons, Names is the default, the Content switch changes the words of the search box, and the line "Reading the text of N of M PDFs" shows while the PDFs are read and goes away.
      - LSR-2: 4 rows in the order 5, 3, 2 and 1 matches, the group path, the match count, 3 lines for the PDF with 5 matches, the page labels, the bold word, a line of 44 px that stays inside the window.
      - LSR-3: `facade`, `SOUFFLÉ` and `crepe` find the accent text (Façade, Soufflé, Crêpe) and the bold word keeps the PDF letters. WHY rare words: the full check leaves other PDFs in the hub, and some hold the words cafe and creme. The PDF with no text gives no content match, Names finds its name, and Names does not read the text.
      - LSR-4: the red dot keeps one PDF, the blue dot keeps none.
      - LSR-5: a tap on the line "p. 33" opens page 33 with the word in the tool panel, "2 of 2", and the current mark on page 33. The line "p. 27" gives "1 of 2" on page 27.
      - LSR-6: a reload keeps Content and writes no new text for a stored PDF (a watcher counts the writes to the store `texts`). A second device starts on Names, reads its own copy of the text and finds the same 4 PDFs.
      - LSR-7: the text sits in `x-pdf-content-text` with the stores `plans` and `texts`, 40 pages for the long PDF and two empty pages for the PDF with no text. The check prints the stored size.
      - LSR-8: with `context.setOffline(true)` the search still finds the word. LSR-9: after a page delete the deleted page is not in the results. LSR-10: the text of a PDF in the Trash stays and is not searched, and Empty Trash removes it.
      - Old code (2bf9ecf): LSR-0 fails because the page has no switch, and the next step stops.
      - Pictures use `editor-<browser>-list-search-<NN>-<name>-<width>x<height>`: 01 the switch on Names, 02 the content results, 03 the accent results, 04 the red dot, 05 the PDF opened at page 33, 06 the second device, 07 the search with no network.
    - Unit 4.14 runs FIG1 to FIG13 in both browsers (`scripts/check-editor-figures.mjs`, Q-A 2:16.3, Q-A 2:16.4, Q-A 3:1.5). Run alone with `X_PDF_CHECK_ONLY=figures scripts/dev/cleanenv.sh pnpm check:editor`. The full check runs it after the list search steps.
      - The check has three devices on the test hub: a fake Mac with a figure folder, an iPad with no host and a fake Mac with the setting empty. A fake disk in memory holds 5 small PNG files in three folders. The fake Mac records each scan, read and write with its time.
      - FIG1: 5 figures in 3 folder rows with the counts, no copy row, and the same on the iPad. FIG2: the 7 color tags tint a figure and go away. FIG3: the Settings lines, and 0 scans on the Mac with the setting empty.
      - FIG4: no write for a figure with no ink. FIG5: one page with the pixel size of the PNG (the hub PDF and the page ratio). The Add, Select and page menu tools are off. FIG6: a stroke on the iPad shows on the Mac.
      - FIG7: the copy comes about 5 s after the last ink change (one write for two strokes). It has the pixel size of the PNG, the strokes darken the pixels, and the other pixels are the picture. FIG8: Export writes at once and says so.
      - FIG9: all ink erased writes the same bytes as the PNG. FIG10: a changed PNG of another size keeps the id. The stroke stays at the same pixel with no scale. The copy is written again.
      - FIG11: a deleted PNG moves the figure to the Trash with its ink. Restore brings it back. A new scan does not trash it again. The copy stays. FIG12: the other files are the same, the Mac with the setting empty did nothing, and no page or console error shows.
      - FIG13: an empty folder moves all figures to the Trash, Empty Trash deletes them, and no copy on the fake disk is touched.
      - `scripts/check-figures-pixels.mjs` has the helpers that read the size of a PNG, decode it in the page and compare the pixels. The desktop check uses them too.
      - Pictures use `editor-<browser>-figures-<NN>-<name>`: 01 the Figures part, 02 Settings, 03 an open figure with ink, 04 the changed figure, 05 the Trash.
    - Unit 4.14 unit tests: `figure-path.test.ts` (the names, the copy name, the PNG size), `figure-plan.test.ts` (the id, the page size, the plan of adds, changes and gone figures), `figure-link.test.ts` (the link with a fake disk), `figure-tree.test.ts`, `figure-copy.test.ts` (the plain picture, the no-copy rule) and `library-figures.test.ts`. The desktop tests are `figure-agent.test.ts` (the scan rules and the safe write) and `desktop-settings.test.ts`.
    - Unit 4.13 unit tests: `order-key.test.ts` (the key between two keys), `level-order.test.ts` (the sort of a level and the new keys), `library-order.test.ts` (place, can place, a move that changes the level, two devices that move at once, equal keys), `drop-target.test.ts` (the line or the middle from the pointer place), `diagram-folder-tags.test.ts` (the map `folders`) and `folder-order.test.ts` (an order change writes nothing in the folder).
    - Unit 4.13 sort unit tests: `list-sort.test.ts` (the saved choice, each kind and Reverse, ties, folder dates at any depth, an empty folder, a trashed PDF, a folder cycle) and `library-sort.test.ts` (the tree per kind, a drop in another kind, `canPlace` in the shown order, two devices that move at once).
    - Unit 4.13 content search unit tests: `content-text-record.test.ts` (the stored record), `content-page-plan.test.ts` and `content-stored-plan.test.ts` (which pages count), `content-hits.test.ts` (the lines with the bold word, the match count, the ranking), `content-jobs.test.ts` (the order of the reading jobs), `content-index.test.ts` (the reading loop, the prune and the search with a fake store), `content-input-idle.test.ts` (the quiet moment), `content-store.test.ts` (the IndexedDB store), `content-rows.test.ts` (the status line and the saved switch) and two tests in `search.test.ts` (the engine reads the tapped page first).
    - Unit 4.7 runs P5-1 to P5-15 in both browsers (`scripts/check-editor-polish5.mjs`).
      - Pinches cover fast lifts, render order, resting fingers, a single lift, cancellation, pen interruption and a lost lift.
      - Checks cover size steps, Fit return, floating drag, rotation, fold, reload, Lock, popups, Settings order and Reset.
      - P5-12 requires one hub log line for the first pinch. The isolated contexts mock log delivery and save traces.
      - Run alone with `X_PDF_CHECK_ONLY=polish5 scripts/dev/cleanenv.sh pnpm check:editor`.
      - Pictures use `editor-<browser>-polish5-`, then `float-row`, `float-column`, `float-folded`, `size-buttons`, `fit-back`, `high-contrast` or `high-contrast-settings`.
      - The base pictures use 768 x 1024. Add `-1180` for 1180 x 820, then `.png`.
    - Unit 4.7 unit tests cover the fling rule, nearest-page order, size rounding, Fit memory and floating placement.
      - Unit 4.10 changed the rules. `pinch-policy.test.ts` tests `canFling` (one finger only). `fit-return.test.ts` tests the Fit memory with no up-and-down place, the page anchor on a 40-page layout and the log text (Q-A 2:8.7).
      - P5-5 of polish 5 requires the same zoom and the same page and spot after the second Fit tap.
      - The theme tests require all High contrast text and icon pairs to meet 7:1.
    - Unit 3.1: `editor-<browser>-text-highlight-multiply.png`, `text-box.png`, `text-box-export.png`, `text-select-menu.png`, `comment-card.png` and `page-retry-note.png`.
    - Unit 2.2: `editor-<browser>-shapes.png` (freehand paths on the left, clean shapes on the right), `lasso-loop.png`, `lasso-menu.png`, `lasso-moved.png`, `lasso-resized.png` and `lasso-screenshot-result.png` (the PNG that the Screenshot made).
    - Unit 1.6: `editor-<browser>-p2-*.png`: `p2-toolbar-768`, `p2-toolbar-1180`, `p2-toolbar-folded`, `p2-settings-toolbar`, `p2-color-picker`, `p2-color-picker-highlighter`, `p2-theme-<theme>-view` and `-list` for each theme, `p2-select-mode`, `p2-page-menu`, `p2-add-page-fold` and `p2-rotate-fold`.
    - Unit 2.1: `editor-<browser>-30-export-768.png`, `31-export-1180.png`, `32-notebook-dialog-768.png`, `33-notebook-dialog-1180.png`, and `editor-<browser>-export-page-1.png` (page 1 of the exported file, drawn by the viewer). The exported files are in `check-logs/editor-<browser>-export-*.pdf`.
    - Unit 1.5: `editor-<browser>-11-pages-tab-768.png` to `21-toolbar-768.png` (Pages, page menu, lined and grid page with ink, rotated page with ink, Contents, Bookmarks, search at 768 and 1180 px, toolbar).
  - The hub data goes to a temp folder. The check deletes it at the end.
- `pnpm check:sync` builds the editor, starts the real hub on test ports 17058 and 17057, and opens two devices A and B in WebKit and Chromium. It prints `PASS` at the end when no step failed.
  - The steps: a new PDF from A on B, the live stroke on B before pen up (with its delay), the saved stroke, a stroke from B on A, offline strokes on both sides, undo per device, a hub restart, Empty Trash, color tags from A on B, and a stroke from A on B while B has Lock on.
  - Unit 1.5 steps 11 to 16: a lined page that A adds shows on B. The live stroke on an added page and on a rotated page shows on B at the right place. A rotation and a bookmark from A show on B.
    - An offline merge: A adds a page while B moves a page. Both survive and both devices show the same order.
    - Joined pages: A joins the pages of a second PDF and empties the Trash of it. The joined pages still show on A and on B, and the hub keeps their bytes.
  - Unit 2.1 step 17: A makes a grid notebook. B shows it, draws on it, and A shows the stroke. The "+" on B adds a grid page that A shows with the same kind.
  - Unit 1.6 step 18: A pins a color and B shows the pin. B removes it and A loses it. A copies a page with its ink, B shows the copy with the ink after the page, and an Undo on A takes the copy away on B.
  - Unit 2.2 step 19: A moves a selected stroke with the lasso. During the drag B shows no change. After pen up B shows the moved stroke and the old one is gone, and an Undo on A puts it back on B. A holds the pen on a rough box: B shows the clean box on the live layer during the hold and the saved box after pen up, and an Undo on A takes it away on B.
  - The check cuts only the WebSocket of B for the offline step.
  - The check accepts one WebKit page error: "Fetch API cannot load ... due to access control checks." for a hub file address (`/files/` and 64 hex digits) only. WHY: the check stops and cuts the test hub on purpose, and the app catches the failed fetch (Q-A 2:7.4).
  - Unit 4.6 steps SC-S1 to SC-S3 (`scripts/check-sync-scribble.mjs`): A writes a word and an underline. A scribbles over the word and keeps the pen down, and B shows the live zigzag.
    - After pen up, B shows the word gone, the underline and no leftover live zigzag. An Undo on A brings the word back on B.
  - Unit 3.1 step 20 checks live typing, offline edits in one text box, per-device undo, comments and text highlights.
    - Step 20h (unit 4.2): B searches "My notes" and sees "1 of 2". A deletes the comment, and B shows "1 of 1".
    - A reload keeps all three item kinds on B.
    - Text boxes and comments keep simultaneous remote edits during IME composition.
  - Unit 3.2 checks picture pixels after byte arrival, crop sync, offline insert, Trash retention and Empty Trash cleanup.
    - WebKit cuts the hub links for offline insertion. Chromium also disables network access.
  - The screenshots go to `check-logs/sync-*.png`.
- `pnpm check:desktop` builds the editor and the Mac app, and starts two apps with Playwright Electron. It prints `PASS` at the end when no step failed.
  - App A runs the hub on test ports 17078 and 17077. App B is a second Mac with the hub off.
  - Each app has its own temp app data, PDF folder and test Trash (`X_PDF_TEST_TRASH_DIR`). The check never touches your folders or your Trash.
  - The steps: Settings, Finder add, Add PDF, groups as folders, rename and move both ways, delete and Restore, Trash, the second Mac, the iPad path, changes while closed, a name clash, a missing folder, other files, Show in Finder, drag to move on disk, the Settings sections, and `install-macs --host this --dest <temp>`.
  - Step 19 (unit 1.5): page actions in the app (add, rotate, bookmark, join, delete). The PDF file in the folders of A and B keeps its SHA-256, and no new file shows.
  - Unit 2.1 steps 21 to 23:
    - 21: Export in the tool panel and in the row menu writes `New while closed (ink).pdf` next to the original and calls Show in Finder (the test hook `xPdfShown`). pdf-lib reads the copy: page count, turn of the first page, ink as path data. The original keeps its SHA-256. The copy is no new PDF in A and does not reach B.
    - 22: after a restart of A the folder link still skips the copy: no new PDF, nothing in the Trash, same bytes.
    - 23: Keep ink copies is off at the start. On: the copy of the PDF with changes comes at once and no other copy. A stroke from B makes A rewrite the copy, with the PDF closed on A and with it open. Off: a stroke from B writes no copy. The original keeps its SHA-256 in both folders.
  - The install step builds the last commit. Commit first.
  - The check never takes the focus (unit 2.1, Q-A 12.1). It sets `X_PDF_BACKGROUND=1` for each app, also for the installed app.
    - In this mode the app uses the activation policy "accessory" (no Dock icon, never the front app), shows its window with `showInactive()`, never calls `focus()`, and does not throttle the page.
    - Only the checks set the variable. The normal app opens in front, as before.
  - Step 25 (unit 2.2): in the app, a held box becomes a shape, and the lasso Screenshot hands a picture to the Mac (25a). Export writes the box into the copy, and the original keeps its SHA-256 (25b).
    - WHY the test hook `xPdfCopied`: the page cannot read the clipboard of the Mac. In test mode (`X_PDF_TEST`) the main process records the size of the picture and leaves the real clipboard of the user alone. The check reads the record.
  - Step 24 (unit 1.6): the theme Nord colors the app, and the app saves the area color in `window-color.json` in its app data. Light saves the Light color again.
  - Unit 3.1 step 26 checks text, comments and snapped highlights in Keep ink copies.
    - It checks native Copy text, Unicode PDF comments, the embedded font and a lasso Screenshot with all item kinds.
    - Test hooks leave the real clipboard alone. The original PDF keeps its SHA-256.
  - Unit 3.2 step 27 checks the Mac picture picker, Keep ink copies, image objects and rendered Export pixels.
    - It checks that the original SHA-256 stays unchanged. The existing no-focus step still runs.
  - Unit 4.14 desktop steps FIG D1 to FIG D17 (`scripts/check-desktop-figures.mjs`) run on the real app, the real IPC and the real disk. Run them alone with `X_PDF_CHECK_ONLY=figures scripts/dev/cleanenv.sh pnpm check:desktop`. The full desktop check does not run them.
    - The check copies `~/Documents/x-editor/blog-figures` into a temp folder. It adds a nested PNG, a hidden PNG, a stray `(ink).png` file and a text file. It sets the temp folder on app A. App B is a client with the setting empty.
    - WHY a copy: the check never writes into the real folder. FIG D16 hashes every file of the real folder before and after the run and shows no difference.
    - FIG D1 to FIG D3: the figure rows and the folder rows on both Macs, the 7 tags, and the Settings lines. FIG D4: no file changes without ink. FIG D5: the page has the pixel size of the real PNG, and the page tools are off on both Macs.
    - FIG D6: app A writes the copy about 5 s after the last stroke on app B. It has the pixel size of the original. Only the pixels of the strokes changed, and no pixel outside the stroke rows changed. FIG D7: the strokes show on app A and the original keeps its SHA-256.
    - FIG D8: Export writes at once. FIG D9: all ink erased writes the same bytes as the PNG. FIG D10 and FIG D15: every other file of the temp copy has the same bytes and name, and no file of the fixed set changed.
    - FIG D11: a changed PNG of 3000 x 1500 pixels keeps the stroke at the same pixel. FIG D12: a deleted PNG goes to the Trash with its ink, and the copy stays.
    - FIG D13: a poll every 10 ms never misses the copy name after the first write. Each write moves a new file over it. A hidden temp file shows in the same folder and none is left.
    - FIG D14: with the setting empty, app A scans and writes nothing. App B refuses a forced write at the IPC. When the setting is set again, the missing copy is written. FIG D17: no page or console error. Step 20 (the focus watcher) runs as in the other parts.
    - Pictures in `check-logs/`: `desktop-A-figures-part.png`, `desktop-A-figures-settings.png`, `desktop-A-figures-trash.png`, `desktop-B-figure-open.png`, `desktop-B-figure-changed.png`, `desktop-figures-copy-hero.png` and `desktop-figures-copy-changed.png`.
  - Unit 4.3 steps MD1 to MD16 (`scripts/check-desktop-markdown.mjs`) import Markdown through the real Mac bridge.
    - They check the "+" menu, the File menu shortcut, the busy note, duplicate blocking and the selected group.
    - `pdftotext` checks Vietnamese text and Mermaid labels. `pdfimages` checks a linked PNG, a picture in a parent folder and a raw `<img>` tag (MD14). A caption of only a number is not printed (MD15). The Mermaid block must be drawn and not kept as code (MD16). A missing picture gives one warning.
    - A second import gets `sample 2.pdf`. The first PDF syncs to the second Mac.
    - A real dropped `.markdown` file keeps its disk path. A missing source shows an error and adds no PDF.
    - Run only these steps with `X_PDF_BACKGROUND=1 X_PDF_CHECK_ONLY=markdown pnpm check:desktop`.
    - Screenshots: `desktop-A-markdown-page-1.png` and `desktop-A-markdown-mermaid.png` in `check-logs/`.
    - The sample PDF is `check-logs/desktop-A-markdown-sample.pdf`. Its source is `check-logs/markdown-sample/sample.md`.
  - Unit 4.11 steps D11-1 to D11-5 (`scripts/check-desktop-visual-issues.mjs`) run right after step 1, on the temp hub folder of app A.
    - D11-1: the round button is 40 x 40 px, 16 px from the bottom and right. D11-2: a drag gives the picture under the content security policy of the app. The screen has 2 pixels for each CSS pixel, so the picture has up to 2 times the size of the area.
    - D11-3: Send issue reaches the hub on the plain port with the origin `x-pdf://app`. The toast shows and the folder holds `report.json` and `picture.png`.
    - D11-4: the Visual issues tab shows the picture of the report (a blob address). D11-5: Mark resolved saves the note.
    - A change of the list after a send was found here: the tab showed an old list for 5 seconds. `IssuePanel` now loads again after each change of the queue.
  - Unit 4.8 steps DG1 to DG7 (`scripts/check-desktop-diagrams.mjs`) run the bridge inside the Electron main process of app A.
    - The check sets `X_PDF_DIAGRAM_ROOTS` for app A to a throwaway project root with a FAKE OpenChamber server. Every other app start gets an empty value.
    - DG1: A and B show the same Mac folder, the projects and the diagram rows. DG2: B opens a diagram with 90 elements under the content security policy of the app.
    - DG3: B draws a pen stroke with an even width and presses Save. The fake server gets one PUT with author `you` and the right `expected` version, and one PNG picture.
    - DG4: A shows version 3 and opens the saved stroke. DG5: a write of the agent shows in B within seconds.
    - DG6: B asks no host other than the hub. DG7: no page or console error.
    - Run only these steps with `X_PDF_BACKGROUND=1 X_PDF_CHECK_ONLY=diagrams pnpm check:desktop`. The full check runs them after the Markdown steps, with a restart of app A.
    - Screenshots: `desktop-B-diagrams-list.png`, `desktop-B-diagrams-diagram.png` and `desktop-A-diagrams-diagram.png` in `check-logs/`.
  - Step 20: a watcher reads the front app every 150 ms with `lsappinfo`. It needs no permission prompt.
    - It runs from before the first app starts to the end.
    - The step fails if an app of the check, Electron, Chrome or Chromium is the front app.
    - An app with one of these names counts only when its bundle is in this repo, in the Playwright cache or in a check folder, or when its path is unknown. WHY: an Electron app of another repo that you open during a run has the same name "Electron" and gave a false hit on 2026-11-29 (the app of `x-browser`).
    - It prints the front app names that it saw.
  - The screenshots and `desktop-A-folder-tree.txt` go to `check-logs/`.
- `pnpm check:pen-test` builds the pen test page, starts the real server, and tests the page in WebKit and Chromium with synthetic pen and touch events. It prints `PASS` at the end when every step passed.

Desktop WebKit cannot make synthetic Touch Events. Both checks print SKIP for those steps. Playwright WebKit cannot go offline with a service worker. The editor check stops the server instead for that step.

## Files

- `packages/pen-test/src/analysis.ts`: the rules and the totals. Pure code.
- `packages/pen-test/src/report-text.ts`: the text of the report.
- `packages/pen-test/src/main.ts`: the page.
- `packages/pen-test/server/server.ts`: the HTTPS server and the HTTP setup server.
- `packages/pen-test/public/sample.pdf`: the sample page. `pnpm make-sample-pdf` in `packages/pen-test` makes it again.
- `scripts/check-pen-test.mjs`: the browser check of the pen test.
- `packages/editor/src/main.ts`: the editor page. It starts storage and switches between the file list and the PDF view.
- `packages/editor/src/library/`: the file list data in Yjs (groups, PDFs, figures, Trash) and the name rules. Pure code.
  - `library-model.ts` also holds the figure entries (unit 4.14): `addFigure`, `replaceFigure`, `markFigureGone`, `figures()` and `pdfFiles()` (the library without figures).
  - `tags.ts`: the 7 color tags and the first color of a row (`tintColor`, unit 4.10), and the block rule of an open folder (`rowTint`, `blockTag`, unit 4.11). `change-stamp.ts`: writes the date of the last change at most once a minute.
  - `order-key.ts`: the key between two keys (`orderBetween`, `orderSeries`, unit 4.13). `level-order.ts`: the sort of a level (`sortLevel`, the kind Custom) and the new keys of a move (`placeKeys`, `adoptKeys`). `library-model.ts` holds `canPlace` and `placeItem`.
  - `list-sort.ts`: the 5 sort kinds of the sort button, the saved choice (`parseSortChoice`), the folder dates (`folderDates`) and the sort of the PDFs and the folders of a level (`sortFiles`, `sortGroups`, unit 4.13). Pure code.
- `packages/editor/src/app/`: the per-device preferences and small shared parts.
  - `sizes.ts`: the size ranges of the tools. `ui-scale.ts`: the UI scale. `prefs.ts`: the saved tool, view and scale state, the sort kind of the device (`x-pdf.list-sort`, unit 4.13) and the list search switch (`x-pdf.list-search-mode`, unit 4.13) and the folds of the Figures part (`x-pdf.figures-folded`, `x-pdf.figure-flips`, unit 4.14). `test-hooks.ts`: the switches that a check sets (`fault`, `diagramProbe`, `libraryProbe`).
  - `icons.ts`: the inline SVG icons. `fold-text.ts`: the search text without case and accents.
  - `toolbar-buttons.ts`: the 24 toolbar buttons, their saved visibility, and the Lock, tool and fold rules. Pure code.
  - `toolbar-order.ts`: the three default parts, order migration and button moves. `panel-width.ts`: panel width limits. Pure code.
  - `pins.ts`: the start pins, add, remove and the limit of 12. Pure code. `presets.ts`: the start colors and the grid of 24 colors.
  - `themes.ts`: the seven themes, `resolveTheme`, the contrast rule, and the tint and folder line of the list (`tintMix`, `folderLine`, `mixColors`, `tintGround`) and the folder icon colors (`folderIconColor`, unit 4.11). `theme-apply.ts` applies colors and follows device mode.
  - `floating-prefs.ts`: per-device floating controls and pure placement. `viewer/floating-toolbar.ts` reuses the toolbar controls.
- `packages/editor/src/ink/`: the stroke format, point encoding, center line, eraser and undo per device. Pure code.
  - `shape-detect.ts`: tells a line, a box or an oval from the points of a stroke, and refuses writing (unit 2.2). The thresholds are named constants with a WHY comment. `hold-detector.ts`: the 0.5 s hold timer, with a clock that tests can fake. It tells the caller once for each stroke when a move over 4 px ends a pause of 300 ms or more (unit 4.12 part C).
  - `shape-miss.ts`: the rule ids, the numbers and the text of the `shape-miss` log line (unit 4.12 part C). Pure code. `explainShape` in `shape-detect.ts` collects the misses. `shape-log.ts` writes the line to the client log. The PDF view and the diagram hand tools call it.
- `shape-resize.ts`: the resize after hold to shape (unit 4.12). `resizedFrame` scales a box or an oval about its center and moves the end of a line. `ShapeResize` holds the 4 px dead zone and the latch. Pure code. It uses the `frame` that `shape-detect.ts` gives.
  - `scribble-detect.ts`: tells a scribble from the points of a stroke and gives the area that it covers (unit 4.6). The thresholds are named constants with a WHY comment. Pure code. It uses `convexHull` of `shape-detect.ts`.
  - `scribble-erase.ts`: the strokes and highlights that a scribble deletes, and `eraseByScribble`, which deletes them in one undo step. Pure code except for the ink document.
  - `stroke-line.ts`: shared center-line commands, light causal curves, exact shape corners and the 2 screen pixel lift rule.
  - `lasso-select.ts`: the strokes and boxes that have any part inside a loop or crossed by it (unit 4.2). `lasso-transform.ts`: bounds, the padded box (`padBox`), move, resize with proportions, the copy offset and the new stroke after a transform.
  - `hold-grow.ts`: the hold to grow rule (starts after 0.6 s, full size 1 s later).
  - `corner-hit.ts`: the 44 px square corner targets and the nearest corner rule. Pure code.
  - `ink-doc.ts` also has `addStrokes` and `replaceStrokes`: one Yjs transaction for each lasso action, so it is one undo step.
  - `page-items.ts`, `item-store.ts`: text, highlights, comments and pictures, with per-device undo. Text uses nested Y.Text.
    - `picture-item.ts`: picture fields, crop fractions, full-frame recovery, fit and pixel size limits.
    - `picture-undo.ts`: keeps required fields when a concurrent edit prevents Yjs from restoring their old values.
  - `text-layout.ts`, `font-metrics.ts`: shared screen and Export line wrapping with Noto Sans advances.
  - `text-diff.ts`, `text-composition.ts`: field edits, caret mapping and IME candidates that keep concurrent remote text.
  - `item-geometry.ts`: item bounds, hit tests, lasso selection and transforms.
- `packages/editor/src/input/finger-taps.ts`: two-finger undo pairs, three-finger redo pairs and run summaries. Pure code.
- `packages/editor/src/input/contact-kind.ts`: the rules that tell the stylus from a finger. Pure code.
- `packages/editor/src/input/pen-tap.ts`: the rule that runs a bar button at pen up and drops the click of the same tap (unit 4.11). Pure code. `pen-tap-dom.ts` listens on the window and writes the log line. It also covers the sort button of the file list bar (unit 4.13).
- `packages/editor/src/pages/`: the page list of a PDF in its ink document (unit 1.5). Pure code except `page-list.ts`, which reads and writes Yjs.
  - `page-id.ts`: the page ids and the ink array names. `order-key.ts`: the order keys between two pages.
  - `page-model.ts`: builds the ordered visible pages from the maps. `page-list.ts`: the maps and the page actions. `rawPageMaps` gives the maps of a document, so that the content search reads the same pages (unit 4.13).
  - `rotation.ts`: the turn of a point and of a canvas. `outline-map.ts`: maps the Contents of the PDF to the page list.
  - `page-selection.ts`: the marks of the select mode (unit 1.6). Pure code. `page-list.ts` also copies pages with their ink and deletes many pages in one step.
- `packages/editor/src/search/`: the text search inside a PDF (unit 1.5). Pure code except for the reading of the pages.
  - `page-text.ts`: folds the text and finds matches across text items. `mark-rects.ts`: the boxes of the yellow marks.
  - `search-engine.ts`: reads the pages a few at a time, counts the matches and keeps the current match. `prefer` puts one page first, so that a tap on a content line shows its match at once (unit 4.13). `page-text.ts` also joins the items for the content search (`joinItems`).
  - `search-rows.ts`: page rows, marked context text and the visible row window. Pure code.
  - `select-words.ts`: word boxes, reading order and selection in either direction.
  - `note-search.ts`: the text, the matches and the mark rectangles of text boxes and comments (unit 4.2). `note-engine.ts`: counts the note matches over the page list and keeps the current match. Both are pure code.
- `packages/editor/src/content-search/`: the content search of the file list (unit 4.13 part 3). Pure code except the two files that touch IndexedDB.
  - `text-record.ts`: the stored text of one PDF (one string for each page) and its checks. `page-plan.ts`: which pages of which PDF the view shows. `stored-plan.ts`: reads the plan of a closed PDF from its ink document.
  - `hits.ts`: finds the matches in the stored text, cuts the lines with the bold word and ranks the PDFs. `jobs.ts`: the order of the reading jobs and the progress count.
  - `input-idle.ts`: the quiet moment of the user. The reader waits for it before each job and after each few pages. Pure code, the page gives the clock.
  - `content-index.ts`: the reading loop, the text in memory, the prune of old text and the search. It takes its store and its readers as arguments. `content-store.ts`: the IndexedDB database `x-pdf-content-text`.
- `packages/editor/src/viewer/`: the pages, the zoom, the ink canvases, the toolbar, the size slider and the input of the PDF view.
  - `pdf-view.ts`: joins the toolbar, the panels, the page column and the live stroke. `page-column.ts`: the page layout, the scroll, the pointer mapping and the pinch run. `pinch-frame.ts`: the transform, scroll and zoom of a pinch frame (unit 4.2). Pure code. `page-anchor.ts`: the page and spot at a scroll position, and the scroll position for a page and spot (unit 4.10). Pure code. `fit-return.ts`: the Fit width memory and its log text. `pinch-policy.ts`: the pinch start rule and the glide rule.
  - `page-surface.ts`: the canvases of one page. `render-page.ts`, `template-art.ts`, `pdf-pool.ts`: draw a PDF, joined or template page.
  - `detail-rect.ts`: visible detail bounds, margin and pixel cap. Pure code. `detail-layer.ts`: cancelable sharp PDF and ink canvases.
  - `side-panel.ts`, `pages-tab.ts`, `contents-tab.ts`, `bookmarks-tab.ts`, `page-thumbs.ts`: the side panel and its tabs.
  - `panel-resize.ts`: panel edge drags, reset and per-device widths, with one final page layout.
  - `page-actions.ts`, `page-drag.ts`, `join-picker.ts`: the page menu, the drag to move and the list of PDFs to join. `page-actions.ts` has the switch `fixed`: a figure has one page, so every page action is off (unit 4.14).
  - `tool-panel.ts`, `search-section.ts`, `search-controller.ts`: the tool panel on the right and the search in it. The section has the switch "PDF text | My notes". The controller runs the PDF engine or the note engine. `show(query, page)` opens the search on a word and a page, without saving the switch (unit 4.13 part 3). `pdf-document.ts` also has `readPdfText`, which reads the text of every page with no drawing.
  - `search-results.ts`: the search result list. It mounts only the rows near the visible part.
  - `export-section.ts`: the Export section of the tool panel. For a figure on a Mac it says "Export PNG" and writes the `(ink).png` copy (unit 4.14).
  - `color-picker.ts`: the color grid, the color input and the Pin button. `pin-bar.ts`: the pinned colors on the toolbar, with the long press and the right-click that remove a pin.
  - `lasso.ts`: the lasso (loop, selection, move, resize, the menu actions). `lasso-overlay.ts`: the dashed box, the corner handles, the move handle and the menu above it (it keeps the menu away from the handle).
  - `take-screenshot.ts`: the Screenshot of the lasso. `page-picture.ts`: draws the area of a page (PDF or template, and ink) into a PNG.
  - `item-tools.ts`, `text-editor.ts`, `text-select.ts`, `comment-card.ts`: text editing, word selection and comment cards.
  - `picture-insert.ts`, `picture-decode.ts`, `picture-cache.ts`, `picture-crop.ts`: insertion, image preparation, bounded decoding and the crop frame.
  - `item-paint.ts`, `note-font.ts`: item painting and loading the shared font.
  - `render-guard.ts`, `canvas-budget.ts`: render timeouts, retries and the canvas pixel limit.
- `packages/editor/src/export/`: Export, the notebook and Keep ink copies (unit 2.1). Pure code except where it says.
  - `export-plan.ts`: the page list and the ink of each page become the list of pages to write. `page-box.ts`: the visible box, the turn and the UserUnit of a PDF page.
  - `ink-content.ts`: the ink and the template lines as PDF drawing operators. `ink-copy-name.ts`: the rule for the name ` (ink).pdf`.
  - `build-pdf.ts`, `export-outline.ts`, `pdf-content.ts`: build the new PDF with `@cantoo/pdf-lib` (copy the pages, add the ink, write the table of contents). They never change the original bytes.
  - `export-job.ts`, `stored-file.ts`: gather the parts of an open file, or of a file that is not open, and build the PDF.
  - `exporter.ts`, `deliver.ts`: one export at a time, with one plain answer. A Mac writes the copy and shows it in Finder. An iPad opens the share sheet. A browser downloads the file.
  - `picture-area.ts`: the area, the scale and the file name of a Screenshot (unit 2.2). `deliver-picture.ts`: the one place that delivers the picture. The Mac app copies it, an iPad shares it, a browser copies it or downloads it.
  - `notebook-pdf.ts`: the real 1-page A4 PDF of a notebook.
  - `ink-copy-keeper.ts`, `copy-queue.ts`, `ink-changes.ts`: Keep ink copies. The rules, the schedule (5 seconds after the last change, one PDF at a time) and the test whether a PDF has changes. A second keeper in `main.ts` uses the same code for the `(ink).png` copies of figures (unit 4.14).
  - `text-content.ts`, `comment-content.ts`, `font-bytes.ts`: selectable text, real PDF comments and the embedded font subset.
  - `picture-content.ts`: image objects under the ink, with a clip rectangle for the crop.
- `packages/editor/src/assets/fonts/`: Noto Sans Regular and its SIL Open Font License.
- `scripts/make-font-metrics.mjs`: rebuilds the advance table when the font changes.
- `packages/editor/make-test-pdf.mjs`: makes small test PDFs with text and an outline for the checks.
- `packages/editor/src/list/`: the file list screen.
  - `file-list.ts`: the screen and its rows, and the sort button and its menu (unit 4.13). `popup-menu.ts`: the menu of a button. A line can be grey (`disabled`). `row-parts.ts`: small row parts, the tint of a row and the folder icon color.
  - `find.ts`: the name search and the color filter. Pure code. `date-text.ts`: the date text. Pure code.
  - `content-rows.ts`: the content line button, the match count text and the reading line text (unit 4.13 part 3). `file-list.ts` draws the content results.
  - `recent.ts`: the Recent list (unit 4.1): add, move to the top, the cap of 8, remove, and the ids to show. A diagram is the id "diagram:" and its key (unit 4.10). Pure code. `prefs.ts` keeps it in localStorage.
  - `list-drag.ts`: drag to move, with the drop line. `drop-target.ts`: pure code that turns a pointer place into "inside a group" or "a line before a row". `drop-aim.ts`: reads the rows in the page and gives the place of the line. `tag-menu.ts`: the menu of the 7 color tags, for a group, a PDF and a Diagrams folder. `thumbs.ts`: the first-page pictures, one at a time.
  - `markdown-menu.ts`: the bridge check and the optional menu entry. `markdown-import.ts`: import status, duplicate blocking and delivery.
- `packages/editor/src/storage/`: IndexedDB for the PDF bytes (by SHA-256), the Yjs documents and the first-page pictures, and the storage facts.
  - `write-guard.ts`: the dirty and retry rule of a store that refused a write (unit 4.10). Pure code. `store-guard.ts`: watches the transactions of one `y-indexeddb` store and writes its full state again. `yjs-stores.ts` uses both.
- `packages/editor/src/sync/`: the link to the hub.
  - `room-link.ts`: one Yjs document over one WebSocket room, with reconnect.
  - `hub-sync.ts`: the library link, full PDF and ink copies, `sources` and `pictures` bytes, and local cleanup.
  - `live-message.ts`: the format of the live stroke and the remote live strokes. Pure code.
  - `live-share.ts`: sends and receives the live stroke through Yjs awareness.
  - `sync-status.ts`: the Synced, Syncing and Offline status.
- `packages/editor/src/diagrams/`: the oc2 diagrams in the editor (unit 4.8). Pure code except where it says.
  - `diagram-model.ts`: the types, the validators, the key `<mac>|<path>|<slug>`, the scene hash, the size limits and the grouping Mac, project, diagram. It also holds the map `folders` for the tags of the folders (unit 4.13).
  - `save-state.ts`: the state of an edit (editing, queued, sent, clash, failed), Keep mine and the row note.
  - `diagram-store.ts`: IndexedDB `x-pdf-diagrams` for scenes, pictures and unsaved edits. `hub-files.ts`: upload and download of bytes by SHA-256.
  - `diagram-sync.ts`: the link to the room `diagrams`, the scene downloads, the save queue and the answers. It reads and writes Yjs and IndexedDB.
  - `diagrams-part.ts`: the part "Diagrams" in the file list. `device-label.ts`: the device name in the version reason.
  - `diagram-view.ts`: the full screen view with Back, Save, the clash bar and the finger taps.
  - `diagram-bars.ts`: the x-pdf toolbar and the floating toolbar of the diagram view (unit 4.9). It keeps the tool state and moves the Excalidraw bar.
  - `hand-tools.ts`: the tool layer over the Excalidraw canvas (pen, highlighter, eraser, scribble, hold to shape, lasso, keys). It lives in the lazy chunk.
  - `hand-line.ts`: the hand line element, the pressure and the size mapping. `hand-erase.ts`: the eraser Whole, Part and the scribble pick, on hand lines and on marked pen shapes (eraser only).
  - `hand-shape.ts`: a detected shape as a normal element. `hand-lasso.ts`: the elements that a loop picks. `diagram-coords.ts`: screen and scene points. `avoid-bar.ts`: the shift of the Excalidraw bar. All pure code.
  - `excalidraw-mount.ts`: the lazy chunk with React and Excalidraw. `excalidraw-assets.ts`: the font folder and the `FontFace` wrapper. `font-source.ts`: the removal of the esm.sh fallback. Pure code.
- `packages/editor/src/figures/`: the figures, the PNG pictures that you draw on (unit 4.14). Pure code except where it says.
  - `figure-path.ts`: the copy name ` (ink).png`, which names are figures, the safe path, the PNG size from the header, the limit of 25 million pixels and its message. `figure-types.ts`: the types of the scan answer.
  - `figure-scale.ts`: the pen scale of a figure, the picture width over 1000 (Q-A 3:5.3). `figure-id.ts`: the id of a figure from its path. `figure-pdf.ts`: the PDF of one page that has the pixel size of the PNG. `figure-plan.ts`: compares the figures in the library with the scan and gives the adds, the changes, the Trash moves and the returns.
  - `figure-link.ts`: runs the plan in rounds, stores the PDF bytes, changes the library and tells the copy keeper. It never writes the disk.
  - `figure-tree.ts`: the folder rows of the Figures part from the figure paths. `figures-part.ts`: the part "Figures" in the file list.
  - `figure-copy.ts`: draws the original PNG and the ink into the copy (it needs a canvas). `figure-copy-job.ts`: reads the PNG and the ink of one figure, open or stored, and gives the bytes to write.
- `packages/editor/build/service-worker-source.ts`: the offline service worker. It also keeps the Xiaolai fonts of Excalidraw in the cache `x-pdf-fonts` on first use.
- `packages/hub/src/server.ts`: the HTTPS server of the editor and the hub, and the HTTP setup server.
- `packages/hub/src/sync-hub.ts`: the hub. It serves the Yjs rooms over WebSocket and the PDF bytes over HTTPS. It has no Electron code.
  - `picture-retention.ts`: retains known picture hashes when a returning device replaces the plain list.
  - `cleanup.ts` remembers byte references before its delayed cleanup, so a quick Empty Trash still frees them.
  - `diagram-retention.ts`: reads the fields `sha` and `pic` of the maps `entries` and `requests` in the room `diagrams`. The cleanup keeps these bytes (unit 4.8).
- `packages/hub/src/room-store.ts`, `file-store.ts`: the rooms and the PDF bytes on disk.
- `packages/hub/src/visual-issues.ts`: the report rules and the store of the visual issues (unit 4.11). `visual-issues-routes.ts`: their routes. `hub-server.ts` mounts the routes on both ports.
- `packages/hub/src/room-name.ts`, `origin-policy.ts`, `data-dir.ts`, `cleanup.ts`: the room names, the allowed origins, the data folder and the cleanup rules. Pure code.
- `packages/hub/src/make-cert.ts`, `tls.ts`, `setup-page.ts`: the certificate and the setup page. The pen test uses them too.
- `scripts/check-editor.mjs`: the browser check of the editor.
- `scripts/check-editor-polish2.mjs`: the browser steps 39 to 46 of unit 1.6. `check-editor.mjs` runs them and passes its helpers.
- `scripts/check-editor-lasso.mjs`: the browser steps L1 to L9 of unit 2.2. `check-editor.mjs` runs them and passes its helpers.
- `scripts/check-editor-recent.mjs`: the browser steps RL1 to RL14 of unit 4.1. `check-editor.mjs` runs them and passes its helpers and the browser context.
- `scripts/check-editor-polish3.mjs`: the browser steps P3-1 to P3-7 of unit 4.2. It ends with the sweep.
- `scripts/check-editor-polish4.mjs`: the browser steps P4-1 to P4-8 of unit 4.4. They run after polish 3.
- `scripts/check-editor-pen.mjs`: pen frames, dot size, end widths, tap logs, sharp zoom and stroked Export checks.
- `scripts/check-editor-scribble.mjs`: the browser steps SC-1 to SC-7 of unit 4.6. It also exports the seeded word and scribble paths and the pen path helper. `check-editor.mjs` runs it and passes its helpers.
- `scripts/check-editor-polish5.mjs`: the browser steps P5-1 to P5-15, isolated log mock, trace and two-size screenshots.
- `scripts/check-editor-polish6.mjs`: the browser steps P6-1 and up of unit 4.10. `check-editor.mjs` runs them and passes its helpers.
- `scripts/check-editor-diagrams.mjs`: the browser steps 0 to 18 of unit 4.8. It has the fake OpenChamber server and the throwaway projects, and `check-desktop-diagrams.mjs` reuses them.
- `scripts/check-editor-diagram-tools.mjs`: the browser steps 1 to 19 of unit 4.9 and the steps 20 to 22 of unit 4.10. `check-editor-diagram-tools-kit.mjs` has its helpers (view, pixel measure, strokes with a hold, contacts in the iPad event order, toolbar picks).
- `scripts/check-editor-polish6-list.mjs`: the steps P6-19 to P6-25 of unit 4.10 (the tint of a tagged row and the space of a folder row). `check-editor-polish6.mjs` calls it.
- `scripts/check-editor-list-order.mjs`: the steps LO-0 to LO-18 and LS-0 to LS-6 of unit 4.13 (tags on Diagrams folders, the drop line, the order, the 44 px step and the sort button). `check-editor.mjs` calls it.
- `scripts/check-editor-list-search.mjs`: the steps LSR-0 to LSR-11 of unit 4.13 part 3 (the content search of the file list). `check-editor.mjs` calls it.
- `scripts/check-editor-polish6-zoom.mjs`: the steps P6-26 to P6-29 of unit 4.10 (the Fit return and the glide rule). `check-editor-polish6.mjs` calls it.
- `scripts/check-editor-zoom-kit.mjs`: helpers of the zoom steps (`placeOf`, `pageStep`, `wheelZoom`, `touchPan`).
- `scripts/check-editor-diagram-recent.mjs`: the steps 19a to 19i of unit 4.10 (the diagrams in Recent, and the space of the Diagrams folders). The diagrams check calls it with its fake Macs.
- `scripts/check-editor-diagram-bars.mjs`: the steps 20 to 22 of unit 4.10 (the bars at the iPad sizes, the floating pins and pen taps, the stuck pen). The diagram tools check calls it.
- `scripts/check-editor-pen-tap.mjs`: `penTap` and `penDrag`. They send the events of a stylus, with or without a stylus Touch, to the element at a point. `penTap` sends no click when `click` is false (unit 4.11).
- `scripts/check-editor-pen-bars.mjs`: the steps P11-0 to P11-6 of unit 4.11 (pen taps with no click on the bars of a PDF). `makeTapper` counts the taps.
- `scripts/check-editor-tint.mjs`: the steps P11-7 to P11-12 of unit 4.11 (the block tint and the folder icon).
- `packages/editor/src/app/build-badge.ts`: the build commit on the top bar (the element, its fit and its toast). `build-update.ts` is the pure part: the text and the watch of the service worker registration (unit 4.12 part B).
- `scripts/check-editor-build-badge.mjs`: the steps B1 to B5 of unit 4.12 part B (the build commit on the list bar, the PDF bar and the diagram bar, and the orange `update ready`).
- `scripts/check-editor-shape-miss.mjs`: the steps SM-1 to SM-6 of unit 4.12 part C (the `shape-miss` lines of the hub log for a PDF). `check-editor-shape-miss-kit.mjs` has the helpers: the `fetch` patch, the bent square, the open loop and the line parser. The diagram steps DM-1 to DM-5 are in `check-editor-shape-resize-diagram.mjs`.
- `scripts/check-editor-shape-resize.mjs`: the steps SR-1 to SR-8 of unit 4.12 (the resize after hold to shape on a PDF). `check-editor-shape-resize-diagram.mjs` has the diagram steps 11c to 11h. The diagram tools check calls it.
- `scripts/check-editor-issue-picture.mjs`: the steps P12-1 to P12-11 of unit 4.12 part D (the ink and the text in the picture of a visual issue). `checkVisualIssues` calls it for the PDF. The diagram steps run from `check-editor-visual-issues-diagram.mjs`.
- `scripts/check-editor-visual-issues.mjs`: the steps P11-13 to P11-40 of unit 4.11 on the file list and the PDF view. `check-editor-visual-issues-kit.mjs` has its helpers. `check-editor-visual-issues-diagram.mjs` has the diagram steps P11-34b to P11-45.
- `packages/editor/src/viewer/bar-copy.ts`: the copy of the sync status and the cog button for a second toolbar. The PDF view and the diagram view use it.
- `packages/editor/tests/hand-items.ts`: element builders for the unit tests of the diagram tools.
- `packages/editor/tests/hand-paths.ts`: seeded hand-like paths for the unit tests of scribble to erase (scribbles, letters, a cursive word, loops, spirals and shapes).
- `scripts/dev/cleanenv.sh`: isolated data paths and no-focus mode for foreground checks.
- `scripts/check-editor-sweep.mjs`: the visual sweep and the overlap steps P3-8a to P3-8c of unit 4.2. It writes the screenshots to `check-logs/sweep/`.
- `scripts/check-editor-text.mjs`: the unit 3.1 highlight, text box, word selection, comment and recovery checks.
- `scripts/check-editor-picture.mjs`: picture input, decoded pixels, offline reload, lasso, crop, order, Export and Screenshot checks.
  - `check-sync-picture.mjs`: picture byte arrival, crop sync, offline insert and cleanup.
  - `check-desktop-picture.mjs`: the Mac file picker, Keep ink copies, Export and original fingerprint checks.
- `scripts/check-sync.mjs`: the browser check of sync between two devices.
  - `check-sync-items.mjs`: live text, offline merge, comments, word highlights and IME merging.
  - `check-sync-scribble.mjs`: the live zigzag on B, the deleted word after pen up and the Undo (unit 4.6).
- `packages/editor/src/folder/`: the PDF folder link (P17).
  - `folder-plan.ts`: compares the library, the manifest and the folder scan, and gives the changes. Pure code.
  - `folder-manifest.ts`, `folder-types.ts`: what the link last saw, and the types. Pure code.
  - `folder-link.ts`: runs the plan in rounds, changes the library, and asks the Mac app for the disk changes.
- `packages/editor/src/host/host-api.ts`: the narrow Mac API. `copyImage` copies Screenshot PNGs. `copyText` copies selected PDF words.
- `packages/editor/src/issues/`: the visual issue tool (unit 4.11).
  - `issue-model.ts`, `selection.ts`, `pen-sketch.ts`, `issue-queue.ts`: the sizes and words, the drag rules, the red pen strokes and the outbox rule. Pure code.
  - `issue-store.ts`: the IndexedDB outbox. `issue-api.ts`: the calls to the hub routes.
  - `capture-area.ts`: the picture with html-to-image, loaded at the first tap, and the `issue-capture` log line. `capture-settle.ts`: the draw that waits until the picture stops changing (pure). `capture-canvases.ts`: the count of the canvas copies, the paint of an empty copy from the live canvas, and `clipTo` (the count and `clipTo` are pure). `issue-editor.ts`: the editor dialog. `issue-toast.ts`: the toast.
  - `reporter.ts`: the round button, the dim layer and the flow. `issues-section.ts`: the panel and the Settings tab.
- `packages/editor/src/settings/`: the Settings window and its sections. `settings-filter.ts` is the search rule. Pure code. `toolbar-section.ts`: the section Toolbar.
  - `toolbar-drag.ts`: mouse and long-press touch moves within the Toolbar parts or between them.
- `packages/editor/src/list/ask-dialog.ts`: the name and yes dialogs of the page, and the dialog of a new notebook.
- `packages/hub/src/hub-server.ts`: starts the HTTPS and the plain HTTP server of the hub. `server.ts` and the Mac app use it.
- `packages/desktop/src/main/`: the main process of the Mac app.
  - `index.ts`: the start, the IPC, Show in Finder, the Trash and the copy of a Screenshot picture to the clipboard.
  - `folder-agent.ts`: scans the PDF folder (it skips files that end with ` (ink).pdf`), watches it, makes the disk changes and keeps the manifest. It also writes an ink copy through a temp file and a rename.
  - `figure-agent.ts`: the figure folder (unit 4.14). It scans and watches the folder, and it reads a PNG. The scan is read only and skips hidden files, links, other file types and ` (ink).png` files. It writes an `(ink).png` copy through a hidden temp file and one rename. It does nothing while the setting is empty.
  - `hub-controller.ts`, `hub-address.ts`: the hub inside the app, and the hub address of the page.
  - `desktop-settings.ts`: the settings file (the hub switch, the hub address, the folder path, the figure folder and Keep ink copies). The reader never throws.
  - `app-protocol.ts`, `create-window.ts`, `app-menu.ts`, `app-paths.ts`: the page address `x-pdf://app/`, the window, the menus and the folders.
  - `background-mode.ts`: the mode of the checks that never takes the focus (`X_PDF_BACKGROUND=1`).
  - `window-color.ts`: the area color of the theme in `window-color.json`. The next start uses it as the window background.
  - `markdown-import.ts`: the converter, its temp files and tool lookup. `markdown-options.ts`: pure arguments, picture rules (picture folders, the `<img>` tag, the number-only caption), the browser for Mermaid and error cuts.
  - `markdown-media.ts`: pandoc AST pictures and Mermaid blocks. `markdown-process.ts`: child processes and the whole-import time limit.
  - `markdown-style.ts`, `markdown-style.lua`: the owned weekly review header and general Markdown styles.
  - `diagrams/`: the diagram bridge (unit 4.8). It has no Electron code except the start in `index.ts`.
    - `scan.ts`: the roots, the projects and the workspaces with `ports.env`. `server-choice.ts`: which OpenChamber server serves a diagram. Pure code.
    - `openchamber.ts`: the HTTP client for the OpenChamber routes, with a timeout. `diagram-source.ts`: the list and the scenes from a server or from files, and the server that saves.
    - `save-request.ts`: one save request to an answer (saved, conflict, waiting, failed). `bridge.ts`: the loop, the room `diagrams` and the answers.
    - `bridge-cli.ts`: the bridge as a Node program for the browser check.
- `packages/desktop/src/preload/preload.ts`: the narrow API `window.xPdfHost`.
- `scripts/check-desktop.mjs`: the check of the Mac app.
- `scripts/check-desktop-markdown.mjs`: the real IPC import, PDF content, sync and screenshot checks.
- `scripts/check-desktop-diagrams.mjs`: the steps DG1 to DG7 of unit 4.8 with a fake OpenChamber server. `check-desktop.mjs` runs them.
- `scripts/check-desktop-visual-issues.mjs`: the steps D11-1 to D11-5 of unit 4.11 (the round button in the Mac app). `check-desktop.mjs` runs them.
- `scripts/check-desktop-figures.mjs`: the steps FIG D1 to FIG D17 of unit 4.14 on a temp copy of the figure folder. `check-desktop.mjs` runs them only with `X_PDF_CHECK_ONLY=figures`.
- `scripts/check-editor-figures.mjs`: the browser steps FIG1 to FIG13 of unit 4.14 with a fake Mac and a fake disk. `check-editor.mjs` calls it. `scripts/check-figures-pixels.mjs`: the PNG helpers of both figure checks.
- `scripts/install-macs.mjs`: builds and installs the Mac app on this Mac and the my-mini.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
