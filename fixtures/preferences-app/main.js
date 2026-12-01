// A main window that greets the user, and a Preferences window that the main process opens on request.
// Saving the preferences stores the display name in the user-data folder, updates the main window, and
// closes the Preferences window, the way many Electron apps handle settings.
const { app, BrowserWindow, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

let mainWindow
let preferencesWindow

function preferencesFile () {
  return path.join(app.getPath('userData'), 'preferences.json')
}

function readName () {
  try {
    return JSON.parse(fs.readFileSync(preferencesFile(), 'utf8')).displayName ?? ''
  } catch {
    return ''
  }
}

function openPreferences () {
  if (preferencesWindow) {
    preferencesWindow.focus()
    return
  }
  preferencesWindow = new BrowserWindow({
    width: 420,
    height: 300,
    parent: mainWindow,
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  })
  preferencesWindow.on('closed', () => { preferencesWindow = undefined })
  preferencesWindow.loadFile(path.join(__dirname, 'preferences.html'))
}

app.whenReady().then(() => {
  ipcMain.handle('get-name', () => readName())
  ipcMain.handle('open-preferences', () => openPreferences())
  ipcMain.handle('close-preferences', () => preferencesWindow?.close())
  ipcMain.handle('save-name', (event, name) => {
    const displayName = String(name).trim()
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(preferencesFile(), JSON.stringify({ displayName }))
    mainWindow?.webContents.send('name-changed', displayName)
    preferencesWindow?.close()
  })

  mainWindow = new BrowserWindow({
    width: 640,
    height: 420,
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  })
  mainWindow.on('closed', () => { mainWindow = undefined })
  mainWindow.loadFile(path.join(__dirname, 'index.html'))
})

app.on('window-all-closed', () => app.quit())
