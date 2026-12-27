// Matching what someone typed against what a record holds, for the search boxes and "contains" filters. Pure.
// A phone number is stored in many styles ("(085) 123-4567", "+353 85 123 4567", "0851234567"): typed as digits, with or without
// spaces, brackets or the country code, it finds all of them.

/**
 * A value that is a date or a time and nothing else (as stored, or as shown: "Sat 19 Dec 2026, 12:00", "Dec 19, 2026"), or an
 * amount with decimals ("-€2,612.03", "12.5 kg"): its digits are not a phone number. A text that only starts with a date
 * ("03/12/26 rang, call back on 085 123 4567") still is looked through.
 */
const TIME = String.raw`\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s?[ap]m)?(?:\s?(?:z|[+-]\d{2}:?\d{2}))?`
const NOT_PHONE = new RegExp('^(?:' + [
  String.raw`\d{4}-\d{2}-\d{2}(?:[ t]${TIME})?`,
  String.raw`\d{1,2}[/.]\d{1,2}[/.]\d{2,4}(?:,? ${TIME})?`,
  String.raw`(?:[^\d\s]{2,5},? |w/c )?(?:\d{1,2}\.? [^\d\s]{3,5}|[^\d\s]{3,5} \d{1,2},?)(?: \d{4})?(?:,? ${TIME})?`,
  TIME,
  String.raw`-?[^\d\s.,-]{0,3}\s?-?(?:0|[1-9][\d,]*)\.\d+\s?(?:%|[^\d\s]{1,4})?`,
].join('|') + ')$', 'i')

/** A text without its accents ("Seán" reads "Sean"), so a name is found however it is typed. */
export const fold = (s: string): string => (/[^\x00-\x7f]/.test(s) ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : s)

/** Only the digits of a text. */
export const digitsOf = (s: string) => s.replace(/\D/g, '')

/**
 * What a typed phone number is compared by: its digits without the leading 0, the international 00 or +, or the country code
 * of Ireland (353) or the UK (44). Undefined when the text is not a phone number (letters in it, or fewer than 6 digits).
 */
export function phoneKey(text: string): string | undefined {
  const t = text.trim()
  if (!/^[\d\s+\-().]+$/.test(t)) return undefined
  let d = digitsOf(t)
  if (d.length < 6) return undefined
  if (d.startsWith('00')) d = d.slice(2)
  for (const cc of ['353', '44']) if (d.startsWith(cc) && d.length - cc.length >= 7) { d = d.slice(cc.length); break }
  d = d.replace(/^0+/, '')
  return d.length >= 5 ? d : undefined
}

/**
 * Does `hay` hold `needle`? Both in lower case. A typed phone number also matches by its digits alone, in any one value of
 * `hay` (values are kept apart by a line break or \u0001, so the digits of two fields never run together).
 */
export function textHas(hay: string, needle: string): boolean {
  if (!needle) return true
  if (hay.includes(needle) || fold(hay).includes(fold(needle))) return true
  const key = phoneKey(needle)
  if (!key) return false
  // (never in a date, a time or an amount: order number 261203 is not the day 2026-12-03, nor 2,612.03)
  return hay.split(/[\n\u0001]/).some((part) => !NOT_PHONE.test(part.trim()) && digitsOf(part).includes(key))
}
