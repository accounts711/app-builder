import { createRoot } from 'react-dom/client'
import App from './App'
import { watchFetch } from './api'
import { watchTouch } from './touch'
import './styles.css'
import './css/touch.css'

const root = document.getElementById('root')!
// A portal page is meant to come from the app server. If the app itself turns up inside a portal frame, whatever serves this
// address (a dev server or proxy) is not passing /portal… through to the app server, so say so instead of showing the app twice.
if (window.self !== window.top && /^\/portal(-draft)?\//.test(location.pathname)) {
  root.style.cssText = 'font:15px/1.5 system-ui,sans-serif;padding:24px;max-width:520px;margin:auto'
  root.textContent = 'This portal page is not reaching the app server. Whatever serves this address (a dev server or reverse proxy) must forward /portal, /portal-draft, /portal-api and /portal-api-draft to the app server, as it does for /api.'
} else {
  watchTouch()
  watchFetch() // a locked screen or leaving the studio network is noticed whichever request finds out first
  createRoot(root).render(<App />)
}
