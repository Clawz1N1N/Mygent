// Used only by a distribution that ships both the Rune glue and the Wasm.
// Leave callbacks, deep links and explicit access to the old store in place.
if (location.pathname.endsWith('/') && !location.search && !location.hash && window === top) {
  location.replace('./rune.html')
} else {
  await import('./app.js')
  await import('./workspace.js')
}
