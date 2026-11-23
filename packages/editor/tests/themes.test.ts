import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { CONTRAST_PAIRS, ICON_CONTRAST, ICON_OPACITY, THEMES, THEME_CHOICES, contrast, cssVariable, folderIconColor, mixColors, parseTheme, resolveTheme, themeVariables, tintGround, type ThemeName } from "../src/app/themes"
import { TAG_COLORS } from "../src/library/tags"

// Unit 1.6: the themes of the app frame.

const NAMES = Object.keys(THEMES) as ThemeName[]

describe("theme table", () => {
  it("has the seven themes and the choice System first", () => {
    expect(NAMES).toEqual(["light", "dark", "sepia", "solarized-light", "solarized-dark", "nord", "high-contrast"])
    expect(THEME_CHOICES.map((c) => c.label)).toEqual(["System", "Light", "Dark", "Sepia", "Solarized light", "Solarized dark", "Nord", "High contrast"])
    expect(THEME_CHOICES.map((c) => c.value)).toEqual(["system", ...NAMES])
  })

  it("gives every theme the same keys, all clean colors", () => {
    const keys = Object.keys(THEMES.light).sort()
    for (const name of NAMES) {
      expect(Object.keys(THEMES[name]).sort()).toEqual(keys)
      for (const [key, value] of Object.entries(THEMES[name])) {
        if (key === "scheme") expect(["light", "dark"]).toContain(value)
        else if (key === "tintMix") expect(value).toMatch(/^\d{1,2}%$/)
        else expect(value).toMatch(/^#[0-9a-f]{6}$/)
      }
    }
  })

  it("marks the dark themes", () => {
    expect(NAMES.filter((n) => THEMES[n].scheme === "dark")).toEqual(["dark", "solarized-dark", "nord", "high-contrast"])
  })

  it("names each CSS variable from its key", () => {
    expect(cssVariable("surface")).toBe("--surface")
    expect(cssVariable("pageBg")).toBe("--page-bg")
    expect(cssVariable("onAccent")).toBe("--on-accent")
    expect(cssVariable("warnLine")).toBe("--warn-line")
    const variables = themeVariables("nord")
    expect(variables.find(([name]) => name === "--surface")?.[1]).toBe(THEMES.nord.surface)
    expect(variables.some(([name]) => name === "--scheme")).toBe(false)
  })

  it("keeps the :root block of style.css equal to the Light theme", () => {
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8")
    const block = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? ""
    const root = new Map([...block.matchAll(/(--[a-z-]+):\s*(#[0-9a-fA-F]{6}|\d+%)\s*;/g)].map((m) => [m[1] as string, (m[2] as string).toLowerCase()]))
    for (const [name, value] of themeVariables("light")) expect(root.get(name), name).toBe(value)
  })
})

describe("theme choice", () => {
  it("falls back to System for an unknown saved value", () => {
    expect(parseTheme(undefined)).toBe("system")
    expect(parseTheme("neon")).toBe("system")
    expect(parseTheme(3)).toBe("system")
    expect(parseTheme("nord")).toBe("nord")
    expect(parseTheme("system")).toBe("system")
  })

  it("makes System follow the light or dark mode of the device", () => {
    expect(resolveTheme("system", false)).toBe("light")
    expect(resolveTheme("system", true)).toBe("dark")
    for (const name of NAMES) {
      expect(resolveTheme(name, true)).toBe(name)
      expect(resolveTheme(name, false)).toBe(name)
    }
  })
})

describe("contrast", () => {
  it("computes the WCAG ratio", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5)
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5)
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 1)
  })

  it("reads at 4.5 to 1 for every pair of every theme", () => {
    const lowest: string[] = []
    for (const name of NAMES) {
      let min = Infinity
      for (const [front, back] of CONTRAST_PAIRS) {
        const ratio = contrast(THEMES[name][front] as string, THEMES[name][back] as string)
        expect(ratio, `${name}: ${front} on ${back}`).toBeGreaterThanOrEqual(4.5)
        min = Math.min(min, ratio)
      }
      lowest.push(`${name} ${min.toFixed(2)}`)
    }
    // The report quotes these numbers.
    console.log(`lowest contrast per theme: ${lowest.join(", ")}`)
  })

  it("reads the text and the muted text at 4.5 to 1 on the tint of every tag color in every theme (Q-A 2:8.5)", () => {
    const lowest: string[] = []
    for (const name of NAMES) {
      let min = Infinity
      for (const tag of TAG_COLORS) {
        const ground = tintGround(tag.color, name)
        for (const front of ["text", "muted"] as const) {
          const ratio = contrast(THEMES[name][front], ground)
          expect(ratio, `${name}: ${front} on the ${tag.tag} tint ${ground}`).toBeGreaterThanOrEqual(4.5)
          min = Math.min(min, ratio)
        }
      }
      lowest.push(`${name} ${min.toFixed(2)}`)
    }
    console.log(`lowest contrast on a tint per theme: ${lowest.join(", ")}`)
  })

  it("makes a tint that shows: the tinted ground differs from the plain ground in every theme", () => {
    for (const name of NAMES) for (const tag of TAG_COLORS) expect(tintGround(tag.color, name), `${name} ${tag.tag}`).not.toBe(THEMES[name].surface)
  })
})

describe("the icon of a tagged folder (unit 4.11, Q-A 2:10.2 line 6)", () => {
  it("reads at 3 to 1 on the tint and on the selected ground, as drawn, in every theme and for every tag", () => {
    const lowest: string[] = []
    for (const name of NAMES) {
      let min = Infinity
      for (const tag of TAG_COLORS) {
        const color = folderIconColor(tag.color, name)
        for (const ground of [tintGround(tag.color, name), THEMES[name].selected]) {
          const ratio = contrast(mixColors(color, ground, ICON_OPACITY), ground)
          expect(ratio, `${name}: ${tag.tag} icon ${color} on ${ground}`).toBeGreaterThanOrEqual(ICON_CONTRAST)
          min = Math.min(min, ratio)
        }
      }
      lowest.push(`${name} ${min.toFixed(2)}`)
    }
    console.log(`lowest contrast of a folder icon per theme: ${lowest.join(", ")}`)
  })

  it("keeps the tag color when it reads well, and moves weak colors toward the text", () => {
    expect(folderIconColor("#ffcc00", "dark")).toBe("#ffcc00")
    expect(folderIconColor("#ffcc00", "light")).not.toBe("#ffcc00")
  })

  it("gives one variable for each tag, and the Light values are in the :root block of style.css", () => {
    expect(themeVariables("nord").filter(([name]) => name.startsWith("--tag-icon-")).map(([name]) => name)).toEqual(TAG_COLORS.map((item) => `--tag-icon-${item.tag}`))
  })
})

describe("mixColors", () => {
  it("mixes per channel, like color-mix in sRGB", () => {
    expect(mixColors("#ff0000", "#000000", 0.5)).toBe("#800000")
    expect(mixColors("#ff3b30", "#ffffff", 0)).toBe("#ffffff")
    expect(mixColors("#ff3b30", "#ffffff", 1)).toBe("#ff3b30")
    expect(mixColors("#000000", "#ffffff", 0.15)).toBe("#d9d9d9")
  })
})

describe("folder line", () => {
  it("is darker than the row line and calmer than the panel line in every theme (Q-A 2:8.7 line 2)", () => {
    for (const name of NAMES) {
      const colors = THEMES[name]
      const row = contrast(colors.rowLine, colors.surface)
      const folder = contrast(colors.folderLine, colors.surface)
      const panel = contrast(colors.line, colors.surface)
      expect(folder, `${name}: folder line against row line`).toBeGreaterThanOrEqual(row)
      expect(folder, `${name}: folder line against panel line`).toBeLessThanOrEqual(panel)
      // Only High contrast has one white line for all of them.
      if (name !== "high-contrast") expect(folder, `${name}: folder line is more than the row line`).toBeGreaterThan(row)
    }
  })

  it("keeps the area around the pages apart from the page paper", () => {
    for (const name of NAMES) expect(THEMES[name].pageBg).not.toBe("#ffffff")
  })
  it("reads High contrast text and icons at 7 to 1 or more (Q-A 25.6)", () => {
    const colors = THEMES["high-contrast"]
    const foregrounds = ["text", "muted", "accent", "danger", "success", "warning", "warnText", "icon"] as const
    const grounds = ["surface", "bar", "pageBg", "hover", "selected", "drop", "warnBg"] as const
    for (const front of foregrounds) for (const back of grounds) expect(contrast(colors[front], colors[back]), `${front} on ${back}`).toBeGreaterThanOrEqual(7)
    expect(contrast(colors.onAccent, colors.accent)).toBeGreaterThanOrEqual(7)
  })
})
