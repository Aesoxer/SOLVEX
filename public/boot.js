/* Runs before the first paint: applies the last resolved theme so that the app never flashes the wrong colours. */
(function () {
  try {
    // the colours are kept per person (see src/web/lib/scope.ts): the guest's key is solvex.boot, an account's is solvex.u.<id>.boot
    var scope = localStorage.getItem('solvex.scope');
    var key = scope && /^u:[A-Za-z0-9_-]{1,64}$/.test(scope) ? 'solvex.u.' + scope.slice(2) + '.boot' : 'solvex.boot';
    var raw = localStorage.getItem(key);
    if (!raw) return;
    var b = JSON.parse(raw);
    var el = document.documentElement;
    if (b.scheme) { el.setAttribute('data-scheme', b.scheme); el.style.colorScheme = b.scheme; }
    if (b.vars) for (var k in b.vars) el.style.setProperty(k, b.vars[k]);
    if (b.bg) { var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', b.bg); }
  } catch (e) { /* storage may be blocked: the stylesheet defaults apply */ }
})();
