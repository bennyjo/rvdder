const greeting = document.getElementById('greeting')

function greet (name) {
  greeting.textContent = `Hello, ${name || 'guest'}`
}

window.preferences.getName().then(greet)
window.preferences.onNameChanged(greet)
document.getElementById('open-preferences').addEventListener('click', () => window.preferences.open())
