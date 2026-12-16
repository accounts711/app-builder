// An app's own look (AppLayout.theme): the CSS variables it sets, the fonts it may use and ready-made palettes.
// Pure: no React or DOM, so the tests load it straight from Node.
import type { AppTheme } from './types'

/** A font people can pick. `system` means the device's own font (no download). The rest are Google Fonts. */
export interface FontChoice { id: string; label: string; family?: string; serif?: boolean }
export const FONT_CHOICES: FontChoice[] = [
  { id: 'system', label: 'System default' },
  { id: 'Grandstander', label: 'Grandstander (playful)', family: 'Grandstander' },
  { id: 'DM Sans', label: 'DM Sans', family: 'DM Sans' },
  { id: 'Inter', label: 'Inter', family: 'Inter' },
  { id: 'Nunito', label: 'Nunito (rounded)', family: 'Nunito' },
  { id: 'Poppins', label: 'Poppins', family: 'Poppins' },
  { id: 'Roboto', label: 'Roboto', family: 'Roboto' },
  { id: 'Open Sans', label: 'Open Sans', family: 'Open Sans' },
  { id: 'Montserrat', label: 'Montserrat', family: 'Montserrat' },
  { id: 'Source Sans 3', label: 'Source Sans', family: 'Source Sans 3' },
  { id: 'Work Sans', label: 'Work Sans', family: 'Work Sans' },
  { id: 'Lora', label: 'Lora (serif)', family: 'Lora', serif: true },
  { id: 'Playfair Display', label: 'Playfair Display (serif)', family: 'Playfair Display', serif: true },
  { id: 'Fraunces', label: 'Fraunces (serif)', family: 'Fraunces', serif: true },
]

/** Today's colours, so a theme that sets nothing looks exactly like before. */
export const LIGHT_PALETTE = { bg: '#f3f5f9', panel: '#ffffff', border: '#e3e7ee', text: '#1d2433', muted: '#667085', primary: '#166ee1' }
export const DARK_PALETTE = { bg: '#14171c', panel: '#1c2027', border: '#2c323c', text: '#e8ebf0', muted: '#98a1b3', primary: '#4d94f5' }
export const DEFAULT_RADIUS = 10

/** Three starting points. The first is the studios' own palette from the design handover. */
export const THEME_PRESETS: { id: string; label: string; theme: AppTheme }[] = [
  { id: 'peach', label: 'Studio peach', theme: {
    bg: '#FFF7F2', panel: '#FFFFFF', border: '#FFE4D4', primary: '#1F4FD1', accent: '#FFA374', text: '#1B1F3B', muted: '#6B7280',
    headingFont: 'Grandstander', bodyFont: 'DM Sans', radius: 14, mode: 'light',
  } },
  { id: 'violet', label: 'Yarn violet', theme: {
    bg: '#F7F5FF', panel: '#FFFFFF', border: '#E4DEFF', primary: '#1F4FD1', accent: '#7C5CFA', text: '#1B1F3B', muted: '#6B7280',
    headingFont: 'Grandstander', bodyFont: 'DM Sans', radius: 14, mode: 'light',
  } },
  { id: 'midnight', label: 'Midnight', theme: {
    primary: '#7C5CFA', accent: '#FFA374', headingFont: 'Poppins', bodyFont: 'Inter', radius: 12, mode: 'dark',
  } },
]

/** A colour typed by hand, cleaned: #rgb / #rrggbb / #rrggbbaa, with or without the #. Anything else is dropped. */
export function cleanHex(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  let s = v.trim().toLowerCase()
  if (/^[0-9a-f]{3}$/.test(s) || /^[0-9a-f]{6}$/.test(s)) s = '#' + s
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + [...s.slice(1)].map((c) => c + c).join('')   // #abc → #aabbcc, which colour pickers need
  return /^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(s) ? s : undefined
}

const choice = (name?: string) => FONT_CHOICES.find((f) => f.id === name || f.family === name)
/** Is this a font we would download (anything but the system default)? Unknown names are allowed: any Google Font family works. */
const isWebFont = (name?: string) => !!name && name.trim() !== '' && name !== 'system'
/** The CSS font-family line for a chosen font, with a sensible fallback behind it. */
export function fontStack(name?: string): string | undefined {
  if (!isWebFont(name)) return undefined
  const c = choice(name)
  const family = c?.family ?? name!.trim()
  const serif = c?.serif ?? /serif|playfair|lora|fraunces|garamond|merriweather/i.test(family)
  return `"${family.replace(/"/g, '')}", ${serif ? 'Georgia, serif' : 'system-ui, sans-serif'}`
}

