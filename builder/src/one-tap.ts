// A quick double tap counts once. The second half lands on whatever is there by then: the question that has just opened, the
// button behind one that has just closed, or the next card that slid under the finger after the first was saved. So a screen that
// is about to change under a tap calls oneTap(), and another tap on the same spot straight after it is dropped before anything
// sees it. Only for a finger (html.touch): a mouse is never held back.
interface Point { x: number; y: number }
const WAIT = 450, NEAR = 48, MOST = 1000   // (someone who keeps tapping gets through after MOST)
let last: Point = { x: 0, y: 0 }
let held: (Point & { t: number; from: number; near: number })[] = []   // several: the answer to a question and the button that asked it are two spots

/** For ticks and choices, where nothing moves: small enough that ticking the next row of a list straight away still counts. */
export const SAME = 24
/** Drops a repeat of the tap that is being handled now, or of the one at `at` (work that has just finished). Returns where it was. */
export function oneTap(at: Point = last, near = NEAR): Point {
  if (typeof document === 'undefined' || !document.documentElement.classList.contains('touch')) return at
  const now = Date.now()
  held = [...held.filter((h) => now - h.t < WAIT), { ...at, t: now, from: now, near }]
  return at
}

if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  if (!e.detail) return   // the keyboard, or a click made by the page itself
  const now = Date.now(), same = held.filter((h) => now - h.t < WAIT && now - h.from < MOST && Math.hypot(e.clientX - h.x, e.clientY - h.y) < h.near)
  if (same.length) { for (const h of same) h.t = now; e.stopPropagation(); e.preventDefault(); return }
  last = { x: e.clientX, y: e.clientY }
}, true)
