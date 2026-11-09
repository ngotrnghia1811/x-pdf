import { Menu, type MenuItemConstructorOptions } from "electron"
import type { HostCommand } from "../../../editor/src/host/host-api"

// The Mac menus. WHY Undo and Redo do not take the keys (registerAccelerator
// false): the page handles Cmd+Z and Cmd+Shift+Z itself (unit 1.1). The menu
// items show the keys and send the same command on a click.

export interface MenuActions {
  openFiles(): void
  command(command: HostCommand): void
}

export function setAppMenu(actions: MenuActions): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: "x-pdf",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings...", accelerator: "CmdOrCtrl+,", click: () => actions.command({ kind: "settings" }) },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { label: "Open...", accelerator: "CmdOrCtrl+O", click: () => actions.openFiles() },
        { label: "Import Markdown…", accelerator: "Shift+CmdOrCtrl+O", click: () => actions.command({ kind: "import-markdown" }) },
        { type: "separator" }, { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { label: "Undo", accelerator: "CmdOrCtrl+Z", registerAccelerator: false, click: () => actions.command({ kind: "undo" }) },
        { label: "Redo", accelerator: "Shift+CmdOrCtrl+Z", registerAccelerator: false, click: () => actions.command({ kind: "redo" }) },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    { label: "View", submenu: [{ role: "togglefullscreen" }] },
    { role: "windowMenu" },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
