'use strict'
// Preloaded into the desktop shell of the walkthrough before the product's entry loads (Electron's default
// app takes it as `--require`; nstep-up-desktop.sh passes it). Nothing this shell does reaches a desktop:
// each window it creates stays out of sight and keeps drawing, what would be an error box ends the shell with
// a line in its log, a dialog or a link it would open is written to the log instead, and a watcher, a program
// of its own that this file starts, has the shell killed the moment one of its windows is on a display.
// It runs only in a shell started on the walkthrough's throwaway home, and stops any other shell it is
// given to.

const say = (line) => { console.error(`nstep walkthrough shell: ${line}`) }
const stop = (reason) => {
  say(`it stops here: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`)
  process.exit(1)
}

// From here on an error is a line in the log. An uncaught error or an unhandled rejection would otherwise be
// an error box on a display, which keeps the shell alive until someone answers it.
process.on('uncaughtException', stop)
process.on('unhandledRejection', stop)

const { existsSync } = require('node:fs')
const { join } = require('node:path')
const home = process.env.NSTEP_WALK_SHELL
if (home === undefined || !existsSync(join(home, '.nstep-walk')) || process.env.DSH_HOME !== join(home, 'home')) {
  stop('it was given to a desktop shell that was not started on the throwaway home of a walkthrough')
}

const { app, dialog, shell } = require('electron')

// From outside the shell, from its first moment: desktop-watch.swift has this process killed the moment one
// of its windows is on a display. It is started here, so it is there before the product's entry loads; it
// ends with the shell, and the shell does not outlive it.
const watcherPath = process.env.NSTEP_WALK_WATCHER
if (watcherPath === undefined || !existsSync(watcherPath)) stop('it was given no watcher to start beside it (NSTEP_WALK_WATCHER)')
const watcher = require('node:child_process').spawn(watcherPath, ['watch', String(process.pid)], { stdio: ['ignore', 'inherit', 'inherit'] })
watcher.on('error', stop)
watcher.on('exit', (code, signal) => { stop(`its watcher ended first (code ${String(code)}, signal ${String(signal)})`) })
watcher.unref()

// A dialog the product asks for is answered with its cancel button, and not shown.
const asked = (name, answer) => (...args) => {
  const options = args[args.length - 1]
  const text = typeof options === 'object' && options !== null ? `${options.title ?? ''} ${options.message ?? ''}` : String(options ?? '')
  say(`${name} was asked for and not shown: ${text.trim()}`)
  return answer(options)
}
dialog.showMessageBox = asked('a message box', (options) => Promise.resolve({ response: options?.cancelId ?? 0, checkboxChecked: false }))
dialog.showMessageBoxSync = asked('a message box', (options) => options?.cancelId ?? 0)
dialog.showOpenDialog = asked('a file picker', () => Promise.resolve({ canceled: true, filePaths: [] }))
dialog.showOpenDialogSync = asked('a file picker', () => [])
dialog.showSaveDialog = asked('a save dialog', () => Promise.resolve({ canceled: true, filePath: undefined }))
dialog.showSaveDialogSync = asked('a save dialog', () => undefined)
dialog.showErrorBox = (title, content) => { say(`an error box was not shown: ${String(title)} ${String(content)}`.trim()) }
// A link or a path the product would open in another application stays closed.
shell.openExternal = (url) => { say(`a link was not opened: ${String(url).split(/[?#]/u)[0]}`); return Promise.resolve() }
shell.openPath = (path) => { say(`a path was not opened: ${String(path)}`); return Promise.resolve('') }

// Every window is met as the shell creates it, before it is shown once: the shell's own calls to show it, to
// raise it or to focus it do nothing from then on, and a window that is shown some other way is hidden as it
// happens. The window keeps drawing.
const place = (window) => {
  for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'restore', 'maximize']) window[name] = () => {}
  window.on('show', () => { window.hide() })
  window.webContents.setBackgroundThrottling(false)
  window.hide()
}
app.on('browser-window-created', (_event, window) => { place(window) })
for (const name of ['show', 'focus']) app[name] = () => {}

// nstep-up-desktop.sh and the walkthrough's scripts look for this before they drive a shell.
globalThis.__nstepWalkShell = true
say(`it keeps its windows out of sight (home ${home})`)
