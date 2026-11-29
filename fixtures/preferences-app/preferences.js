const form = document.getElementById('preferences-form')
const displayName = document.getElementById('display-name')

window.preferences.getName().then((name) => { displayName.value = name })
form.addEventListener('submit', (event) => {
  event.preventDefault()
  window.preferences.saveName(displayName.value)
})
document.getElementById('cancel').addEventListener('click', () => window.preferences.close())
