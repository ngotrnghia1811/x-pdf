// The text of the service worker. Adapted from x-editor
// (packages/hub/src/web-app/service-worker.ts, read only reference).
//
// - One cache for the app shell of one build. The build id is in the cache
//   name, so a new build gets a new cache.
// - Cache first: the iPad starts the app with no server (Q-A 5.3 note).
// - A page load of "/" or "/index.html" gets the cached index.html.
// - No skipWaiting: an open page keeps the files of its own build. The new
//   build takes over when every page of the old one is closed.
// - activate removes the caches of older builds.
//
// The PDFs and the ink are not in this cache. They are in IndexedDB.
//
// The Excalidraw font Xiaolai (Chinese handwriting, 12 MB, 209 files) stays
// out of the app shell. WHY: each new build would load 12 MB again. The page
// loads one of its files only when a diagram has such text. The worker keeps
// that file in the cache "x-pdf-fonts", which no build deletes (unit 4.8).

export const RUNTIME_FONTS = "/excalidraw-assets/fonts/Xiaolai/"

export function serviceWorkerSource(buildId: string, files: string[]): string {
  return `// x-pdf service worker. Build ${buildId}.
const PREFIX = "x-pdf-shell-"
const CACHE = PREFIX + ${JSON.stringify(buildId)}
const FONT_CACHE = "x-pdf-fonts"
const RUNTIME_FONTS = ${JSON.stringify(RUNTIME_FONTS)}
const FILES = ${JSON.stringify(files)}
const FILE_SET = new Set(FILES)

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  const path = url.pathname
  if (request.mode === "navigate" && (path === "/" || path === "/index.html")) {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match("/index.html")).then((hit) => hit || fetch(request)))
    return
  }
  if (path.startsWith(RUNTIME_FONTS)) {
    event.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(path).then((hit) => hit || fetch(request).then((response) => {
          if (response.ok) cache.put(path, response.clone())
          return response
        })),
      ),
    )
    return
  }
  if (FILE_SET.has(path)) {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(path)).then((hit) => hit || fetch(request)))
  }
})
`
}
