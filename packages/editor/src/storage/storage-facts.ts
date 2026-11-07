// The storage facts of Settings, Storage.
//
// WHY persist(): Safari can delete the data of a web site that the user has
// not opened for a while. A Home Screen web app with persisted storage keeps
// its PDFs and ink (Q-A 2.4).

export interface StorageFacts {
  kept: string
  used: string | null
  free: string | null
}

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

export async function storageFacts(): Promise<StorageFacts> {
  // WHY persisted() and not persist(): the Mac app does not ask, and a look
  // at Settings must not ask again.
  let state = persisted
  if (state === null) {
    try {
      state = navigator.storage?.persisted ? await navigator.storage.persisted() : null
    } catch {
      state = null
    }
  }
  const kept = state === null ? "Unknown" : state ? "Yes" : "No. The browser can remove the PDFs and the ink."
  try {
    const estimate = await navigator.storage?.estimate?.()
    if (!estimate || estimate.usage === undefined || estimate.quota === undefined) return { kept, used: null, free: null }
    return { kept, used: megabytes(estimate.usage), free: megabytes(Math.max(0, estimate.quota - estimate.usage)) }
  } catch {
    return { kept, used: null, free: null }
  }
}
