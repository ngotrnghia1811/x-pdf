// The storage state for the line at the bottom of the file list.
//
// WHY persist(): Safari can delete the data of a web site that the user has
// not opened for a while. A Home Screen web app with persisted storage keeps
// its PDFs and ink (Q-A 2.4).

let persisted: boolean | null = null

export async function askPersist(): Promise<void> {
  try {
    if (!navigator.storage?.persist) return
    persisted = (await navigator.storage.persisted()) || (await navigator.storage.persist())
  } catch {
    persisted = null
  }
}

function megabytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export async function storageLine(): Promise<string> {
  const kept = persisted === null ? "Storage kept: unknown." : persisted ? "Storage kept: yes." : "Storage kept: no (the browser can remove it)."
  try {
    const estimate = await navigator.storage?.estimate?.()
    if (!estimate || estimate.usage === undefined || estimate.quota === undefined) return kept
    return `${kept} Used ${megabytes(estimate.usage)}, free ${megabytes(Math.max(0, estimate.quota - estimate.usage))}.`
  } catch {
    return kept
  }
}
