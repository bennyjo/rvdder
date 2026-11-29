// Based on electron/minimal-repro (CC0-1.0): https://github.com/electron/minimal-repro
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

// Stays out of the macOS Dock and shows its window without taking focus,
// so a local test run doesn't interrupt the person working at the computer.
app.dock?.hide()

function createWindow () {
  const mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js')
    }
  })

  mainWindow.showInactive()
  mainWindow.loadFile('index.html')
}

app.whenReady().then(() => {
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit()
})
