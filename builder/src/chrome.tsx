import { iconSrc } from './app-icon-core'
import { IconFace, iconCls, makeIcon } from './AppIcon'
import './css/appswitch.css'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { COLORS, ELEMENT_GROUPS, ICONS, TEMPLATES, buildTemplate } from './elements'
import { getColumns } from './nocodb'
import { cleanHex } from './theme'
import { ThemePanel } from './ThemePanel'
import { BLOCK_LABELS } from './types'
import { appLabel, pageLabel } from './access-core'
import type { AppTheme, Block, BlockType, PortalConfig, TableMeta, Who } from './types'
import { WhoPicker } from './Who'
import './css/theme.css'

function useOutside(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [onClose])
  return ref
}

export function Popover({ onClose, className, children }: { onClose: () => void; className?: string; children: ReactNode }) {
  const ref = useOutside(onClose)
  return <div ref={ref} className={'popover ' + (className ?? '')} onClick={(e) => e.stopPropagation()}>{children}</div>
}

/** Floating "+ Add element" button with Airtable-style grouped menu. */
export function ElementMenu({ onPick }: { onPick: (t: BlockType) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="add-float" onClick={(e) => e.stopPropagation()}>
      {open && (
        <Popover onClose={() => setOpen(false)} className="up">
          {ELEMENT_GROUPS.map((g) => (
            <div key={g.title}>
              <div className="pop-title">{g.title}</div>
              {g.items.map((it) => (
                <button key={it.type} className="pop-item" onClick={() => { onPick(it.type); setOpen(false) }}>
                  <span className="glyph">{it.glyph}</span>
                  <span><b>{BLOCK_LABELS[it.type]}</b><small>{it.desc}</small></span>
                </button>
              ))}
            </div>
          ))}
        </Popover>
      )}
      <button className="primary fab" onClick={() => setOpen(!open)}>+ Add element</button>
    </div>
  )
}

/** "+ Add page" with layout choices that prefill the page from a table. */
export function TemplateMenu({ tables, onPick }: { tables: TableMeta[]; onPick: (name: string, blocks: Block[], portal?: PortalConfig) => void }) {
  const [open, setOpen] = useState(false)
  const [tableId, setTableId] = useState<string>()
  const tid = tableId ?? tables[0]?.id
  return (
    <div className="rel">
      <button className="addpage" onClick={() => setOpen(!open)}>+ Add page</button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down">
          <div className="pop-title">Choose a layout</div>
          {tables.length > 0 && (
            <label className="pop-field">Table
              <select value={tid} onChange={(e) => setTableId(e.target.value)}>
                {tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </label>
          )}
          {TEMPLATES.map((t) => (
            <button key={t.id} className="pop-item" onClick={async () => {
              setOpen(false)
              const cols = tid && t.id !== 'blank' ? await getColumns(tid).catch(() => []) : []
              onPick(t.id === 'blank' ? 'New page' : t.label, buildTemplate(t.id, tid, cols))
            }}>
              <span className="glyph">{t.glyph}</span>
              <span><b>{t.label}</b><small>{t.desc}</small></span>
            </button>
          ))}
          <div className="pop-title">Or your own page</div>
          <button className="pop-item" onClick={() => { setOpen(false); onPick('Portal', [], { source: 'n8n', calls: [] }) }}>
            <span className="glyph">🌐</span>
            <span><b>Portal</b><small>Your own HTML page, from n8n or pasted in</small></span>
          </button>
        </Popover>
      )}
    </div>
  )
}

/**
 * A colour picked freely: the browser's colour chooser plus a box for the hex code. While typing, the text is passed on as it
 * is; leaving the box tidies it (or clears it when it is not a colour). `fallback` is what the chooser shows when nothing is set.
 */
export function HexInput({ value, onChange, fallback = '#2563eb', placeholder = '#hex' }: { value?: string; onChange: (v?: string) => void; fallback?: string; placeholder?: string }) {
  const hex = cleanHex(value) ?? cleanHex(fallback) ?? '#2563eb'
  const bad = !!value && !cleanHex(value)
  return (
    <span className="hexin">
      <input type="color" value={hex.slice(0, 7)} onChange={(e) => onChange(e.target.value)} />
      <input className={bad ? 'bad' : ''} value={value ?? ''} placeholder={placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value || undefined)} onBlur={() => { if (value === undefined) return; const c = cleanHex(value); if (c !== value) onChange(c) }} />
    </span>
  )
}

