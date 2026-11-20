#!/usr/bin/env node
// `pnpm install-macs`: one command on this Mac builds the x-pdf Mac app from
// the current commit on each Mac and installs it there. Adapted from
// x-editor scripts/install-fleet.mjs, for two Macs: this Mac and my-mini.
//
//   pnpm install-macs                      build and install on both Macs
//   pnpm install-macs --host this          only this Mac (also: --host my-mini)
//   pnpm install-macs --dest <folder>      install into <folder>, not /Applications
//   pnpm install-macs --restart            quit the running app first, start it after
//
// Phases per Mac, each with one PASS, FAIL or SKIP line:
// 1. Preflight: node, pnpm, macOS, and a new temp folder.
// 2. Sync: a git bundle of HEAD goes to the Mac (scp), and a clone of it.
// 3. Build: pnpm install, the editor, the main process, electron-builder.
//    The result is an unpacked x-pdf.app, with no code signing (Q-A 1.4).
// 4. Running: a running x-pdf.app at the target skips the install, unless
//    --restart quits it.
// 5. Install: one backup of the replaced app (x-pdf.app.previous), then the
//    new app. A failed move puts the old app back.
// 6. TLS: on the hub Mac (my-mac), the TLS files of .tls/ go into
//    the app data, for the hub inside the app. Not with --dest.
// 7. Start (--restart only) and cleanup of the temp folder.
//
// The install never touches the app data (settings, PDF folder, hub data).
// WHY a git bundle: each Mac builds the same commit, not the files of the
// working tree. A change that is not committed is not in the build.

import { spawn, execFileSync } from "node:child_process"
import { copyFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const HUB_MAC = "my-mac"
const APP = "x-pdf.app"
const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]
const HOSTS = ["this", "my-mini"]

// ---- Arguments ---------------------------------------------------------------

function parseArgs(argv) {
  const options = { dest: null, restart: false, hosts: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--restart") options.restart = true
    else if (arg === "--dest" && argv[i + 1]) options.dest = path.resolve(argv[++i])
    else if (arg === "--host" && HOSTS.includes(argv[i + 1])) options.hosts.push(argv[++i])
    else {
      console.error(`Unknown argument "${arg}". Use --host this|my-mini, --dest <folder>, --restart.`)
      process.exit(2)
    }
  }
  if (options.hosts.length === 0) options.hosts = [...HOSTS]
  return options
}

const options = parseArgs(process.argv.slice(2))
const failures = []

function row(host, status, phase, detail = "") {
  console.log(`${status.padEnd(5)} ${host}: ${phase}${detail ? ` - ${detail}` : ""}`)
  if (status === "FAIL") failures.push(`${host}: ${phase}`)
}

// ---- Shell -------------------------------------------------------------------

