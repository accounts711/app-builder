import type { CSSProperties } from 'react'

/** The picture choices for a badge: simple line drawings on a 24 x 24 grid. */
export const BADGE_ICONS: Record<string, { label: string; d: string }> = {
  check: { label: 'Tick', d: 'M5 12.5l4.5 4.5L19 7.5' },
  star: { label: 'Star', d: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z' },
  flag: { label: 'Flag', d: 'M5 21V4M5 4h11l-2 4 2 4H5' },
  heart: { label: 'Heart', d: 'M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z' },
  bell: { label: 'Bell', d: 'M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4' },
  clock: { label: 'Clock', d: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  alert: { label: 'Warning', d: 'M12 9v4M12 16.5v.5M10.3 4l-8 14a2 2 0 001.7 3h16a2 2 0 001.7-3l-8-14a2 2 0 00-3.4 0z' },
  dollar: { label: 'Money', d: 'M12 3v18M16.5 7.5C15.5 6.5 14 6 12 6c-2.4 0-4 1-4 2.8 0 4.2 8.2 2 8.2 6.400 0 1.800-1.800 2.800-4 2.800-1.800 0-3.300-.600-4.300-1.700' },
  truck: { label: 'Delivery', d: 'M2 6h12v10H2zM14 9h4l3 3v4h-7M8.500 18a1.500 1.500 0 11-3 0 1.500 1.500 0 013 0zM18.500 18a1.500 1.500 0 11-3 0 1.500 1.500 0 013 0z' },
  user: { label: 'Person', d: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0' },
  box: { label: 'Parcel', d: 'M3 7.500L12 3l9 4.500v9L12 21l-9-4.500zM3 7.500l9 4.500 9-4.500M12 12v9' },
  mail: { label: 'Email', d: 'M3 6h18v12H3zM3 7l9 7 9-7' },
  phone: { label: 'Phone', d: 'M6 3h4l2 5-2.500 1.500a11 11 0 005 5L16 12l5 2v4a2 2 0 01-2 2A16 16 0 013 5a2 2 0 012-2z' },
  lock: { label: 'Lock', d: 'M5 11h14v10H5zM8 11V8a4 4 0 018 0v3' },
  tag: { label: 'Tag', d: 'M3 12V4h8l10 10-8 8zM7.500 8.500h.01' },
  bolt: { label: 'Bolt', d: 'M13 2L4 14h7l-1 8 9-12h-7z' },
  camera: { label: 'Camera', d: 'M3 8h4l2-3h6l2 3h4v12H3zM12 17a3.500 3.500 0 100-7 3.500 3.500 0 000 7z' },
  flame: { label: 'Fire', d: 'M12 3s5 4 5 9a5 5 0 01-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3 1-5 1-8z' },
  calendar: { label: 'Calendar', d: 'M4 6h16v15H4zM4 10h16M8 3v4M16 3v4' },
  note: { label: 'Note', d: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3' },
}
export const BADGE_ICON_KEYS = Object.keys(BADGE_ICONS)

/** Just the drawing. Colour comes from the surrounding text colour. */
export function BadgeGlyph({ icon, size = 14 }: { icon: string; size?: number }) {
  const d = (BADGE_ICONS[icon] ?? BADGE_ICONS.star).d
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

/** A round badge: filled with its colour when `on`, a hollow outline when not. A custom emoji is shown in full colour when on and greyed out when off. */
export function Badge({ icon, emoji, label, color, on, size = 22, showLabel }: { icon: string; emoji?: string; label: string; color?: string; on: boolean; size?: number; showLabel?: boolean }) {
  const c = color || '#2563eb'
  const custom = !!emoji
  const style: CSSProperties = { width: size, height: size, ...(on ? (custom ? { background: `color-mix(in srgb, ${c} 20%, var(--panel))`, borderColor: c } : { background: c, borderColor: c }) : {}) }
  return (
    <span className={'rv-badge' + (on ? ' on' : '') + (showLabel ? ' lab' : '') + (custom ? ' emo' : '')} title={`${label}: ${on ? 'yes' : 'no'}`} role="img" aria-label={`${label}: ${on ? 'yes' : 'no'}`}>
      <span className="rv-dot" style={style}>
        {custom ? <span className="rv-emoji" style={{ fontSize: Math.round(size * 0.62) }} aria-hidden="true">{emoji}</span> : <BadgeGlyph icon={icon} size={Math.round(size * 0.6)} />}
      </span>
      {showLabel && <span className="rv-blabel">{label}</span>}
    </span>
  )
}
