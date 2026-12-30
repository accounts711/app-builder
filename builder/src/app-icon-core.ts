// An app's own picture as its icon, kept inside the design as a small PNG. Pure, so it runs under node --test.

/** Longest picture kept, in letters of its data address (about 90 KB of PNG): it travels with every list of apps. */
export const ICON_MAX = 120_000
/** The sizes tried, largest first: big enough to stay sharp on the largest tile, small enough to load at once. */
export const ICON_SIZES = [192, 128, 96, 64] as const

/** The picture to show, or undefined (then the emoji shows): only a PNG held in the design itself, nothing fetched from elsewhere. */
export const iconSrc = (l: { iconImage?: unknown }): string | undefined =>
  typeof l.iconImage === 'string' && l.iconImage.length <= ICON_MAX && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(l.iconImage) ? l.iconImage : undefined

/** Where a picture of `w` × `h` goes in a square of `size`: whole, in the middle, never stretched. */
export function fitIn(w: number, h: number, size: number) {
  const k = size / Math.max(w, h, 1), dw = Math.max(1, Math.round(w * k)), dh = Math.max(1, Math.round(h * k))
  return { x: Math.round((size - dw) / 2), y: Math.round((size - dh) / 2), w: dw, h: dh }
}
