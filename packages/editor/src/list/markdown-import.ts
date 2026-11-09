import type { XPdfHost } from "../host/host-api"

export function isMarkdown(file: string): boolean { return /\.(md|markdown)$/i.test(file) }

interface ImportActions {
  host: XPdfHost
  busy(text: string): void
  message(text: string): void
  add(name: string, bytes: Uint8Array, groupId: string | null): Promise<void>
}

export class MarkdownImport {
  private readonly pending = new Set<string>()
  constructor(private readonly actions: ImportActions) {}

  async choose(groupId: string | null): Promise<void> {
    try {
      const path = await this.actions.host.chooseMarkdown?.()
      if (path) await this.run(path, groupId)
    } catch (error) { this.failed(error) }
  }

  async drop(file: File, groupId: string | null): Promise<void> {
    try {
      const path = this.actions.host.pathForFile?.(file)
      if (!path) throw new Error("The Markdown file has no disk path. Choose it with Import Markdown.")
      await this.run(path, groupId)
    } catch (error) { this.failed(error) }
  }

  private failed(error: unknown): void {
    this.actions.message(`Markdown import failed\n${error instanceof Error ? error.message : String(error)}`)
  }

  async run(path: string, groupId: string | null): Promise<void> {
    if (this.pending.has(path) || !this.actions.host.importMarkdown) return
    this.pending.add(path)
    this.showBusy()
    try {
      const result = await this.actions.host.importMarkdown(path)
      if (!result.ok) { this.actions.message(result.error); return }
      await this.actions.add(result.name, result.bytes, groupId)
      this.actions.message(`Imported ${result.name}.${result.note ? ` ${result.note}` : ""}`)
    } catch (error) { this.failed(error) }
    finally { this.pending.delete(path); this.showBusy() }
  }

  private showBusy(): void {
    this.actions.busy([...this.pending].map((path) => `Importing ${path.split("/").at(-1) ?? path}…`).join("\n"))
  }
}
