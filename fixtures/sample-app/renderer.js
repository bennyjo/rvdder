const form = document.getElementById('note-form')
const title = document.getElementById('title')
const body = document.getElementById('body')
const notes = document.getElementById('notes')
const empty = document.getElementById('empty')

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const item = document.createElement('li')
  const heading = document.createElement('strong')
  heading.textContent = title.value.trim() || 'Untitled'
  item.append(heading)
  if (body.value.trim()) item.append(document.createTextNode(` - ${body.value.trim()}`))
  notes.append(item)
  empty.hidden = true
  form.reset()
  title.focus()
})
