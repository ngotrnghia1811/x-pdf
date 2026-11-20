// The Mac app steps for the diagrams of unit 4.8 (DG1 to DG6).
// `X_PDF_BACKGROUND=1 X_PDF_CHECK_ONLY=diagrams pnpm check:desktop` runs them alone.
//
// What runs here, all on throwaway folders:
// - app A (the hub and the diagram bridge run in its main process) and app B (a
//   second Mac, a client of the hub) from check-desktop.mjs,
// - one FAKE OpenChamber server with the route rules of diagrams.js of the oc2 repo,
// - a throwaway project root. The env X_PDF_DIAGRAM_ROOTS sends the bridge of A there.
// A real OpenChamber server (ports 4700 to 4799) and a real .opencode-v2 folder are never touched.
//
// WHY this check: the browser check runs the bridge in a Node child process. This check
// proves that the bridge runs inside the Electron main process, and that Excalidraw works
// under the content security policy of the Mac app (x-pdf://app).

import { execFileSync } from "node:child_process"
import { mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { architectureScene, canvasBox, fakeOpenChamber, makeMac as makeProjects, openDiagram, openFolders, sceneIn, sceneOf, selectFreedraw, stroke, waitStage, writePorts } from "./check-editor-diagrams.mjs"

// The name that the bridge of the app gives to this Mac (app-paths.ts localHostName).
function thisMacName() {
  try {
    const name = execFileSync("scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim()
    if (name) return name
  } catch {
    // WHY: the app falls back to the host name too.
  }
  return os.hostname()
}

// Builds the throwaway projects and starts the fake server. Call it BEFORE app A
// starts, because the roots go into the environment of the app.
export async function prepareDesktopDiagrams(base) {
  const home = mkdtempSync(path.join(base, "diagrams-"))
  const projects = makeProjects("ThisMac", home, {
    alpha: {
      arch: { title: "Architecture", version: 10, scene: architectureScene(), ageMs: 7_200_000 },
      draft: { title: "Draft diagram", version: 1, drawn: false, ageMs: 86_400_000 * 3 },
    },
    beta: { blank: { title: "Blank board", version: 2, scene: sceneOf([]), ageMs: 60_000 } },
  })
  const fake = fakeOpenChamber("this Mac", [projects.folders.alpha, projects.folders.beta])
  await fake.start()
  writePorts(projects.folders.alpha, fake.port)
  return { root: projects.root, folders: projects.folders, fake, stop: () => fake.stop() }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The same two page changes as the browser check: the probe and the pointer capture guard.
async function prepare(page) {
  await page.evaluate(() => {
    window.__xPdfTest = { ...(window.__xPdfTest ?? {}), diagramProbe: true }
    // WHY: a synthetic pointer has no real pointer behind its id. A real stylus never meets this.
    for (const method of ["setPointerCapture", "releasePointerCapture"]) {
      const original = Element.prototype[method]
      Element.prototype[method] = function (id) {
        try {
          return original.call(this, id)
        } catch {
          return undefined
        }
      }
    }
  })
}

export async function checkDesktopDiagrams(A, B, kit, setup) {
  const { expect, until, shot } = kit
  const { fake, folders } = setup
  const a = A.page
  const b = B.page
  const mac = thisMacName()
  const foreign = []
  b.on("request", (request) => {
    const url = new URL(request.url())
    // WHY only http and https: the app files come from x-pdf://app, and blob: and data: are local.
    if ((url.protocol === "http:" || url.protocol === "https:") && url.host !== kit.hub) foreign.push(request.url())
  })
  await prepare(a)
  await prepare(b)

  // DG1. The bridge in the main process of A fills the list. A and B show the same Mac folder.
  const folderSelector = `.row.diagram-folder.diagram-mac[data-name="${mac}"]`
  await a.waitForSelector(folderSelector, { timeout: 40_000 })
  await b.waitForSelector(folderSelector, { timeout: 40_000 })
  for (const page of [a, b]) {
    await openFolders(page, mac, "alpha")
    await openFolders(page, mac, "beta")
  }
  const titlesOf = (page) => page.$$eval(".row.diagram", (rows) => rows.map((row) => row.dataset.name).sort().join("|"))
  const wanted = "Architecture|Blank board|Draft diagram"
  const [titlesA, titlesB] = [await titlesOf(a), await titlesOf(b)]
  expect(titlesA === wanted && titlesB === wanted, "DG1 the bridge in the Mac app links the projects of this Mac, and A and B show the same Mac folder and rows", `${mac}: A ${titlesA}, B ${titlesB}`)
  const shape = await b.$$eval(".row.diagram-folder.diagram-project", (rows) => rows.map((row) => row.dataset.name).sort().join(","))
  expect(shape === "alpha,beta", "DG1 each project has its own folder", shape)
  await shot(b, "B-diagrams-list")

  // DG2. B opens a diagram. Excalidraw runs under the content security policy of the app.
  await openDiagram(b, mac, "alpha", "Architecture")
  const arch = await sceneIn(b)
  expect(arch.elements.length === 90, "DG2 B opens the diagram with 90 elements under the policy of the Mac app", `${arch.elements.length} elements`)
  await sleep(1200)
  await shot(b, "B-diagrams-diagram")
  await b.click('[data-action="diagram-back"]')
  await b.waitForSelector(".file-list:not([hidden])", { timeout: 20_000 })

  // DG3. B draws a pen stroke and presses Save. The fake server of this Mac gets one save.
  await openDiagram(b, mac, "beta", "Blank board")
  await selectFreedraw(b)
  const box = await canvasBox(b)
  const before = fake.version(folders.beta, "blank")
  const puts = fake.log.puts.length
  const pictures = fake.log.pictures.length
  await stroke(b, [[120, 200], [160, 220], [200, 240], [250, 225], [300, 210], [340, 235], [380, 260], [430, 250]].map(([x, y]) => [box.x + x, box.y + y]), { pointerType: "pen" })
  await waitStage(b, "editing")
  const pressures = ((await sceneIn(b)).elements.find((e) => e.type === "freedraw") ?? {}).pressures ?? []
  expect(pressures.length > 3 && pressures.every((p) => p === pressures[0]), "DG3 the pen line of B has an even width (one pressure value)", `${pressures.length} points, first ${pressures[0]}`)
  await b.click('[data-action="diagram-save"]')
  await until(() => fake.log.puts.length === puts + 1 && fake.log.pictures.length === pictures + 1, 30_000)
  const put = fake.log.puts.at(-1)
  const picture = fake.log.pictures.at(-1)
  expect(
    fake.log.puts.length === puts + 1 && put?.author === "you" && put.expected === before && put.sessionId === undefined && /^Saved in x-pdf on /.test(put.reason) && put.elements.length === 1,
    "DG3 Save in B reaches the fake OpenChamber through the hub and the bridge in A: one PUT with author you and the right expected version",
    `expected ${put?.expected} (was ${before}), reason "${put?.reason}", elements ${put?.elements.length}`,
  )
  expect(picture?.version === before + 1 && picture.png === true && picture.bytes > 500, "DG3 the PNG picture goes to the new version", `version ${picture?.version}, ${picture?.bytes} bytes`)
  await waitStage(b, "none", 20_000)

  // DG4. A shows the new version of the diagram with no reload.
  const rowText = () => a.textContent('.row.diagram[data-name="Blank board"]')
  const shown = await until(async () => /Version 3/.test((await rowText()) ?? ""), 20_000)
  expect(Boolean(shown), "DG4 the list of A shows version 3 of the diagram within seconds", (await rowText()) ?? "")
  await openDiagram(a, mac, "beta", "Blank board")
  const inA = await until(async () => (await sceneIn(a)).elements.length === 1, 20_000)
  expect(Boolean(inA), "DG4 A opens the saved stroke", `${(await sceneIn(a)).elements.length} element`)
  await sleep(800)
  await shot(a, "A-diagrams-diagram")
  await a.click('[data-action="diagram-back"]')
  await a.waitForSelector(".file-list:not([hidden])", { timeout: 20_000 })

  // DG5. A change that does not come from x-pdf (a Save in the tab or an agent write) reaches B.
  // WHY the Back button first: the list of B shows the new version only while the list is on screen.
  await b.click('[data-action="diagram-back"]')
  await b.waitForSelector(".file-list:not([hidden])", { timeout: 20_000 })
  const next = fake.external(folders.beta, "blank", sceneOf([...fake.scene(folders.beta, "blank").elements, ...architectureScene().elements.slice(0, 2)]), "OpenChamber")
  const sawNext = await until(async () => new RegExp(`Version ${next}(?!\\d)`).test((await b.textContent('.row.diagram[data-name="Blank board"]')) ?? ""), 20_000)
  expect(Boolean(sawNext), "DG5 a write of the agent shows in B within seconds", `version ${next}, row "${(await b.textContent('.row.diagram[data-name="Blank board"]')) ?? ""}"`)

  // DG6. The page asked for nothing outside the app and the hub.
  expect(foreign.length === 0, "DG6 B made no request to a host other than the hub", foreign.slice(0, 3).join(" | "))
}
