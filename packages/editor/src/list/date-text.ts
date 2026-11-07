// The date of the last change in a row of the file list (Q-A 7.5). Pure
// code. Local time of the device.
//
// - The same day: "Today 14:02".
// - The day before: "Yesterday 09:15".
// - Else a short date: "3 Nov 2026".

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function dayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

export function changeText(time: number, now: number): string {
  const date = new Date(time)
  const current = new Date(now)
  const day = dayStart(date)
  if (day === dayStart(current)) return `Today ${clock(date)}`
  // WHY the calendar day and not 24 h: a change late on the day before is
  // "Yesterday" also the next morning, and a day with a DST change counts too.
  const yesterday = new Date(current.getFullYear(), current.getMonth(), current.getDate() - 1).getTime()
  if (day === yesterday) return `Yesterday ${clock(date)}`
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`
}

// The time that the row shows: the last ink change, else the time of the add.
export function rowTime(file: { changedAt: number | null; addedAt: number }): number {
  return file.changedAt ?? file.addedAt
}
