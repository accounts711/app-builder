// The colours NocoDB gives the choices of a select field (#rrggbb, sometimes #rrggbbaa), turned into something readable: a solid
// fill with black or white text, or a soft tint with the colour itself as text. Nothing but maths here, so tests load it directly.

export interface Rgb { r: number; g: number; b: number }
/** A background and the text colour that reads well on it, both as CSS colours. */
export interface Shade { bg: string; fg: string }

/** #rgb, #rrggbb or #rrggbbaa (the alpha is dropped) -> channels, or undefined when it is not a hex colour. */
export function hexToRgb(c?: string): Rgb | undefined {
  if (!c) return undefined
  let h = c.trim().replace(/^#/, '')
  if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map((x) => x + x).join('')
  if (h.length === 8) h = h.slice(0, 6)
  if (!/^[0-9a-f]{6}$/i.test(h)) return undefined
  const n = parseInt(h, 16)
  return { r: n >> 16, g: (n >> 8) & 255, b: n & 255 }
}

export const toHex = ({ r, g, b }: Rgb): string => '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')

/** How bright a colour looks, 0 (black) to 1 (white), worked out the way the accessibility guidelines do. */
export function luminance({ r, g, b }: Rgb): number {
  const lin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** Black or white text, whichever reads better on this colour. Mid-bright colours (reds, blues, teals) get white. */
export function textOn(c: string | Rgb): '#000' | '#fff' {
  const rgb = typeof c === 'string' ? hexToRgb(c) : c
  if (!rgb) return '#000'
  return luminance(rgb) > 0.4 ? '#000' : '#fff'
}

/** A filled badge: the colour itself, with readable text. */
export function solid(c?: string): Shade | undefined {
  const rgb = hexToRgb(c)
  return rgb ? { bg: toHex(rgb), fg: textOn(rgb) } : undefined
}

/**
 * A soft badge: a light tint of the colour behind text in the colour. Both are mixed with the app's own panel and text colours,
 * so they stay readable in dark mode too (the browser does the mixing).
 */
export function soft(c?: string, /** NocoDB's own colours are pale: as text on their own tint they are too faint to read across a counter */ bold = false): Shade | undefined {
  const rgb = hexToRgb(c)
  if (!rgb) return undefined
  const hex = toHex(rgb)
  if (bold && luminance(rgb) > 0.4) return { bg: `color-mix(in srgb, ${hex} 55%, var(--panel))`, fg: `color-mix(in srgb, ${hex} 12%, var(--ink))` }
  return { bg: `color-mix(in srgb, ${hex} 18%, var(--panel))`, fg: `color-mix(in srgb, ${hex} 70%, var(--ink))` }
}
