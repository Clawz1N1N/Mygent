// The cdylib's wasm-bindgen web entry starts Rune, which owns the canvas.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
const startup = document.getElementById('startup')
try {
  const {default: init} = await import('./mygent_ui.js')
  await init()
  startup.remove()
} catch {
  startup.querySelector('[role=status]').textContent =
    'Rune could not start. Check that this version includes the Rune web runtime.'
}
