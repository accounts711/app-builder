// NocoDB's own refusals, in plain words for the person who was saving (it answers in JSON with error codes).
const KINDS = { Number: 'a number that fits', Decimal: 'a number that fits', Currency: 'an amount that fits', Percent: 'a percentage that fits', Rating: 'a rating that fits', Year: 'a year', Date: 'a date', DateTime: 'a date and time', Time: 'a time', Duration: 'a duration' }
const CODES = { 22001: 'One of the values is too long for its field.', 22003: 'One of the numbers is too big for its field.', 22007: 'That date or time is not valid.', 22008: 'That date or time is not valid.', 23502: 'A field that must be filled in is empty.', 23505: 'Another record already has that value, and the table allows it only once.' }
const short = (s) => { const t = String(s).trim(); return t.length > 40 ? t.slice(0, 39) + '…' : t }

/** { status, message } for a refusal NocoDB gave while something was being saved, or undefined when it was not about what was sent. */
export function plainRefusal(status, text) {
  let j
  try { j = JSON.parse(text) } catch { j = {} }
  const said = String(j?.message ?? j?.msg ?? '').trim(), code = String(j?.error ?? '')
  if (status === 404 || code === 'ERR_INVALID_PK_VALUE' || code === 'ERR_RECORD_NOT_FOUND') return /^ERR_(TABLE|FIELD|VIEW|BASE)/.test(code) ? { status: 400, message: 'The table has changed in NocoDB, so nothing was saved. Load the page again; if it stays, tell whoever looks after the app.' } : { status: 404, message: 'That record no longer exists.' }
  if (status !== 400 && status !== 422) return undefined
  const value = /^Invalid value '([\s\S]*)' for type '(\w+)' on column '([\s\S]*)'$/.exec(said)
  if (value) return { status: 400, message: `“${value[3]}” did not take “${short(value[1])}”: it is not ${KINDS[value[2]] ?? 'a value that fits'}.` }
  const option = /^Invalid option\(s\) "([\s\S]*?)" provided for column "([\s\S]*?)"/.exec(said)
  if (option) return { status: 400, message: `“${short(option[1])}” is not one of the choices of “${option[2]}”.` }
  if (CODES[j?.code]) return { status: 400, message: CODES[j.code] }
  return { status: 400, message: `NocoDB did not take that, so it was not saved.${said && !/[{}<>]/.test(said) ? ` It says: ${said.slice(0, 160)}` : ''}` }
}
