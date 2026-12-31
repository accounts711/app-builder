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

// ---- the same button on another record ----
// A button that changes a record can put the next record, with the same button, exactly where the finger or the mouse is. A press
// there straight afterwards was meant for the first one: it does not count. Also not in the moment after rows have moved up.
const AGAIN = 900, SAME_SPOT = 60, MOVED = 400
let pressed: (Point & { who: string; t: number }) | undefined, moved: { list: string; t: number } | undefined
/** What is said when a press was not counted. */
export const STRAY = 'That press was not counted: the list had just moved to another record. Press again if you meant this one.'
/** Which record a button is on: its table and key. */
export const recordId = (table: string | undefined, key: unknown) => `${table ?? ''}|${String(key)}`
/** Is this press meant for another record? `at` is missing for the keyboard, which never presses by accident. Otherwise it is remembered. */
export function strayPress(who: string, at?: Point): boolean {
  const now = Date.now()
  if (!at) { pressed = undefined; return false }
  if (moved && now - moved.t < MOVED && who.startsWith(moved.list + '|')) return true
  if (pressed && pressed.who !== who && now - pressed.t < AGAIN && Math.hypot(at.x - pressed.x, at.y - pressed.y) < SAME_SPOT) return true
  pressed = { ...at, who, t: now }
  return false
}
/** The work of that press has finished: what is on the screen may change just now. */
export const pressDone = (who: string) => { if (pressed?.who === who) pressed.t = Date.now() }
/** Rows of this table's list have just moved by themselves. */
export const rowsMoved = (table: string | undefined) => { moved = { list: table ?? '', t: Date.now() } }
