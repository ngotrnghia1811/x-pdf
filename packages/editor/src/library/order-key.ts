// Order keys for the manual order of the file list (unit 4.13, Q-A 2:16.5). Pure code.
//
// A key is a short string of base-62 digits. It stands for a fraction between 0 and 1.
// Plain string order is the key order, so the sort needs no parsing.
//
// WHY a key between two neighbors and not an index: two devices that move at the same time
// write one plain value each. A move writes one key, so no item is lost or made twice, and
// no other item changes. A list of ids in one Y.Array would lose items on a merge.
// WHY strings and not numbers: a number runs out of room after about 50 inserts at one
// place. A string gets one digit longer and never runs out.
//
// The code follows the idea of the "fractional indexing" of Rocicorp (public domain). It is
// copied and cut down to the fractions. A key never ends in "0", so there is always room
// before it.

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const ZERO = "0"
// WHY a limit: a key from another device or an old build can hold anything.
const MAX_KEY_LENGTH = 64

export function isOrderKey(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || value.length > MAX_KEY_LENGTH || value.endsWith(ZERO)) return false
  for (const char of value) if (!DIGITS.includes(char)) return false
  return true
}

// A key that sorts after `a` and before `b`. `a` is null for "at the start", `b` is null for
// "at the end". `a` must sort before `b`.
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Skip the digits that both keys share. A missing digit of `a` counts as zero.
    let shared = 0
    while ((a[shared] ?? ZERO) === b[shared]) shared++
    if (shared > 0) return b.slice(0, shared) + midpoint(a.slice(shared), b.slice(shared))
  }
  const low = a === "" ? 0 : DIGITS.indexOf(a[0] as string)
  const high = b === null ? DIGITS.length : DIGITS.indexOf(b[0] as string)
  if (high - low > 1) return DIGITS[Math.round((low + high) / 2)] as string
  // The first digits are next to each other.
  if (b !== null && b.length > 1) return b.slice(0, 1)
  // `b` is null or one digit. Keep the low digit and look for room after the rest of `a`.
  return (DIGITS[low] as string) + midpoint(a.slice(1), null)
}

export function orderBetween(before: string | null, after: string | null): string {
  if (before !== null && after !== null && before >= after) throw new Error(`The key "${before}" does not sort before "${after}".`)
  return midpoint(before ?? "", after)
}

// `count` keys in rising order between `before` and `after`, spread evenly.
// WHY split in the middle: the keys stay short, about log2(count) digits at most.
export function orderSeries(count: number, before: string | null = null, after: string | null = null): string[] {
  if (count <= 0) return []
  const middle = orderBetween(before, after)
  const left = Math.floor((count - 1) / 2)
  return [...orderSeries(left, before, middle), middle, ...orderSeries(count - 1 - left, middle, after)]
}
