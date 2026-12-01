# x-pdf

x-pdf is a PDF ink editor for one person with a Mac and an iPad.

It replaces GoodNotes for reading PDFs and writing on them with a stylus. It keeps the GoodNotes tools that one person uses and leaves the rest out. Every device keeps its own copy of the PDFs and the ink, so you can draw with no network. A small hub on your Mac syncs the changes, with no cloud service. The Mac app is an Electron app. On the iPad, x-pdf is a web app that you add to the Home Screen.

Your PDF files never change. x-pdf keeps the ink apart from the PDF, and Export writes a new PDF with the ink drawn in.

## What it does

- GoodNotes
  - Nested groups for your PDFs, and a Trash
  - New notebooks with lined, grid or blank pages
  - Pen, highlighter, and an eraser for whole strokes or parts of strokes
  - Hold the pen still at the end of a stroke to make a clean line, box, circle or oval
  - Scribble over ink to erase it
  - Lasso to move, resize, recolor, duplicate or delete, or to take a screenshot
  - Text boxes
  - Pictures that you can move, resize and crop
  - Add, copy, move, rotate and delete pages
  - Pages from another PDF, added into the PDF that you have open
  - Bookmarks, and the table of contents of the PDF
  - Search in the text of the PDF and in your typed notes
  - Search for a phrase in the printed text of all your PDFs
  - A lock that stops all drawing
  - Export to a new PDF with the ink drawn in
- Additional Features
  - Live strokes: your other open screens show a stroke while you draw
  - A full offline copy on every device, synced through a hub on your Mac
  - A PDF folder on each Mac that follows your changes in Finder
  - Ink copies on the Mac: Export writes `<name> (ink).pdf` next to the PDF. The setting Keep ink copies, off by default, also rewrites it after each change
  - Color tags in 7 colors like Finder, for PDFs and groups
  - A Recent list of the last 8 PDFs that you opened
  - Sort by name, date changed, date added or type, or drag rows into your own order
  - Select the words of the PDF to highlight them or copy them
  - Comments that export as real PDF comments
  - A highlighter that grows wider when you hold it still
  - Up to 12 pinned colors for the pen and for the highlighter
  - A toolbar that you can arrange, and a floating toolbar
  - 8 themes and a UI scale from 80 to 150 percent
  - Ink on PNG figures, saved as a copy next to each picture
  - Markdown files imported as PDFs on the Mac
  - Diagrams of your OpenChamber projects, viewed and edited in Excalidraw
  - Undo with a two-finger double tap, redo with a three-finger double tap
  - A button that reports a screen problem with a picture and a red pen

Search reads only the printed text of a PDF and your typed notes. x-pdf has no OCR, so it does not read handwriting or scanned pages.

Two devices that draw on the same page while offline keep the strokes of both. An erase on one device never removes a new stroke of the other device.

The PDF folder, the ink copies, the figures, the diagrams and the Markdown import need the Mac app. The Markdown import also needs pandoc and MacTeX on that Mac. The repository also holds a pen test, a page that records what Safari reports for your stylus.

## Try it

You need a Mac with Node.js 20.19 or newer, pnpm and mkcert. Run `mkcert -install` once. It makes the local CA in the default folder, `~/Library/Application Support/mkcert`. The Mac and the iPad must be on the same Wi-Fi network.

To start the editor and the hub, clone this repository and run these commands in its folder:

```sh
pnpm install
pnpm editor
```

The command makes a certificate if it is missing, builds the page and starts the server. It prints the addresses of the editor on port 17028 (HTTPS) and of a setup page on port 17027 (HTTP). Press Ctrl+C to stop the server.

Each list holds a `.local` host name and an IP address. On the iPad, use the IP address of your Mac, because the certificate covers that address. The certificate covers the IP address of the `en0` network interface.

1. Open the setup page in Safari, at `http://<mac-ip>:17027/`.
2. If the iPad does not trust your mkcert CA yet, follow the steps on that page.
3. Open the editor at `https://<mac-ip>:17028/`.
4. Tap Share, then tap Add to Home Screen. Turn on Open as Web App, then tap Add.
5. Open x-pdf from the Home Screen. Tap Add PDF and pick a PDF in the Files app.

To install the Mac app, run this command:

```sh
pnpm install-macs --host this
```

It builds `/Applications/x-pdf.app` on this Mac. The build is for Apple silicon (arm64) only. The build uses the current commit, not your uncommitted changes. The app is not signed, so the first start can need a right-click on the app and Open.

The Mac app works with no hub. To sync it with the iPad, keep `pnpm editor` running. Then open Settings, Sync in the app. In the line "Hub on another Mac", type `localhost` and tap Save.

## Learn more

- [docs/manual.md](docs/manual.md): the full manual, with every feature, the sync rules and the pen test.
- [CHANGES.md](CHANGES.md): the list of changes.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
