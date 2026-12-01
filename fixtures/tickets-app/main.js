// A one-window support-ticket form with a text field, a select, and a checkbox.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 720, height: 560 })
  window.loadFile(path.join(__dirname, 'index.html'))
})

app.on('window-all-closed', () => app.quit())
