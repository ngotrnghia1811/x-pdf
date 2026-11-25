import { planFits, planShas, type FilePlan, type PlanFile } from "./page-plan"

// The work list of the text reader (unit 4.13, Q-A 2:18.3 line 3). Pure code.
//
// - One job reads one thing: the page plan of a file, or the text of one PDF.
// - The reader runs one job at a time. It asks `nextJob` after each job, so a change of the
//   library or a new PDF on this device shows in the next job.
// - Order for each file: its plan, the text of its own PDF, then the text of the PDFs that
//   its joined pages use. WHY the plan first: it names the PDFs to read.

export type Job = { kind: "plan"; file: PlanFile } | { kind: "text"; sha: string }

export interface JobState {
  // The stored plan of each file, by file id.
  plans: ReadonlyMap<string, FilePlan>
  // Files with a plan that changed after it was read.
  stale: ReadonlySet<string>
  // The SHA-256 of every PDF with a stored text.
  texts: ReadonlySet<string>
  // True when the bytes of the PDF are on this device.
  bytes: (sha: string) => boolean
  // Jobs that failed in this session. WHY: x-pdf must not try a broken PDF in a loop.
  failed: ReadonlySet<string>
}

export function failKey(job: Job): string {
  return job.kind === "plan" ? `plan:${job.file.id}` : `text:${job.sha}`
}

function planJob(file: PlanFile, state: JobState): Job | null {
  const plan = state.plans.get(file.id)
  if (planFits(plan, file) && !state.stale.has(file.id)) return null
  const job: Job = { kind: "plan", file }
  return state.failed.has(failKey(job)) ? null : job
}

function textJob(sha: string, state: JobState): Job | null {
  if (state.texts.has(sha) || !state.bytes(sha)) return null
  const job: Job = { kind: "text", sha }
  return state.failed.has(failKey(job)) ? null : job
}

// The next job, or null when there is nothing to read. `files` are the files of the list,
// not the files in the Trash.
export function nextJob(files: readonly PlanFile[], state: JobState): Job | null {
  for (const file of files) {
    if (!state.bytes(file.sha256)) continue
    const plan = planJob(file, state)
    if (plan) return plan
    const stored = state.plans.get(file.id)
    // A plan that failed gives no names, so the file has only its own PDF.
    const shas = stored && planFits(stored, file) ? planShas(stored) : [file.sha256]
    for (const sha of shas) {
      const text = textJob(sha, state)
      if (text) return text
    }
  }
  return null
}

export interface Progress {
  // The files that this device can read: their PDF is here.
  total: number
  // Of these, the files that the reader finished (or could not read).
  done: number
  // The files that wait for their PDF to arrive.
  missing: number
}

export function progress(files: readonly PlanFile[], state: JobState): Progress {
  let total = 0
  let done = 0
  let missing = 0
  for (const file of files) {
    if (!state.bytes(file.sha256)) {
      missing += 1
      continue
    }
    total += 1
    const own = nextJob([file], state)
    if (own === null) done += 1
  }
  return { total, done, missing }
}
