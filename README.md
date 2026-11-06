# x-pdf

x-pdf will be a PDF ink editor for the Macs and iPads of one user. This repository now holds step 0: the pen test.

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

- The pen test page: `https://my-mac.local:17028/` and the same page by IP address.
- The setup page: `http://my-mac.local:17027/` and the same page by IP address.

Press Ctrl+C to stop the server.

## The certificate

`pnpm cert` makes the certificate with mkcert. `pnpm pen-test` runs it only when the files are missing or do not fit.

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

- `pnpm typecheck` checks the types.
- `pnpm test` runs the unit tests of the analysis.
- `pnpm check:pen-test` builds the page, starts the real server, and tests the page in WebKit and Chromium with synthetic pen and touch events. It prints `PASS` at the end when every step passed.

Desktop WebKit cannot make synthetic Touch Events. The check prints SKIP for that step. Chromium runs it.

## Files

- `packages/pen-test/src/analysis.ts`: the rules and the totals. Pure code.
- `packages/pen-test/src/report-text.ts`: the text of the report.
- `packages/pen-test/src/main.ts`: the page.
- `packages/pen-test/server/server.ts`: the HTTPS server and the HTTP setup server.
- `packages/pen-test/public/sample.pdf`: the sample page. `pnpm make-sample-pdf` in `packages/pen-test` makes it again.
- `scripts/check-pen-test.mjs`: the browser check.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