/** Icon tile that opens a small colour + icon chooser, with a door to the app's full theme. */
export function IdentityPicker({ color, icon, image, plain, idleMinutes, theme, onChange, onTheme }: {
  color: string; icon: string; image?: string; plain?: boolean; idleMinutes?: number; theme?: AppTheme
  onChange: (p: { color?: string; icon?: string; iconImage?: string; iconPlain?: boolean; idleMinutes?: number }) => void
  onTheme?: (t?: AppTheme) => void   // set: a "Theme…" button opens the theme panel
}) {
  const [open, setOpen] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)
  const look = { icon, iconImage: image, iconPlain: plain }, hasPic = !!iconSrc(look)
  const [bad, setBad] = useState(''), pick = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState<string>()   // the hex box while someone is typing in it
  return (
    <div className="rel">
      <button className={iconCls(look, 'big')} style={{ background: hasPic && plain ? undefined : color }} title="Change colour and icon" onClick={() => { setOpen(!open); setThemeOpen(false); setBad('') }}><IconFace layout={look} /></button>
      {themeOpen && onTheme && <ThemePanel theme={theme} onChange={onTheme} onClose={() => setThemeOpen(false)} />}
      {open && (
        <Popover onClose={() => setOpen(false)} className="down">
          <div className="pop-title">Colour</div>
          <div className="swatches">
            {COLORS.map((c) => <button key={c} className={'swatch' + (c === color ? ' on' : '')} style={{ background: c }} onClick={() => onChange({ color: c })} aria-label={c} />)}
          </div>
          <div className="idpick-color">
            <input type="color" value={cleanHex(color)?.slice(0, 7) ?? '#166ee1'} aria-label="Any colour" onChange={(e) => { setTyped(undefined); onChange({ color: e.target.value }) }} />
            <input value={typed ?? color} aria-label="Colour as hex" spellCheck={false} placeholder="#hex"
              onChange={(e) => { setTyped(e.target.value); const c = cleanHex(e.target.value); if (c) onChange({ color: c }) }}
              onBlur={() => setTyped(undefined)} />
          </div>
          {onTheme && <button type="button" className="idpick-theme" onClick={() => { setOpen(false); setThemeOpen(true) }}>🎨 Theme… {theme && Object.keys(theme).length ? '(on)' : ''}</button>}
          <div className="pop-title">Icon</div>
          <div className="swatches">
            {ICONS.map((i) => <button key={i} className={'emoji' + (i === icon && !hasPic ? ' on' : '')} onClick={() => onChange({ icon: i, iconImage: undefined, iconPlain: undefined })}>{i}</button>)}
          </div>
          <div className="idpick-pic">
            <button type="button" onClick={() => pick.current?.click()}>{hasPic ? 'Change picture…' : '🖼 Use a PNG…'}</button>
            {hasPic && <button type="button" onClick={() => onChange({ iconImage: undefined, iconPlain: undefined })}>Use emoji</button>}
            <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Picture for the icon" onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = ''
              if (!f) return
              try { setBad(''); onChange({ iconImage: await makeIcon(f) }) } catch (x) { setBad((x as Error).message) }
            }} />
          </div>
          {bad && <div className="idpick-bad" role="alert">{bad}</div>}
          {hasPic && <label className="check pop-check"><input type="checkbox" checked={!plain} onChange={(e) => onChange({ iconPlain: e.target.checked ? undefined : true })} />Colour behind it</label>}
          <div className="pop-title">When nobody is using it</div>
          <select className="idle-select" value={idleMinutes ?? 5} aria-label="Time out after" onChange={(e) => onChange({ idleMinutes: +e.target.value === 5 ? undefined : +e.target.value })}>
            <option value={5}>Time out after 5 minutes (recommended)</option>
            <option value={15}>Time out after 15 minutes</option>
            <option value={60}>Time out after 1 hour</option>
            <option value={0}>Never (a wall display)</option>
          </select>
          <small className="hint pad-s">A screen left alone stops checking for updates and shows “click to bring it back”, which saves your database and server.</small>
        </Popover>
      )}
    </div>
  )
}

/** "Who can see this page" control shown next to the page title in the builder. No list = everyone who can open the app. */
export function AccessMenu({ roles, onChange }: { roles?: Who[]; onChange: (r?: Who[]) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rel">
      <button className="accessbtn" onClick={(e) => { e.stopPropagation(); setOpen(!open) }} title="Who can see this page">{pageLabel(roles)}</button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down right wide">
          <div className="pop-title">Who can see this page</div>
          <label className="check pop-check"><input type="radio" name="page-who" checked={!roles} onChange={() => onChange(undefined)} />Everyone who can open the app</label>
          <label className="check pop-check"><input type="radio" name="page-who" checked={!!roles} onChange={() => onChange(roles ?? [])} />Only some people</label>
          {roles && <WhoPicker value={roles} onChange={onChange} />}
          {roles && roles.length === 0 && <small className="hint pad-s">Nobody is ticked, so only admins can see this page.</small>}
          <small className="hint pad-s">Admins always see every page. Named people get in whatever their role. Takes effect when you publish.</small>
        </Popover>
      )}
    </div>
  )
}

/** "Who can open this app" control in the builder's top bar. No list = the apps each person was given in Settings → People. */
export function AppAccessMenu({ access, onChange }: { access?: Who[]; onChange: (a?: Who[]) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rel">
      <button className="accessbtn solid" onClick={() => setOpen(!open)} title="Who can open this app">{appLabel(access)}</button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down right wide">
          <div className="pop-title">Who can open this app</div>
          <label className="check pop-check"><input type="radio" name="app-who" checked={!access} onChange={() => onChange(undefined)} />Whoever I give it to in Settings → People</label>
          <label className="check pop-check"><input type="radio" name="app-who" checked={!!access} onChange={() => onChange(access ?? [])} />Only the people and roles I pick here</label>
          {access && <WhoPicker value={access} onChange={onChange} />}
          {access && access.length === 0 && <small className="hint pad-s">Nobody is ticked, so only admins can open this app.</small>}
          <small className="hint pad-s">{access ? 'For this app the list above decides, even for people who were given all apps in Settings.' : 'Each person’s apps are set in Settings → People.'} Admins can always open it. Takes effect when you publish.</small>
        </Popover>
      )}
    </div>
  )
}