/** Theme colours that are set: the inline CSS variables the app frame carries. `color` is the app's interface colour (the fallback for primary). */
export function cssVarsFor(theme: AppTheme | undefined, color?: string): Record<string, string> {
  const t = theme ?? {}
  const vars: Record<string, string> = {}
  const primary = cleanHex(t.primary) ?? color
  if (primary) vars['--iface'] = primary
  // Only an explicit primary changes the accent (buttons, links); otherwise the app looks exactly as before.
  if (cleanHex(t.primary)) vars['--accent'] = cleanHex(t.primary)!
  const map: [keyof AppTheme, string][] = [['bg', '--bg'], ['panel', '--panel'], ['border', '--line'], ['text', '--ink'], ['muted', '--mute'], ['accent', '--accent2']]
  for (const [k, v] of map) { const c = cleanHex(t[k]); if (c) vars[v] = c }
  if (typeof t.radius === 'number' && Number.isFinite(t.radius) && t.radius >= 0) {
    const r = Math.min(40, Math.round(t.radius))
    vars['--radius'] = `${r}px`
    vars['--radius-s'] = `${Math.round(r * 0.6)}px`   // buttons and inputs: a little tighter than panels
  }
  const body = fontStack(t.bodyFont), head = fontStack(t.headingFont)
  if (body) vars['--font-body'] = body
  if (head) vars['--font-head'] = head
  return vars
}

/** Class names the frame carries for the theme: the dark-mode choice and the phone layout. */
export function themeClass(theme: AppTheme | undefined): string {
  const t = theme ?? {}
  const out = ['themed']
  if (t.mode === 'dark' || t.mode === 'light') out.push(t.mode)
  if (t.stackOnPhone === false) out.push('nostack')
  return out.join(' ')
}

/**
 * The whole palette the app ends up with in one mode: the defaults for that mode, with the colours the person set on top.
 * (The browser works this out itself through the CSS; this is for previews and tests.)
 */
export function paletteFor(theme: AppTheme | undefined, mode: 'light' | 'dark' = 'light'): typeof LIGHT_PALETTE & { accent?: string } {
  const base = mode === 'dark' ? DARK_PALETTE : LIGHT_PALETTE
  const t = theme ?? {}
  return {
    bg: cleanHex(t.bg) ?? base.bg, panel: cleanHex(t.panel) ?? base.panel, border: cleanHex(t.border) ?? base.border,
    text: cleanHex(t.text) ?? base.text, muted: cleanHex(t.muted) ?? base.muted, primary: cleanHex(t.primary) ?? base.primary,
    accent: cleanHex(t.accent),
  }
}

/** The one Google Fonts stylesheet address for the fonts a theme names, or nothing when it uses the system font. */
export function fontLinkFor(theme: AppTheme | undefined): string | undefined {
  const names = [theme?.headingFont, theme?.bodyFont].filter(isWebFont).map((n) => choice(n)?.family ?? n!.trim())
  const unique = [...new Set(names)].filter((n) => /^[\w\s+-]{1,60}$/.test(n))   // a family name is letters, digits and spaces
  if (!unique.length) return undefined
  const fam = unique.map((n) => 'family=' + encodeURIComponent(n).replace(/%20/g, '+') + ':wght@400;500;600;700').join('&')
  return `https://fonts.googleapis.com/css2?${fam}&display=swap`
}

/** The logo's picture address, if it is one we will show: a web address, a path on this server, or an inline image. */
export function logoSrc(theme: AppTheme | undefined): string | undefined {
  const s = theme?.logo?.trim()
  if (!s || s.length > 4000) return undefined
  return /^(https?:\/\/[^\s"'<>]+|\/[^\s"'<>]*|data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+)$/i.test(s) ? s : undefined
}

/** Is the saved theme empty (nothing to show, nothing to save)? */
export const isEmptyTheme = (t?: AppTheme) => !t || Object.values(t).every((v) => v === undefined)
