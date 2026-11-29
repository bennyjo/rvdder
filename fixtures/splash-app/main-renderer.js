let clicks = 0
document.getElementById('count').addEventListener('click', () => {
  clicks++
  document.getElementById('clicks').textContent = `Clicked ${clicks} ${clicks === 1 ? 'time' : 'times'}`
})
