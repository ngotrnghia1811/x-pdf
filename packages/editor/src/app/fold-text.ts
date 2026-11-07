// Text for a search: lower case with no accents, so "Résumé" and "resume"
// are the same. Pure code. The file list and Settings use it.

export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

// The words of a search query.
export function queryWords(query: string): string[] {
  return foldText(query).split(/\s+/).filter((word) => word !== "")
}

// True when each word is in the text, in any order.
export function hasWords(text: string, words: readonly string[]): boolean {
  const folded = foldText(text)
  return words.every((word) => folded.includes(word))
}
