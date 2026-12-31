// Answers of any size travel compressed when the browser can read that: a page full of records is mostly the same words again and again.
import { createGzip, gzip } from 'node:zlib'

const SMALL = 2048 // bytes: below this it is not worth the work
// Measured on 1,000 records (590 kB): level 2 leaves 17% in 3 ms, level 6 leaves 14% in 9 ms. Quick matters more.
const QUICK = { level: 2, chunkSize: 64 * 1024 }

/** Does this browser take gzip? ("gzip;q=0" says it does not.) */
export const takesGzip = (req) => {
  const said = String(req?.headers['accept-encoding'] ?? '').toLowerCase().split(',').map((x) => x.trim().split(/\s*;\s*/))
  const it = said.find((x) => x[0] === 'gzip') ?? said.find((x) => x[0] === '*')
  return !!it && !it.slice(1).some((x) => /^q=0(\.0*)?$/.test(x))
}

/** Sends `text` with these headers. Compressing happens beside the other requests, never in front of them. */
export function sendText(res, status, headers, text) {
  const body = Buffer.from(text)
  const plain = (more) => { res.writeHead(status, { ...headers, ...more, 'content-length': body.length }); res.end(body) }
  if (body.length < SMALL) return plain()
  if (!takesGzip(res.req)) return plain({ vary: 'accept-encoding' })
  gzip(body, QUICK, (e, small) => {
    if (res.destroyed || res.headersSent) return // whoever asked has gone
    if (e) return plain({ vary: 'accept-encoding' })
    res.writeHead(status, { ...headers, vary: 'accept-encoding', 'content-encoding': 'gzip', 'content-length': small.length })
    res.end(small)
  })
}

/**
 * For JSON that is handed on while it is still coming in: changes `headers` to suit and gives the stream to put in between,
 * or undefined when it goes as it is (not JSON, small, or a browser that does not take it).
 */
export function squeezed(res, headers) {
  if (!/^application\/([\w.-]+\+)?json\s*(;|$)/i.test(headers['content-type'] ?? '') || Number(headers['content-length'] ?? SMALL) < SMALL) return undefined
  headers.vary = 'accept-encoding'
  if (!takesGzip(res.req)) return undefined
  delete headers['content-length']
  headers['content-encoding'] = 'gzip'
  if (headers.etag && !/^W\//.test(headers.etag)) headers.etag = 'W/' + headers.etag // the same answer, no longer the same bytes
  return createGzip(QUICK)
}
