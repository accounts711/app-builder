import { HexInput, Popover } from './chrome'
import { FONT_CHOICES, isEmptyTheme, logoSrc, paletteFor, THEME_PRESETS } from './theme'
import type { AppTheme } from './types'
import './css/theme.css'

const COLOR_FIELDS: { key: keyof AppTheme; label: string; hint: string }[] = [
  { key: 'bg', label: 'Background', hint: 'behind everything' },
  { key: 'panel', label: 'Panels', hint: 'elements, side bar, popups' },
  { key: 'border', label: 'Borders', hint: 'lines around panels' },
  { key: 'primary', label: 'Primary', hint: 'buttons, links, the chosen page' },
  { key: 'accent', label: 'Accent', hint: 'a second highlight colour' },
  { key: 'text', label: 'Text', hint: '' },
  { key: 'muted', label: 'Quiet text', hint: 'captions and hints' },
]

/** The app's own look: colours, fonts, corners, logo, dark mode and the phone layout. Changes show on the canvas straight away. */
export function ThemePanel({ theme, onChange, onClose }: { theme?: AppTheme; onChange: (t?: AppTheme) => void; onClose: () => void }) {
  const t = theme ?? {}
  const set = (p: Partial<AppTheme>) => {
    const next: AppTheme = { ...t, ...p }
    for (const k of Object.keys(next) as (keyof AppTheme)[]) if (next[k] === undefined || next[k] === '') delete next[k]
    onChange(isEmptyTheme(next) ? undefined : next)
  }
  const light = paletteFor(t, t.mode === 'dark' ? 'dark' : 'light')
  const fontSel = (key: 'headingFont' | 'bodyFont', label: string) => (
    <label>{label}
      <select value={FONT_CHOICES.some((f) => f.id === t[key]) ? t[key] : t[key] ? '__custom' : 'system'} onChange={(e) => set({ [key]: e.target.value === 'system' ? undefined : e.target.value === '__custom' ? t[key] : e.target.value })}>
        {FONT_CHOICES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        {t[key] && !FONT_CHOICES.some((f) => f.id === t[key]) && <option value="__custom">{t[key]} (custom)</option>}
      </select>
    </label>
  )
  const logo = logoSrc(t)

  return (
    <Popover onClose={onClose} className="down theme-pop">
      <div className="pop-title">Start from a look</div>
      <div className="presets">
        {THEME_PRESETS.map((p) => {
          const pal = paletteFor(p.theme, p.theme.mode === 'dark' ? 'dark' : 'light')
          return (
            <button key={p.id} type="button" className="preset" title={`Use the “${p.label}” colours and fonts`} onClick={() => onChange({ ...p.theme, stackOnPhone: t.stackOnPhone, logo: t.logo })}>
              <span className="dots"><i style={{ background: pal.bg }} /><i style={{ background: pal.primary }} /><i style={{ background: pal.accent ?? pal.border }} /><i style={{ background: pal.text }} /></span>
              {p.label}
            </button>
          )
        })}
      </div>

      <div className="pop-title">Colours</div>
      <div className="tp-grid">
        {COLOR_FIELDS.map((f) => (
          <label key={f.key} title={f.hint}>{f.label}
            <HexInput value={t[f.key] as string | undefined} fallback={f.key === 'accent' ? light.primary : (light as unknown as Record<string, string>)[f.key]} onChange={(v) => set({ [f.key]: v })} />
          </label>
        ))}
      </div>
      <small className="hint pad-s">Leave a colour empty to keep the usual one. Primary replaces the interface colour from the icon menu.</small>

      <div className="pop-title">Fonts and shape</div>
      <div className="tp-grid">
        {fontSel('headingFont', 'Headings and big numbers')}
        {fontSel('bodyFont', 'Everything else')}
        <label>Corner radius (px)
          <input type="number" min={0} max={40} step={1} value={t.radius ?? ''} placeholder="10" onChange={(e) => set({ radius: e.target.value === '' ? undefined : Math.max(0, Math.min(40, Math.round(+e.target.value))) })} />
        </label>
        <label>Dark mode
          <select value={t.mode ?? 'auto'} onChange={(e) => set({ mode: e.target.value === 'auto' ? undefined : (e.target.value as AppTheme['mode']) })}>
            <option value="auto">Follow the device</option>
            <option value="light">Always light</option>
            <option value="dark">Always dark</option>
          </select>
        </label>
      </div>
      <small className="hint pad-s">Fonts are loaded from Google Fonts when the app opens. In dark mode the usual colours flip; any colour you set above is used as it is.</small>

      <div className="pop-title">Logo</div>
      <label className="pop-field">Picture address (https://…)
        <span className="tp-logo">
          <input value={t.logo ?? ''} placeholder="https://example.com/logo.png" onChange={(e) => set({ logo: e.target.value || undefined })} />
          {logo && <img src={logo} alt="" />}
        </span>
      </label>
      {t.logo && !logo && <small className="hint pad-s">That does not look like a picture address, so no logo is shown.</small>}

      <div className="tp-row">
        <label className="check"><input type="checkbox" checked={t.stackOnPhone !== false} onChange={(e) => set({ stackOnPhone: e.target.checked ? undefined : false })} />Stack elements on phones</label>
      </div>
      <small className="hint pad-s">On narrow screens every element takes the full width, one under the other. Untick to keep the designed widths.</small>

      <div className="tp-foot">
        <button type="button" onClick={() => onChange(undefined)} disabled={isEmptyTheme(theme)}>Reset to default</button>
        <button type="button" className="primary" onClick={onClose}>Done</button>
      </div>
    </Popover>
  )
}
