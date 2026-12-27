/* Injected at the top of every portal page. The page runs in a sandbox (no cookies, no access to the app), so its calls to n8n
   go through the app instead: this script catches fetch() calls to /webhook/... (whatever the address in front of them is)
   and hands them to the app, which adds the credentials and sends them on. It also keeps storage working in memory,
   and lets pages inside pages (like the launcher's tool frame) use the same route. */
(function () {
  'use strict'
  var C = __PORTAL_CONFIG__
  var up = window.parent
  var isTop = up === window
  var seq = 0, wait = {}, relay = {}

  function send(msg, target, transfer) {
    msg.__portal = 1
    try { target.postMessage(msg, '*', transfer || []) } catch (e) { target.postMessage(msg, '*') }
  }

  window.addEventListener('message', function (e) {
    var d = e.data
    if (!d || d.__portal !== 1) return
    if (e.source === up) {                                   // an answer coming back down
      if (d.type !== 'result') return
      var r = relay[d.id]
      if (r) { delete relay[d.id]; d.id = r.id; send(d, r.src, d.body ? [d.body] : []); return }
      var w = wait[d.id]
      if (!w) return
      delete wait[d.id]
      if (d.error) return w.reject(new TypeError(d.error))
      var nobody = d.status === 204 || d.status === 205 || d.status === 304
      w.resolve(new Response(nobody ? null : d.body, { status: d.status, statusText: d.statusText || '', headers: d.headers || [] }))
    } else if (d.type === 'fetch' && !isTop) {               // a page inside this page is asking: pass it up
      var rid = 'r' + (++seq) + Math.random().toString(36).slice(2)
      relay[rid] = { id: d.id, src: e.source }
      d.id = rid
      send(d, up, d.body && typeof d.body !== 'string' ? [d.body] : [])
    } else if (d.type === 'used' && !isTop) used(d.real === true)   // a page inside this page is being used: so is this one
  })

  // Taps, keys and scrolling in here never reach the app's own window, so the app is told about them (at most once a second):
  // without this it would lock the screen, or say it timed out, while somebody is working in the page. `real` is what counts for
  // the screen lock (a tap, a key, the wheel); the mouse passing over and the page scrolling only keep it from timing out.
  var told = { real: 0, any: 0 }
  function used(real) {
    if (isTop) return
    var now = Date.now(), k = real ? 'real' : 'any'
    if (now - told[k] < 1000 && now >= told[k]) return
    told[k] = now
    if (real) told.any = now
    send({ type: 'used', real: real }, up)
  }
  ;['pointerdown', 'keydown', 'touchstart', 'wheel', 'pointermove', 'scroll'].forEach(function (name, i) {
    window.addEventListener(name, function (e) { if (e.isTrusted) used(i < 4) }, { capture: true, passive: true })   // (only a person's own, not one a script made up)
  })

  // Calls to n8n: .../webhook/<path> or .../webhook-test/<path>, with any address (or none, or "null") in front.
  var HOOK = /(?:^|\/)(webhook(?:-test)?)\/([^?#]*)(\?[^#]*)?/
  var realFetch = window.fetch ? window.fetch.bind(window) : null
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) ? input.url : String(input)
    var m = HOOK.exec(url.replace(/#.*$/, ''))
    if (!m) return realFetch ? realFetch(input, init) : Promise.reject(new TypeError('Failed to fetch'))
    var req = (typeof input === 'object' && input && typeof input.arrayBuffer === 'function') ? input : null
    init = init || {}
    var method = String(init.method || (req && req.method) || 'GET').toUpperCase()
    var headers = {}
    new Headers(init.headers || (req && req.headers) || undefined).forEach(function (v, k) { headers[k.toLowerCase()] = v })
    return (async function () {
      var body = null
      if (method !== 'GET' && method !== 'HEAD') {
        if (init.body != null) {
          if (typeof init.body === 'string') body = init.body
          else {
            var rr = new Response(init.body)
            if (!headers['content-type'] && rr.headers.get('content-type')) headers['content-type'] = rr.headers.get('content-type')
            body = await rr.arrayBuffer()
          }
        } else if (req) { body = await req.arrayBuffer(); if (!body.byteLength) body = null }
      }
      if (init.signal && init.signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
      return new Promise(function (resolve, reject) {
        if (isTop) return reject(new TypeError('This page only works inside the app.'))
        var id = 'f' + (++seq) + Math.random().toString(36).slice(2)
        wait[id] = { resolve: resolve, reject: reject }
        if (init.signal) init.signal.addEventListener('abort', function () { if (wait[id]) { delete wait[id]; reject(new DOMException('The operation was aborted.', 'AbortError')) } })
        send({ type: 'fetch', id: id, mode: m[1], path: m[2], search: m[3] || '', method: method, headers: headers, body: body }, up, body && typeof body !== 'string' ? [body] : [])
      })
    })()
  }

  // localStorage / sessionStorage are not available to a sandboxed page, so give it ones that work until the page is closed.
  ;['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      var s = {}
      var store = {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(s, k) ? s[k] : null },
        setItem: function (k, v) { s[k] = String(v) },
        removeItem: function (k) { delete s[k] },
        clear: function () { s = {} },
        key: function (i) { return Object.keys(s)[i] || null },
      }
      Object.defineProperty(store, 'length', { get: function () { return Object.keys(s).length } })
      Object.defineProperty(window, name, { configurable: true, get: function () { return store } })
    } catch (e) { /* the page's own try/catch copes */ }
  })

  // Links to other pages (/webhook/<path>) open that page from the same app.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null
    if (!a) return
    var h = a.getAttribute('href') || ''
    var m = /^\/(webhook(?:-test)?)\/(.*)$/.exec(h)
    if (m) { a.setAttribute('href', C.base + m[1] + '/' + m[2]); return }
  }, true)

  window.appUser = C.user
  window.appPortal = { api: C.api, page: C.page }
})()
