// An app's theme: which CSS variables it sets, the dark palette, and the Google Fonts link. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cssVarsFor, fontLinkFor, fontStack, paletteFor, themeClass, cleanHex, FONT_CHOICES, THEME_PRESETS, LIGHT_PALETTE, DARK_PALETTE, isEmptyTheme } from '../src/theme.ts'

test('no theme: only the interface colour is set, so older apps look exactly as before', () => {
  assert.deepEqual(cssVarsFor(undefined, '#166ee1'), { '--iface': '#166ee1' })
  assert.deepEqual(cssVarsFor({}, '#e8590c'), { '--iface': '#e8590c' })
  assert.deepEqual(cssVarsFor(undefined), {})
  assert.equal(themeClass(undefined), 'themed')
  assert.equal(isEmptyTheme(undefined), true); assert.equal(isEmptyTheme({ bg: undefined }), true); assert.equal(isEmptyTheme({ bg: '#fff' }), false)
})

test('theme colours become CSS variables; the primary colour wins over the interface colour', () => {
  const peach = THEME_PRESETS[0].theme
  const v = cssVarsFor(peach, '#166ee1')
  assert.equal(v['--bg'], '#fff7f2'); assert.equal(v['--panel'], '#ffffff'); assert.equal(v['--line'], '#ffe4d4')
  assert.equal(v['--iface'], '#1f4fd1'); assert.equal(v['--accent'], '#1f4fd1'); assert.equal(v['--accent2'], '#ffa374')
  assert.equal(v['--ink'], '#1b1f3b'); assert.equal(v['--mute'], '#6b7280')
  assert.equal(v['--radius'], '14px'); assert.equal(v['--radius-s'], '8px')
  assert.equal(v['--font-head'], '"Grandstander", system-ui, sans-serif')
  assert.equal(v['--font-body'], '"DM Sans", system-ui, sans-serif')
  // rubbish colours are ignored rather than breaking the page
  assert.deepEqual(cssVarsFor({ bg: 'red; } body { display:none', panel: 'fff', radius: -3 }), { '--panel': '#ffffff' })
  assert.equal(cleanHex('ABC'), '#aabbcc'); assert.equal(cleanHex('#AABBCCDD'), '#aabbccdd'); assert.equal(cleanHex('url(x)'), undefined)
})

test('dark mode: the defaults flip, but colours the person set are used as given', () => {
  assert.deepEqual(paletteFor(undefined, 'light'), { ...LIGHT_PALETTE, accent: undefined })
  assert.deepEqual(paletteFor(undefined, 'dark'), { ...DARK_PALETTE, accent: undefined })
  const p = paletteFor({ primary: '#7C5CFA', bg: '#101010' }, 'dark')
  assert.equal(p.primary, '#7c5cfa'); assert.equal(p.bg, '#101010'); assert.equal(p.panel, DARK_PALETTE.panel)
  assert.equal(themeClass({ mode: 'dark' }), 'themed dark')
  assert.equal(themeClass({ mode: 'light', stackOnPhone: false }), 'themed light nostack')
  assert.equal(themeClass({ mode: 'auto' }), 'themed') // auto follows the device, like before
})

test('fonts: one Google Fonts link for the fonts named, none for the system font', () => {
  assert.equal(fontLinkFor(undefined), undefined)
  assert.equal(fontLinkFor({ headingFont: 'system' }), undefined)
  assert.equal(fontLinkFor({ headingFont: 'Grandstander', bodyFont: 'DM Sans' }),
    'https://fonts.googleapis.com/css2?family=Grandstander:wght@400;500;600;700&family=DM+Sans:wght@400;500;600;700&display=swap')
  assert.equal(fontLinkFor({ headingFont: 'Inter', bodyFont: 'Inter' }), 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap')
  assert.equal(fontLinkFor({ bodyFont: 'Evil"><script>' }), undefined) // not a font name
  assert.equal(fontStack('Lora'), '"Lora", Georgia, serif')
  assert.equal(fontStack('system'), undefined)
  assert.equal(FONT_CHOICES[0].id, 'system'); assert.ok(FONT_CHOICES.length >= 14)
  assert.ok(FONT_CHOICES.every((f) => f.id === 'system' || f.family))
})
