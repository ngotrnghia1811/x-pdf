import { loadTheme, saveTheme } from "./prefs"
import { THEMES, resolveTheme, themeVariables, type ThemeChoice, type ThemeName } from "./themes"

// Puts the theme on the root element: the CSS variables of the colors, the
// attribute data-theme and the color scheme of the form controls. The page
// styles read only the variables, so a theme adds no style rule and no work
// for a pointer move.
//
// WHY the system query here: System follows the light or dark mode of the
// device and changes at once when the device changes it.

const DARK_QUERY = "(prefers-color-scheme: dark)"

export class ThemeController {
  private choice: ThemeChoice
  private readonly dark = window.matchMedia(DARK_QUERY)
  private name: ThemeName = "light"

  // `applied` runs after each paint with the name of the theme in use.
  constructor(private readonly applied: (name: ThemeName) => void) {
    this.choice = loadTheme()
    this.dark.addEventListener("change", () => this.paint())
    this.paint()
  }

  get value(): ThemeChoice {
    return this.choice
  }

  get resolved(): ThemeName {
    return this.name
  }

  set(choice: ThemeChoice): void {
    this.choice = choice
    saveTheme(choice)
    this.paint()
  }

  private paint(): void {
    const name = resolveTheme(this.choice, this.dark.matches)
    const root = document.documentElement
    for (const [key, value] of themeVariables(name)) root.style.setProperty(key, value)
    root.dataset["theme"] = name
    root.style.colorScheme = THEMES[name].scheme
    this.name = name
    this.applied(name)
  }
}
