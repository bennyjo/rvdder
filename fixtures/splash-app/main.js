// Shows a splash window, opens the main window after a delay, then destroys the splash,
// the way many Electron apps start. Rvdder's tests use it to follow an app from window to window.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

const MAIN_WINDOW_DELAY_MS = 5_000
// Like an app that waits for its dev server, the main window opens before it loads its page.
const MAIN_PAGE_DELAY_MS = 1_000

// Stays out of the macOS Dock and shows its windows without taking focus,
// so a local test run doesn't interrupt the person working at the computer.
app.dock?.hide()

app.whenReady().then(() => {
  const splash = new BrowserWindow({ width: 400, height: 300, show: false })
  splash.showInactive()
  splash.loadFile(path.join(__dirname, 'splash.html'))

  setTimeout(() => {
    const main = new BrowserWindow({ width: 800, height: 600, show: false })
    main.showInactive()
    setTimeout(() => main.loadFile(path.join(__dirname, 'main.html')), MAIN_PAGE_DELAY_MS)
    main.once('ready-to-show', () => splash.destroy())
  }, MAIN_WINDOW_DELAY_MS)
})

app.on('window-all-closed', () => app.quit())
