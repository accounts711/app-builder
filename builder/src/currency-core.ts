// The one table of currencies the app knows: how a row may write them, and the sign shown. Used by lists, tiles and charts, so
// "EUR" in a row's currency field always means the same thing. Free of React so it can be tested on its own.
export type CurrencyCode = 'EUR' | 'GBP' | 'USD'

const SIGNS: Record<CurrencyCode, string> = { EUR: '€', GBP: '£', USD: '$' }
const CODES: Record<string, CurrencyCode> = { EUR: 'EUR', '€': 'EUR', GBP: 'GBP', '£': 'GBP', USD: 'USD', $: 'USD' }

/**
 * The currency a value names: a code or a sign, in any case ("eur", " £ "). A list (what a lookup field sends) counts when
 * everything in it is the same currency. Anything else, blank included, is unknown: undefined, never a guess.
 */
export function currencyCode(v: unknown): CurrencyCode | undefined {
  if (Array.isArray(v)) {
    const first = currencyCode(v[0])
    return first && v.every((x) => currencyCode(x) === first) ? first : undefined
  }
  if (typeof v !== 'string') return undefined
  const k = v.trim().toUpperCase()
  return Object.hasOwn(CODES, k) ? CODES[k] : undefined
}

/** The sign of the currency a value names ("EUR" → "€"), or undefined when it isn't one we know. */
export const currencySign = (v: unknown): string | undefined => { const c = currencyCode(v); return c && SIGNS[c] }
