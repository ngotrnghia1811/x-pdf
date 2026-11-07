// Order keys for the page list. Pure code.
//
// An order key is a string. Pages sort by their key, then by their id. A key
// between two keys always exists, also before the first key and after the
// last key. WHY strings and not numbers: two devices can insert at the same
// place while offline, and a number between two numbers runs out after
// about 50 inserts at one place.
//
// The scheme is the one of "Implementing Fractional Indexing" (David
// Greenspan, public domain): a key is an integer part, whose first letter
// tells its length, and a fractional part. Digits are 0-9, A-Z, a-z, which is
// the order of their character codes.

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const BASE = DIGITS.length
const SMALLEST_INTEGER = `A${"0".repeat(26)}`

function integerLength(head: string): number {
  if (head >= "a" && head <= "z") return head.charCodeAt(0) - 97 + 2
  if (head >= "A" && head <= "Z") return 90 - head.charCodeAt(0) + 2
  return 0
}

function integerPart(key: string): string | null {
  const length = integerLength(key[0] ?? "")
  return length === 0 || length > key.length ? null : key.slice(0, length)
}

// True for a key that this code made. A malformed key from another device
// counts as no key.
export function isOrderKey(key: unknown): key is string {
  if (typeof key !== "string" || key === "" || key === SMALLEST_INTEGER) return false
  const integer = integerPart(key)
  if (integer === null) return false
  for (const char of key) if (!DIGITS.includes(char)) return false
  return key.length === integer.length || !key.endsWith("0")
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0
    while ((a[n] ?? "0") === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const digitA = a === "" ? 0 : DIGITS.indexOf(a[0] as string)
  const digitB = b !== null ? DIGITS.indexOf(b[0] as string) : BASE
  if (digitB - digitA > 1) return DIGITS[Math.round(0.5 * (digitA + digitB))] as string
  if (b !== null && b.length > 1) return b.slice(0, 1)
  return (DIGITS[digitA] as string) + midpoint(a.slice(1), null)
}

function increment(integer: string): string | null {
  const head = integer[0] as string
  const digits = [...integer.slice(1)]
  let carry = true
  for (let i = digits.length - 1; carry && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i] as string) + 1
    if (d === BASE) digits[i] = DIGITS[0] as string
    else {
      digits[i] = DIGITS[d] as string
      carry = false
    }
  }
  if (!carry) return head + digits.join("")
  if (head === "Z") return `a${DIGITS[0]}`
  if (head === "z") return null
  const next = String.fromCharCode(head.charCodeAt(0) + 1)
  if (next > "a") digits.push(DIGITS[0] as string)
  else digits.pop()
  return next + digits.join("")
}

function decrement(integer: string): string | null {
  const head = integer[0] as string
  const digits = [...integer.slice(1)]
  let borrow = true
  for (let i = digits.length - 1; borrow && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i] as string) - 1
    if (d === -1) digits[i] = DIGITS[BASE - 1] as string
    else {
      digits[i] = DIGITS[d] as string
      borrow = false
    }
  }
  if (!borrow) return head + digits.join("")
  if (head === "a") return `Z${DIGITS[BASE - 1]}`
  if (head === "A") return null
  const next = String.fromCharCode(head.charCodeAt(0) - 1)
  if (next < "Z") digits.push(DIGITS[BASE - 1] as string)
  else digits.pop()
  return next + digits.join("")
}

// A key that sorts after `a` and before `b`. Use null for "no limit". The
// keys must be valid, and `a` must sort before `b`.
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null && b !== null && a >= b) throw new Error(`order keys out of order: ${a} >= ${b}`)
  if (a === null && b === null) return `a${DIGITS[0]}`
  if (a === null) {
    const ib = integerPart(b as string) as string
    const fb = (b as string).slice(ib.length)
    if (ib === SMALLEST_INTEGER) return ib + midpoint("", fb)
    if (ib < (b as string)) return ib
    const lower = decrement(ib)
    if (lower === null) throw new Error("order keys: nothing before the first key")
    return lower
  }
  const ia = integerPart(a) as string
  const fa = a.slice(ia.length)
  if (b === null) {
    const higher = increment(ia)
    return higher === null ? ia + midpoint(fa, null) : higher
  }
  const ib = integerPart(b) as string
  const fb = b.slice(ib.length)
  if (ia === ib) return ia + midpoint(fa, fb)
  const higher = increment(ia)
  if (higher === null) throw new Error("order keys: nothing after the last key")
  return higher < b ? higher : ia + midpoint(fa, null)
}

// The key of page `pageNumber` (from 1) of the own PDF, when nobody moved it.
// WHY computed and not stored: a PDF that nobody changed needs no writes,
// and two devices that touch the page list first write the same values.
export function defaultOrderKey(pageNumber: number): string {
  let rest = pageNumber - 1
  let group = 0
  let size = BASE
  while (rest >= size) {
    rest -= size
    group += 1
    size *= BASE
  }
  let digits = ""
  for (let i = 0; i <= group; i++) {
    digits = (DIGITS[rest % BASE] as string) + digits
    rest = Math.floor(rest / BASE)
  }
  return String.fromCharCode(97 + group) + digits
}

// A key for a page that goes to the place `slot` of a list. `keys` holds the
// keys of the other pages in list order, and `slot` is the index at which
// the page goes (0 to keys.length).
//
// WHY the search for a larger next key: two pages can have the same key
// after a merge of two devices. No key fits between them. The page then goes
// after the pages that share the key of its left neighbor.
export function keyForSlot(keys: readonly string[], slot: number): string {
  const before = slot > 0 ? (keys[slot - 1] as string) : null
  const after = keys.slice(slot).find((key) => before === null || key > before) ?? null
  return keyBetween(before, after)
}
