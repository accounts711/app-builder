// The order in which a screen asks the database for things. A page can hold dozens of elements that all want their records the
// moment it opens; asked all at once they only slow each other down. So at most a few reads of one connection are on their way
// at a time, in this order: the page opened last (not one that was left), what fields a table has before its records, and then
// as asked, which is from the top of the page down. "Has anything changed?" checks wait until no record is being waited for.
// What somebody has just clicked goes at once, and reads of a page that was left, or that hang, never hold up the page on screen.
export const AT_ONCE = 5            // (browsers allow 6 requests to one address; the live stream takes one of them)
const CHECKS_AT_ONCE = 2
export const PATIENCE_MS = 5000     // a check waits this long for reads that are on their way; after that only for reads still in line

const EXTRA = 3                     // requests for something clicked may go beyond AT_ONCE by this many
export const HUNG_MS = 10000        // a read without an answer for this long no longer keeps others waiting

export type ReadKind = 'now' | 'fields' | 'data' | 'check'
interface Job { kind: ReadKind; page: string; at: number; go: () => void }
interface Line { going: Set<{ page: string; check: boolean; at: number }>; jobs: Job[] }
const lines = new Map<string, Line>()
let page = '', turn = 0
const opened = new Map<string, number>()   // page -> when it was last put on screen (a count)
/** Another page is on screen: what it asks for, now or when it was last open, goes before what the page that was left is still waiting for. */
export const pageOpened = (id = `page ${turn + 1}`) => { page = id; opened.set(id, ++turn); lines.forEach(move) }

function nextJob(l: Line): Job | undefined {
  const going = [...l.going].filter((g) => Date.now() - g.at < HUNG_MS), here = going.filter((g) => g.page === page).length
  const now = l.jobs.find((j) => j.kind === 'now')
  if (now && l.going.size < AT_ONCE + EXTRA) return now
  if (here + Math.min(going.length - here, AT_ONCE - 2) >= AT_ONCE) return undefined
  const before = (a: Job, b: Job) => (opened.get(b.page) ?? 0) - (opened.get(a.page) ?? 0) || +(b.kind === 'fields') - +(a.kind === 'fields')
  const read = l.jobs.filter((j) => j.kind !== 'check').sort(before)[0]   // (equals stay in the order they were asked)
  if (read) return read.page === page || going.length < AT_ONCE ? read : undefined   // (the places kept free are for the page on screen)
  const check = l.jobs[0], checks = going.filter((g) => g.check).length
  return check && checks < CHECKS_AT_ONCE && (going.length === checks || Date.now() - check.at >= PATIENCE_MS) ? check : undefined
}
function move(l: Line) {
  for (let j = nextJob(l); j; j = nextJob(l)) { l.jobs.splice(l.jobs.indexOf(j), 1); j.go() }
}

/** Runs `run` (one request, until its whole answer is in) when it is its turn. Aborted while still in line: it is never asked. */
export function inTurn<T>(conn: string | undefined, kind: ReadKind, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const key = conn ?? '', l = lines.get(key) ?? { going: new Set(), jobs: [] }
  lines.set(key, l)
  return new Promise<T>((resolve, reject) => {
    let late: ReturnType<typeof setTimeout> | undefined
    const gone = () => { l.jobs = l.jobs.filter((j) => j !== job); reject(signal!.reason) }
    const job: Job = { kind, page, at: Date.now(), go: () => {
      clearTimeout(late); signal?.removeEventListener('abort', gone)
      const mine = { page: job.page, check: kind === 'check', at: Date.now() }, hung = setTimeout(() => move(l), HUNG_MS + 5)
      l.going.add(mine)
      run().then(resolve, reject).finally(() => { clearTimeout(hung); l.going.delete(mine); move(l) })
    } }
    if (signal?.aborted) { reject(signal.reason); return }
    signal?.addEventListener('abort', gone, { once: true })
    l.jobs.push(job)
    move(l)
    if (kind === 'check' && l.jobs.includes(job)) late = setTimeout(() => move(l), PATIENCE_MS + 5)
  })
}
