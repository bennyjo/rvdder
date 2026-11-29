const form = document.getElementById('ticket-form')
const summary = document.getElementById('summary')
const summaryError = document.getElementById('summary-error')
const priority = document.getElementById('priority')
const notify = document.getElementById('notify')
const tickets = document.getElementById('tickets')
const empty = document.getElementById('empty')
let nextId = 101

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const text = summary.value.trim()
  summaryError.hidden = text !== ''
  if (!text) {
    summary.setAttribute('aria-invalid', 'true')
    summary.setAttribute('aria-describedby', 'summary-error')
    summary.focus()
    return
  }
  summary.removeAttribute('aria-invalid')
  summary.removeAttribute('aria-describedby')
  const item = document.createElement('li')
  const heading = document.createElement('strong')
  heading.textContent = `#${nextId++} ${text}`
  const label = priority.options[priority.selectedIndex].text
  item.append(heading, document.createTextNode(` - Priority: ${label} - Email updates: ${notify.checked ? 'on' : 'off'}`))
  tickets.append(item)
  empty.hidden = true
  form.reset()
  summary.focus()
})