const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`

// WHY the PATH line: the my-mini sets PATH for node and pnpm only in ~/.zshrc,
// which a login shell that reads a script from stdin does not load. The same
// line is in the x-editor install script (scripts/lib/fleet-core.mjs).
const PATH_LINE = 'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"'

// WHY: `open` passes the environment of the caller to the app. A run under
// scripts/dev/cleanenv.sh once started the real app with the throwaway
// X_PDF_DATA_DIR and X_PDF_DIAGRAM_ROOTS of the check (2026-11-20). The real
// app must never see an X_PDF_ variable from a check.
function realAppEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("X_PDF_")))
}

// Runs a script in a login shell on the Mac, with PATH_LINE first.
function shell(host, script, timeoutMs = 120_000) {
  const command = host === "this" ? "zsh" : "ssh"
  const args = host === "this" ? ["-l", "-s"] : [...SSH_OPTIONS, host, "zsh -l -s"]
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], env: realAppEnv() })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (d) => (stdout += d))
    child.stderr.on("data", (d) => (stderr += d))
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs)
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? 1, stdout, stderr })
    })
    child.stdin.end(`set -u\n${PATH_LINE}\n${script}\n`)
  })
}

function values(stdout) {
  const out = {}
  for (const line of stdout.split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line)
    if (match) out[match[1]] = match[2]
  }
  return out
}

const tail = (result) => `${result.stdout}\n${result.stderr}`.trim().split("\n").slice(-6).join(" | ")

function copyTo(host, from, to) {
  return new Promise((resolve) => {
    const child = spawn("scp", ["-q", ...SSH_OPTIONS, from, `${host}:${to}`], { stdio: ["ignore", "pipe", "pipe"] })
    let stderr = ""
    child.stderr.on("data", (d) => (stderr += d))
    child.on("close", (code) => resolve({ code: code ?? 1, stdout: "", stderr }))
  })
}

// ---- One Mac -----------------------------------------------------------------

async function installOn(host, head, bundle) {
  // 1. Preflight.
  const pre = await shell(host, 'echo "NODE=$(node -v)"; echo "PNPM=$(pnpm -v)"; echo "MACOS=$(sw_vers -productVersion)"; echo "ARCH=$(uname -m)"; echo "NAME=$(scutil --get LocalHostName)"; echo "TMP=$(mktemp -d -t x-pdf-install)"')
  const info = values(pre.stdout)
  if (pre.code !== 0 || !info.NODE?.startsWith("v") || !/^\d/.test(info.PNPM ?? "") || !info.TMP) {
    row(host, "FAIL", "preflight", tail(pre))
    return
  }
  row(host, "PASS", "preflight", `node ${info.NODE}, pnpm ${info.PNPM}, macOS ${info.MACOS} ${info.ARCH}, ${info.NAME}`)
  const tmp = info.TMP
  const folder = options.dest ?? "/Applications"
  const target = path.posix.join(folder, APP)
  try {
    // 2. Sync.
    let remoteBundle = bundle
    if (host !== "this") {
      remoteBundle = `${tmp}/x-pdf.bundle`
      const copied = await copyTo(host, bundle, remoteBundle)
      if (copied.code !== 0) return row(host, "FAIL", "sync", tail(copied))
    }
    const sync = await shell(host, `git clone -q ${quote(remoteBundle)} ${quote(`${tmp}/src`)} && git -C ${quote(`${tmp}/src`)} checkout -q ${head} && echo "HEAD=$(git -C ${quote(`${tmp}/src`)} rev-parse HEAD)"`)
    if (sync.code !== 0 || values(sync.stdout).HEAD !== head) return row(host, "FAIL", "sync", tail(sync))
    row(host, "PASS", "sync", `commit ${head.slice(0, 7)}`)

    // 3. Build.
    const build = await shell(
      host,
      [
        `cd ${quote(`${tmp}/src`)} || exit 1`,
        "export npm_config_confirm_modules_purge=false pnpm_config_confirm_modules_purge=false CI=true",
        // WHY a full path for the log: the block changes into packages/desktop,
        // so a relative path names another file after that step.
        `{ pnpm install --frozen-lockfile && pnpm --filter @x-pdf/editor build && pnpm --filter @x-pdf/desktop build && cd packages/desktop && rm -rf release && pnpm exec electron-builder --mac dir --arm64 --publish never; } > ${quote(`${tmp}/build.log`)} 2>&1 || { tail -20 ${quote(`${tmp}/build.log`)}; exit 1; }`,
        `echo "BUILT=$(find "$PWD/release" -maxdepth 2 -type d -name ${APP} | head -1)"`,
      ].join("\n"),
      1_200_000,
    )
    const built = values(build.stdout).BUILT
    if (build.code !== 0 || !built) return row(host, "FAIL", "build", tail(build))
    row(host, "PASS", "build", built)

    // 4. Running.
    const executable = `${target}/Contents/MacOS/x-pdf`
    const running = await shell(host, `if pgrep -f ${quote(executable)} >/dev/null; then echo RUNNING=yes; else echo RUNNING=no; fi`)
    const isRunning = values(running.stdout).RUNNING === "yes"
    if (isRunning && !options.restart) {
      row(host, "SKIP", "install", `x-pdf runs from ${target}. Quit it, or run again with --restart`)
      return
    }
    if (isRunning) {
      const quit = await shell(host, `pkill -TERM -f ${quote(executable)}; for i in $(seq 1 30); do pgrep -f ${quote(executable)} >/dev/null || { echo QUIT=yes; exit 0; }; sleep 0.5; done; echo QUIT=no`)
      if (values(quit.stdout).QUIT !== "yes") return row(host, "FAIL", "quit the running app", tail(quit))
      row(host, "PASS", "quit the running app")
    }

    // 5. Install, with one backup.
    const install = await shell(
      host,
      [
        `FOLDER=${quote(folder)}`,
        `TARGET=${quote(target)}`,
        `BUILT=${quote(built)}`,
        'STAGING="$TARGET.installing"',
        'BACKUP="$TARGET.previous"',
        'mkdir -p "$FOLDER" || exit 60',
        'rm -rf "$STAGING"',
        'ditto "$BUILT" "$STAGING" || { rm -rf "$STAGING"; exit 61; }',
        "trap '' HUP INT TERM",
        'if [ -e "$TARGET" ]; then rm -rf "$BACKUP"; mv "$TARGET" "$BACKUP" || { rm -rf "$STAGING"; exit 62; }; echo "BACKUP=$BACKUP"; else echo "BACKUP=none"; fi',
        'if ! mv "$STAGING" "$TARGET"; then [ -e "$BACKUP" ] && [ ! -e "$TARGET" ] && mv "$BACKUP" "$TARGET"; rm -rf "$STAGING"; exit 63; fi',
        "trap - HUP INT TERM",
        'echo "BUNDLE_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$TARGET/Contents/Info.plist" 2>/dev/null)"',
        'if diff -rq "$BUILT" "$TARGET" >/dev/null 2>&1; then echo SAME=yes; else echo SAME=no; fi',
      ].join("\n"),
    )
    const done = values(install.stdout)
    if (install.code !== 0 || done.SAME !== "yes" || done.BUNDLE_ID !== "com.x-pdf.app") return row(host, "FAIL", "install", tail(install))
    row(host, "PASS", "install", `${target}, backup ${done.BACKUP}`)

    // 6. TLS files for the hub inside the app.
    if (options.dest) row(host, "SKIP", "TLS files", "a test install with --dest gets no TLS files")
    else if (info.NAME !== HUB_MAC || host !== "this") row(host, "SKIP", "TLS files", `only the hub Mac ${HUB_MAC} runs the hub`)
    else copyTls(host)

    // 7. Start again.
    if (options.restart) {
      // WHY -g and --no-focus: the app starts in the background and never
      // takes the focus from the work of the user (Q-A 12.1). open -g alone
      // is not enough, because the window show takes the focus. The app
      // still runs the hub.
      const start = await shell(host, `open -g ${quote(target)} --args --no-focus && echo STARTED=yes`)
      row(host, values(start.stdout).STARTED === "yes" ? "PASS" : "FAIL", "start the app", values(start.stdout).STARTED === "yes" ? target : tail(start))
      // WHY: an app that runs but has no hub looks fine from outside. The
      // first real install found this (app data folder with the wrong name).
      if (!options.dest && info.NAME === HUB_MAC && host === "this") {
        const hub = await shell(host, 'for i in $(seq 1 20); do if nc -z 127.0.0.1 17027 && nc -z 127.0.0.1 17028; then echo HUB=yes; exit 0; fi; sleep 1; done; echo HUB=no', 40_000)
        row(host, values(hub.stdout).HUB === "yes" ? "PASS" : "FAIL", "hub listens", values(hub.stdout).HUB === "yes" ? "ports 17027 and 17028" : "no hub on 17027 and 17028 after 20 s, see Settings, Sync")
      }
    }
  } finally {
    const clean = await shell(host, `rm -rf ${quote(tmp)} && echo CLEAN=yes`)
    row(host, values(clean.stdout).CLEAN === "yes" ? "PASS" : "FAIL", "cleanup", tmp)
  }
}

// Copies cert.pem, key.pem and ca.pem. WHY no read of the key here: the copy
// keeps the bytes in the file system, and the key keeps mode 600.
function copyTls(host) {
  const from = path.join(ROOT, ".tls")
  const to = path.join(os.homedir(), "Library", "Application Support", "x-pdf", "tls")
  const names = ["cert.pem", "key.pem", "ca.pem"]
  if (!names.every((name) => existsSync(path.join(from, name)))) {
    row(host, "FAIL", "TLS files", `${from} has no TLS files. Run pnpm cert first`)
    return
  }
  mkdirSync(to, { recursive: true, mode: 0o700 })
  for (const name of names) {
    copyFileSync(path.join(from, name), path.join(to, name))
    chmodSync(path.join(to, name), name === "key.pem" ? 0o600 : 0o644)
  }
  row(host, "PASS", "TLS files", to)
}

// ---- Main --------------------------------------------------------------------

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf-8" }).trim()
const head = git("rev-parse", "HEAD")
const branch = git("rev-parse", "--abbrev-ref", "HEAD")
const local = mkdtempSync(path.join(os.tmpdir(), "x-pdf-bundle-"))
try {
  const bundle = path.join(local, "x-pdf.bundle")
  git("bundle", "create", bundle, "HEAD", branch)
  const dirty = git("status", "--porcelain") !== ""
  row("this", "PASS", "git bundle", `commit ${head.slice(0, 7)} on ${branch}${dirty ? ". The working tree has changes that are not committed. They are not in the build" : ""}`)
  for (const host of options.hosts) await installOn(host, head, bundle)
} finally {
  rmSync(local, { recursive: true, force: true })
}

console.log("")
if (failures.length > 0) {
  console.log(`FAIL: ${failures.join("; ")}`)
  process.exit(1)
}
console.log("PASS")
