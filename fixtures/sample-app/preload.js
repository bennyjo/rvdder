// Based on electron/minimal-repro (CC0-1.0): https://github.com/electron/minimal-repro
window.addEventListener('DOMContentLoaded', () => {
  const element = document.getElementById('electron-version')
  if (element) element.innerText = process.versions.electron
})
