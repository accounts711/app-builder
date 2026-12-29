// "Chart over time": sales (or anything else) from several tables, by day, week or month, with the period before or last
// year to compare. The maths is in timechart-core.ts (buildChart); this file loads the rows, keeps them live, and draws the
// model like the approved mockup's staff card: headline, summary, quick controls, a legend in words, an SVG chart with one
// tooltip per period (mouse and keyboard), small multiples, "Show as table", notes and "Based on…".
import { Dropdown } from './Dropdown'
import { Loading, Skeleton } from './Loading'
import { drillReady } from './drill-core'
import type { DrillAt } from './drill-core'
import { DrillPanel } from './DrillPanel'
import { heightPx } from './height-core'
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import './css/charts.css'
import { startLive } from './live'
import { LiveScopeCtx } from './page-ctx'
import { axisText, allowedView, buildChart, cleanFieldMap, lineFilter, parseYMD, darkColor, drawnCmps, fitPeriod, fmtVal, gapAreas, goodWhenOf, isDiff, ownScales, RANGE_OPTIONS, ymd, niceTicks, pairScales, periodOptions, pointLabel, rangeOf, tcConfig, tooltipOf, unitFor, withScopeDate, yMaxFor, yMinFor } from './timechart-core'
import type { ChartModel, FieldMap, TcCompareStyle, TcFull, TcLine, TcPeriod, TcCompare, TcOrder, TcRange, TimeChartConfig, ViewerState } from './timechart-core'
import { ChartsCtx, FieldMapCtx } from './timechart-ctx'
import { changed, readView, shortNamesOf, viewKey, writeView } from './chart-view-core'
import type { SavedView } from './chart-view-core'
import { EditCtx } from './editing'
import { NavCtx } from './navctx'
import { bandRange, deltaWindows, scopeSel, windowOf } from './daterange-core'
import { DateRangeCtx } from './daterange-ctx'
import { getTableTitle } from './nocodb'
import { firstDay, forgetTc, isAbort, loadSource, peekSource, publishTc, sourceSignature, sourceSpec, windowCovers } from './timechart-data'
import type { TcSourceLoad, TcSourceSpec } from './timechart-data'
import { TapCard } from './TapCard'
import { useTouch } from './touch'
import type { Block, NcRecord } from './types'

export { useTcState } from './timechart-data'
export type { TcBlockState } from './timechart-data'

const LIVE_GAP_MS = 20000           // a table is read again at most once every 20 s for live updates (old data stays on screen)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const chg = (dir: number) => (dir > 0 ? 'up' : dir < 0 ? 'down' : '')
const fmtN = (n: number) => n.toLocaleString('en-GB')

// ---------------------------------------------------------------- small hooks
/** The time, moved on every minute (and when the tab comes back), so rolling ranges and "so far" stay right with no reload. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const tick = () => { setNow(Date.now()); t = setTimeout(tick, 60000 - (Date.now() % 60000) + 50) }
    t = setTimeout(tick, 60000 - (Date.now() % 60000) + 50)
    const vis = () => { if (!document.hidden) setNow(Date.now()) }
    document.addEventListener('visibilitychange', vis)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis) }
  }, [])
  return now
}
/** The width the chart has to draw in. */
function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { const nw = el.clientWidth; if (nw > 0) setW((old) => (Math.abs(old - nw) > 2 ? nw : old)) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}
/** The names of a chart's tables that aren't in "Matching fields" (the map has the others). */
function useNames(cfg: TimeChartConfig, fm: FieldMap): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({})
  const missing = cfg.measures ? cfg.sources.filter((s) => !fm.tables.some((t) => t.tableId === s.tableId && (t.connectionId ?? '') === (s.connectionId ?? ''))) : []
  const key = JSON.stringify(missing.map((s) => [s.id, s.connectionId, s.tableId]))
  useEffect(() => {
    let on = true
    for (const s of missing) getTableTitle(s.tableId, s.connectionId).then((t) => { if (on && t) setNames((n) => (n[s.id] === t ? n : { ...n, [s.id]: t })) }).catch(() => {})
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return names
}
function isDarkColor(c: string): boolean {
  let r = 255, g = 255, b = 255
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c)
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(c)
  if (hex) { const h = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1]; r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16) }
  else if (rgb) { r = +rgb[1]; g = +rgb[2]; b = +rgb[3] }
  else return false
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.45
}
/** Is the panel behind the chart dark (the app's dark mode, or a dark theme)? Department colours then use their brighter shade. */
function usePanelDark(ref: RefObject<HTMLElement | null>): boolean {
  const [dark, setDark] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => setDark(isDarkColor(getComputedStyle(el).getPropertyValue('--panel').trim()))
    check()
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : undefined
    mq?.addEventListener?.('change', check)
    const themed = el.closest('.themed')
    const mo = themed && typeof MutationObserver !== 'undefined' ? new MutationObserver(check) : undefined
    if (themed) mo?.observe(themed, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => { mq?.removeEventListener?.('change', check); mo?.disconnect() }
  }, [ref])
  return dark
}

// ---------------------------------------------------------------- drawing helpers
type SampleStyle = 'solid' | TcCompareStyle | 'part' | 'none'
/** A small drawn sample of a line style (or a bar swatch). */
function Sample({ style, color, bars }: { style: SampleStyle; color: string; bars: boolean }) {
  if (style === 'none') return null
  if (bars) {
    const op = style === 'solid' ? 1 : style === 'faded' ? 0.35 : style === 'part' ? 0.45 : 0.2
    const dash = style === 'dashed' ? '3 2' : style === 'dotted' || style === 'part' ? '1 2' : undefined
    const stroke = style === 'solid' || style === 'faded' ? 'none' : color
    return <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" rx="2" fill={color} fillOpacity={op} stroke={stroke} strokeWidth="1.4" strokeDasharray={dash} /></svg>
  }
  return (
    <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
      <line x1="2" y1="5" x2={style === 'part' ? 19 : 26} y2="5" className={'ln' + (style === 'solid' ? '' : ' ' + style)} stroke={color} />
      {style === 'part' && <circle cx="23" cy="5" r="3" fill="var(--panel)" stroke={color} strokeWidth="1.6" />}
    </svg>
  )
}
function pathD(vals: (number | null)[], X: (i: number) => number, Y: (v: number) => number, from: number, to: number) {
  let d = '', pen = false
  for (let i = from; i <= to; i++) { const v = vals[i]; if (v == null) { pen = false; continue } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); pen = true }
  return d
}
const lineOf = (model: ChartModel, k: string) => model.lines.find((L) => L.key === k)

interface Hl { sp: string | null; kind: string | null }
interface Stop { key: string; i: number }
interface SvgProps {
  model: ChartModel; keys: string[]; W: number; small: boolean; view: { focus: string; focusOnly: boolean }; yTop: number; yBot: number
  title: string; panel: string; dark: boolean; hl: Hl | null; stop: Stop | null; ring: Stop | null; guideX: number | null
  /** The chart height set in the panel ("Chart height"); small charts are half of it. Undefined = automatic. */
  fixedH?: number
  /** The dates picked with the page's arrows, shaded. */
  band?: { start: number; end: number }
}
/** The SVG chart for one panel: every visible line overlapping, or one line of the small multiples. */
const ChartSvg = memo(function ChartSvg({ model, keys, W, small, view, yTop, yBot, title, panel, dark, hl, stop, ring, guideX, fixedH, band: picked }: SvgProps) {
  const col = (c: string) => (dark ? darkColor(c) : c)
  const type = model.type, n = model.slots.length, cm = drawnCmps(model), cfg = model.cfg, diff = isDiff(model.showAs)
  const Ls = keys.map((k) => lineOf(model, k)).filter((L): L is TcLine => !!L && !(L.isTotal && type !== 'line'))
  const multi = model.lines.length > 1, named = type === 'line' && !small && multi && W >= 560, short = type === 'line' && !small && multi && !named && W >= 300
  // end labels: the name and the last value ("so far" when that period isn't over); a narrow chart uses the first word of the name
  // (a line drawn as a rolling average is labelled with that average, at the last finished period it has)
  const lineOfL = (L: TcLine) => L.roll ?? L.cur
  const lastIdx = (L: TcLine) => { const v = lineOfL(L); for (let i = n - 1; i >= 0; i--) if (v[i] != null) return i; return -1 }
  const endName = (L: TcLine) => (named ? L.name + ' ' : short ? L.name.split(' ')[0] + ' ' : '')
  const soFar = (i: number) => (i >= 0 && i === model.partialIdx && model.showAs !== 'share' && cfg.partial === 'mark' ? ' so far' : '')
  const endText = (L: TcLine) => { const i = lastIdx(L), u = unitFor(model, L), v = i < 0 ? 0 : lineOfL(L)[i] ?? 0; return endName(L) + (u.ratio && !diff ? fmtVal(v, u) : axisText(model, v, u)) + soFar(i) }
  const endW = named || short ? Math.min(named ? 190 : 130, Math.max(0, ...Ls.map((L) => endText(L).length)) * 6.6 + 20) : (small ? 46 : 58) + (Ls.some((L) => soFar(lastIdx(L))) ? 40 : 0)
  const H = fixedH ? (small ? Math.max(120, Math.round(fixedH / 2)) : fixedH) : small ? 170 : Math.round(Math.min(340, Math.max(240, W * 0.34)))
  // two scales: the right-hand one sits between the drawing and the names of the lines, and each has its name above it
  const ax = small ? null : model.axes, axW = ax ? 46 : 0, noEnds = (!!ax && W < 520) || (short && W < 420 && Ls.length > 2)       // narrow: the legend has the names
  const pd = cfg.pointDelta?.labels, tagged = !!pd && pd !== 'none' && Ls.some((L) => L.deltas?.some(Boolean))
  const m = { l: small ? 42 : 50, r: (type === 'line' && !noEnds ? endW : 10) + axW, t: (tagged ? 26 : 14) + (ax ? 18 : 0), b: 26 }
  const pw = Math.max(40, W - m.l - m.r), ph = H - m.t - m.b
  // the scale starts at 0, or below it when something drawn is negative (refunds); bars grow from the 0 line
  const ticks = ax ? model.yTicks : niceTicks(yTop, model.integer, yBot), rt = ax ? niceTicks(ax.right.yMax, ax.right.integer, ax.right.yMin) : []
  const scales = pairScales(ticks, ax ? rt : ticks), { lo, top } = scales[0]
  const Y = (v: number) => m.t + ph - ((v - lo) / (top - lo)) * ph, band = pw / Math.max(1, n)
  const YR = (v: number) => m.t + ph - ((v - scales[1].lo) / (scales[1].top - scales[1].lo)) * ph
  const yOf = (L: TcLine) => (ax && L.right ? YR : Y), uOf = (L: TcLine) => unitFor(model, L)
  const X = type === 'line' ? (i: number) => (n === 1 ? m.l + pw / 2 : m.l + (i * pw) / (n - 1)) : (i: number) => m.l + band * (i + 0.5)
  const pIdx = cfg.partial === 'mark' ? model.partialIdx : -1, cIdx = cfg.partial !== 'normal' ? model.clippedIdx : -1, eIdx = cfg.partial !== 'normal' ? model.clippedEnd : -1
  const hasFocus = !!view.focus && Ls.length > 1 && Ls.some((L) => L.name === view.focus)
  const on = (L: TcLine) => (hasFocus && L.name === view.focus ? ' on' : '') + (L.isTotal ? ' tot' : '')
  const cmpOn = (L: TcLine) => !view.focusOnly || L.name === view.focus
  const hc = (sp: string, kind: string) => (hl && (hl.sp == null || hl.sp === sp) && (hl.kind == null || hl.kind === kind) ? ' hl' : '')

  // the picked dates: a shaded band, exact to the day also where a point is a whole week or month
  const slotW = type === 'line' ? (n > 1 ? pw / (n - 1) : pw) : band, xAt = (t: number) => {
    const i = model.slots.findIndex((s) => t < s.end), s = model.slots[i < 0 ? n - 1 : i], f = i < 0 ? 1 : Math.max(0, (t - s.start) / (s.end - s.start))
    return Math.max(m.l, Math.min(m.l + pw, X(i < 0 ? n - 1 : i) + (f - 0.5) * slotW))
  }
  const shade = picked && n > 0 && !model.cats && picked.start < model.slots[n - 1].end ? { x: xAt(picked.start), w: Math.max(3, xAt(picked.end) - xAt(picked.start)) } : undefined
  const grid: ReactNode[] = [], body: ReactNode[] = [], pts: ReactNode[] = [], ends: ReactNode[] = []
  ticks.forEach((v, k) => {
    grid.push(<line key={'g' + k} className={v ? 'g' : diff ? 'g0 zero' : 'g0'} x1={m.l} x2={W - m.r} y1={Y(v).toFixed(1)} y2={Y(v).toFixed(1)} />)
    grid.push(<text key={'gt' + k} x={m.l - 7} y={(Y(v) + 4).toFixed(1)} textAnchor="end">{axisText(model, v, ax ? ax.left.unit : small && Ls[0] ? uOf(Ls[0]) : model.unit)}</text>)
  })
  if (ax) {
    const x = W - m.r, ty = m.t - (tagged ? 26 : 14)
    rt.forEach((v, k) => grid.push(<g key={'r' + k}><line className="tick" x1={x} x2={x + 4} y1={YR(v).toFixed(1)} y2={YR(v).toFixed(1)} /><text x={x + 7} y={(YR(v) + 4).toFixed(1)}>{axisText(model, v, ax.right.unit)}</text></g>))
    const dot = (a: typeof ax.left) => a.color && <tspan style={{ fill: col(a.color) }}>● </tspan>
    const cut = (s: string) => { const max = Math.max(8, Math.floor((W / 2 - 24) / 6.4)); return s.length > max ? s.slice(0, max - 1) + '…' : s }
    const rTitle = cut(ax.right.title), rx = Math.min(W - 2, Math.max(x + axW, W / 2 + rTitle.length * 6.4 + 12))
    grid.push(<g key="axt" className="axt">
      <text x={2} y={ty}>{dot(ax.left)}{cut(ax.left.title)}</text>
      <text x={rx} y={ty} textAnchor="end">{dot(ax.right)}{rTitle}</text>
    </g>)
  }
  const lw = Math.max(0, ...model.labels.map((l) => l.length)) * 6.4 + 14, maxL = Math.max(2, Math.floor(pw / lw)), step = Math.ceil(n / maxL)
  for (let i = 0; i < n; i += step) grid.push(<text key={'x' + i} x={X(i).toFixed(1)} y={H - 7} textAnchor="middle">{model.labels[i]}</text>)

  // targets: a line right across at its value, named at the left, just above it. Neutral ink, so it is never taken for a line of data
  const marks: ReactNode[] = []
  if (type !== 'table') for (const [j, t] of model.targets.entries()) {
    if (t.line !== undefined && !Ls.some((L) => L.key === t.line)) continue
    const y = (ax && t.right ? YR : Y)(t.value), tl = t.text.length > Math.floor(pw / 6.6) ? t.text.slice(0, Math.max(3, Math.floor(pw / 6.6) - 1)) + '…' : t.text
    marks.push(<g key={'t' + j} className="tgt">
      <line className={'tgl ' + t.style} x1={m.l} x2={W - m.r} y1={y.toFixed(1)} y2={y.toFixed(1)} style={t.color ? { stroke: col(t.color) } : undefined} />
      <text x={m.l + 4} y={(y - 5 < m.t ? y + 13 : y - 5).toFixed(1)}>{tl}</text>
    </g>)
  }

  // the points: one Tab stop per chart (the point last reached with the arrow keys, else the latest point of the focused or
  // first line); the arrow keys move between them
  const hasPt = (L: TcLine, i: number) => (type === 'stacked' ? !!L.cur[i] : L.cur[i] != null)
  const ptList: Stop[] = []
  for (const L of Ls) for (let i = 0; i < n; i++) if (hasPt(L, i)) ptList.push({ key: L.key, i })
  let tab: Stop | null = stop && ptList.some((p) => p.key === stop.key && p.i === stop.i) ? stop : null
  if (!tab) {
    const fk = Ls.find((L) => L.name === view.focus)?.key ?? Ls[0]?.key
    const mine = ptList.filter((p) => p.key === fk)
    tab = mine.length ? mine[mine.length - 1] : ptList[0] ?? null
  }
  const pos = new Map<string, { cx: number; cy: number } | { x: number; y: number; w: number; h: number }>()
  // "▲ 12%" at a point: the last finished one of each line, or every one where they fit; one that would cover another is left out
  // (the box under the pointer always has it)
  const tags: ReactNode[] = [], taken: { x0: number; x1: number; y: number }[] = []
  const tag = (L: TcLine, at: (i: number) => { x: number; y: number } | undefined) => {
    if (!tagged || !L.deltas) return
    const have = L.deltas.map((d, i) => (d && L.cur[i] != null ? i : -1)).filter((i) => i >= 0), wanted = pd === 'all' ? [...have].reverse() : have.slice(-1)
    for (const i of wanted) {
      const p = at(i), d = L.deltas[i]
      if (!p || !d) continue
      const half = d.text.length * 3.3 + 3, x = Math.max(m.l + half, Math.min(W - m.r - half, p.x)), free = (y: number) => y > 10 && y < m.t + ph + 8 && !taken.some((t) => Math.abs(t.y - y) < 12 && x - half < t.x1 && x + half > t.x0)
      const y = [p.y - 9, p.y + 18, p.y - 21].find(free)
      if (y === undefined) continue
      taken.push({ x0: x - half, x1: x + half, y })
      tags.push(<text key={`d${L.key}${i}`} className={`dl ${d.tone}${on(L)}${hc(L.key, 'cur')}`} x={x.toFixed(1)} y={y.toFixed(1)} textAnchor="middle" data-sp={L.key} data-kind="cur" aria-hidden="true">{d.text}</text>)
    }
  }
  const ptProps = (k: string, i: number) => ({
    'data-pt': '', 'data-sp': k, 'data-kind': 'cur', 'data-i': i, role: 'img', 'aria-label': pointLabel(model, k, i),
    tabIndex: tab && tab.key === k && tab.i === i ? 0 : -1,
  })
  // light green and red between a line and the zero line (a difference), or between two lines
  const area = (key: string, a: (number | null)[], b: (number | null)[], Y: (v: number) => number, goodUp: boolean, strong: boolean, sp?: string, cls = '') => gapAreas(a, b).forEach((g, j) => {
    const at = (x: number, y: number) => `${(X(0) + x * (n > 1 ? pw / (n - 1) : 0)).toFixed(1)} ${Y(y).toFixed(1)}`
    body.push(<path key={`${key}${j}`} className={`area ${g.up === goodUp ? 'good' : 'bad'}${strong ? '' : ' light'}${cls}`} d={'M' + g.pts.map((p) => at(p[0], p[1])).join('L') + 'L' + [...g.pts].reverse().map((p) => at(p[0], p[2])).join('L') + 'Z'} data-sp={sp} data-kind="cur" />)
  })
  if (type === 'line' && diff) for (const L of Ls) area('a' + L.key, L.cur, L.cur.map(() => 0), yOf(L), goodWhenOf(model, L) === 'up', Ls.length === 1 || L.name === view.focus, L.key, on(L) + hc(L.key, 'cur'))
  const gp = type === 'line' && !small && model.gap, gA = gp && Ls.find((L) => L.key === gp.a), gB = gp && Ls.find((L) => L.key === gp.b)
  if (gp && gA && gB) area('gap', lineOfL(gA), lineOfL(gB), yOf(gA), gp.good === 'aAbove', true)
  if (type === 'line') {
    const endList: { L: TcLine; x: number; y: number; v: number; ly: number }[] = []
    for (const L of Ls) {
      const k = L.key, v = L.cur, o = on(L), c = col(L.color), Y = yOf(L), raw = L.roll ? ' raw' : L.shared ? ' dotted' : ''
      if (cmpOn(L)) cm.forEach((x) => {
        const d = pathD(L.cmp[cm.indexOf(x)], X, Y, 0, n - 1)
        if (d) body.push(<path key={`c${k}${x.kind}`} className={`ln ${x.style}${o}${hc(k, x.kind)}`} d={d} stroke={c} data-sp={k} data-kind={x.kind} />,
          <path key={`ch${k}${x.kind}`} className={`hit${o}${hc(k, x.kind)}`} d={d} data-sp={k} data-kind={x.kind} />)
      })
      const last = lastIdx(L)
      const short = pIdx > 0 ? pIdx : eIdx, solidTo = short > 0 && short === last ? short - 1 : n - 1, solidFrom = cIdx === 0 && v[0] != null && v[1] != null ? 1 : 0
      const d = pathD(v, X, Y, solidFrom, solidTo)
      const seg = (j: number) => <path key={`s${k}${j}`} className={`ln part${raw}${o}${hc(k, 'cur')}`} d={`M${X(j - 1).toFixed(1)} ${Y(v[j - 1] as number).toFixed(1)}L${X(j).toFixed(1)} ${Y(v[j] as number).toFixed(1)}`} stroke={c} data-sp={k} data-kind="cur" />
      if (d) body.push(<path key={`l${k}`} className={`ln${raw}${o}${hc(k, 'cur')}`} d={d} stroke={c} data-sp={k} data-kind="cur" />, <path key={`lh${k}`} className={`hit${o}${hc(k, 'cur')}`} d={d} data-sp={k} data-kind="cur" />)
      // dotted: the unfinished last period, and the cut-short first one (once, when they are the same segment)
      const parts = new Set<number>()
      if (solidTo < last && v[short - 1] != null && v[short] != null) parts.add(short)
      if (solidFrom === 1) parts.add(1)
      for (const j of parts) body.push(seg(j))
      if (L.roll) body.push(<path key={`r${k}`} className={`ln${o}${hc(k, 'cur')}`} d={pathD(L.roll, X, Y, 0, n - 1)} stroke={c} data-sp={k} data-kind="cur" />)
      for (let i = 0; i < n; i++) {
        const vi = v[i]
        if (vi == null) continue
        const hollow = i === pIdx || i === cIdx || i === eIdx, visible = !L.roll && ((n <= 16 && (diff || Ls.length <= 3)) || i === last || hollow), pc = L.diff ? undefined : c, tone = L.diff ? ' t-' + (L.diff.tone[i] ?? 'neutral') + (hollow ? ' open' : '') : ''
        const cx = X(i), cy = Y(vi)
        pos.set(k + ':' + i, { cx, cy })
        pts.push(<circle key={`p${k}:${i}`} className={`pt${visible ? '' : ' hid'}${tone}${o}${hc(k, 'cur')}`} cx={cx.toFixed(1)} cy={cy.toFixed(1)} r={small ? 2.8 : 3.4}
          fill={hollow ? 'var(--panel)' : pc} stroke={pc} strokeWidth={hollow ? 1.8 : 1}  {...ptProps(k, i)} />)
      }
      // the end label, unless the last point is an unfinished period that has hardly started (under a tenth of it gone)
      const ls = model.slots[last], tiny = last >= 0 && last === model.partialIdx && !cfg.cumulative && (ls.cut - ls.a) / (ls.b - ls.a) < 0.1
      tag(L, (i) => (v[i] == null ? undefined : { x: X(i), y: Y(v[i] as number) }))
      if (last >= 0 && !tiny && !noEnds) endList.push({ L, x: X(last), y: Y(lineOfL(L)[last] as number), v: lineOfL(L)[last] as number, ly: 0 })
    }
    // more lines than there is room to name: only the focused one, the total and the top 3; then nudge labels apart so they never overlap
    let shown = endList
    if (endList.length * 13 > ph * 0.8) {
      const top3 = [...endList].filter((e) => !e.L.isTotal).sort((a, b) => b.v - a.v).slice(0, 3)
      shown = endList.filter((e) => top3.includes(e) || e.L.isTotal || (hasFocus && e.L.name === view.focus))
    }
    shown.sort((a, b) => a.y - b.y)
    const gap = 13, lo = m.t + 4, hi = m.t + ph + 4
    shown.forEach((e, j) => { e.ly = Math.max(j ? shown[j - 1].ly + gap : lo, e.y + 4) })
    if (shown.length && shown[shown.length - 1].ly > hi) { shown[shown.length - 1].ly = hi; for (let j = shown.length - 2; j >= 0; j--) shown[j].ly = Math.min(shown[j].ly, shown[j + 1].ly - gap) }
    for (const e of shown) {
      const o = on(e.L), k = e.L.key, c = col(e.L.color), lx = (ax ? Math.max(e.x, W - m.r) + axW - 4 : e.x) + 7, moved = Math.abs(e.ly - 4 - e.y) > 3
      if (moved) ends.push(<line key={'ld' + k} className={`lead${o}${hc(k, 'cur')}`} x1={(e.x + 3).toFixed(1)} y1={e.y.toFixed(1)} x2={(lx - 1).toFixed(1)} y2={(e.ly - 4).toFixed(1)} stroke={c} data-sp={k} data-kind="cur" />)
      ends.push(<circle key={'ed' + k} className={(o.trim() + hc(k, 'cur')).trim() || undefined} cx={(lx + 2).toFixed(1)} cy={(e.ly - 4).toFixed(1)} r="3" fill={c} data-sp={k} data-kind="cur" />)
      ends.push(<text key={'et' + k} className={`endl${o}${hc(k, 'cur')}`} x={(lx + 8).toFixed(1)} y={e.ly.toFixed(1)} data-sp={k} data-kind="cur">{endText(e.L)}</text>)
    }
  } else if (type === 'bars') {
    const per = Ls.reduce((a, L) => a + 1 + (cmpOn(L) ? cm.length : 0), 0), gw = band * (n > 40 ? 0.88 : 0.74), bw = gw / Math.max(1, per)
    const labels = Ls.length === 1 && !cm.length && n <= 14 && bw >= 18
    for (let i = 0; i < n; i++) {
      let j = 0
      const x0 = m.l + band * i + (band - gw) / 2
      for (const L of Ls) {
        const k = L.key, o = on(L), c = col(L.color), Y = yOf(L)
        if (cmpOn(L)) cm.forEach((x, ci) => {
          const v = L.cmp[ci][i]
          if (v != null && v !== 0) {
            const op = x.style === 'faded' ? 0.35 : 0.2, dash = x.style === 'dashed' ? '4 3' : x.style === 'dotted' ? '1 2.5' : undefined
            body.push(<rect key={`b${k}${x.kind}${i}`} className={(o.trim() + hc(k, x.kind)).trim() || undefined} x={(x0 + j * bw + 0.5).toFixed(1)} y={Math.min(Y(0), Y(v)).toFixed(1)} width={Math.max(1, bw - 1.5).toFixed(1)}
              height={Math.abs(Y(0) - Y(v)).toFixed(1)} rx={bw > 8 ? 2 : 0} fill={c} fillOpacity={op} stroke={dash ? c : undefined} strokeWidth={dash ? 1.3 : undefined} strokeDasharray={dash} data-sp={k} data-kind={x.kind} />)
          }
          j++
        })
        const v = L.cur[i]
        if (v != null) {
          const part = i === pIdx || i === cIdx || i === eIdx, h = Math.max(v !== 0 ? 1 : 0, Math.abs(Y(0) - Y(v))), x = x0 + j * bw + 0.5, y = v < 0 ? Y(0) : Y(0) - h, w = Math.max(1, bw - 1.5)
          pos.set(k + ':' + i, { x, y, w, h })
          pts.push(<rect key={`p${k}:${i}`} className={`pt${L.diff && Ls.length === 1 ? ' t-' + (L.diff.tone[i] ?? 'neutral') : ''}${o}${hc(k, 'cur')}`} x={x.toFixed(1)} y={y.toFixed(1)} width={w.toFixed(1)} height={h.toFixed(1)} rx={bw > 8 ? 2 : 0} fill={L.diff && Ls.length === 1 ? undefined : c}
            fillOpacity={L.roll ? 0.3 : part ? 0.45 : undefined} stroke={part ? c : undefined} strokeWidth={part ? 1.3 : undefined} strokeDasharray={part ? '2 2' : undefined}  {...ptProps(k, i)} />)
          if (labels) {
            const cx = (x0 + j * bw + bw / 2).toFixed(1)
            ends.push(<text key={`v${k}${i}`} className={`vl${hc(k, 'cur')}`} x={cx} y={(Math.min(Y(v), Y(0)) - 5).toFixed(1)} textAnchor="middle" data-sp={k} data-kind="cur">{axisText(model, v, uOf(L))}</text>)
            if (i === pIdx) ends.push(<text key={`vs${k}${i}`} className={`vl so${hc(k, 'cur')}`} x={cx} y={(Y(v) - 18).toFixed(1)} textAnchor="middle" data-sp={k} data-kind="cur">so far</text>)
          }
        }
        j++
      }
    }
    for (const L of Ls) if (L.roll) marks.push(<path key={'r' + L.key} className={`ln${on(L)}${hc(L.key, 'cur')}`} d={pathD(L.roll, X, yOf(L), 0, n - 1)} stroke={col(L.color)} />)
    for (const L of Ls) tag(L, (i) => { const b = pos.get(L.key + ':' + i); return b && 'w' in b ? { x: b.x + b.w / 2, y: b.y - (labels ? 13 : 0) } : undefined })
  } else if (type === 'stacked') {
    const gw = band * 0.7
    for (let i = 0; i < n; i++) {
      let acc = 0
      const x = m.l + band * i + (band - gw) / 2
      for (const L of Ls) {
        const v = L.cur[i]
        if (!v || v < 0) continue          // stacked bars add up from 0: a negative amount is not drawn (the chart says so)
        const y1 = Y(acc + v), y0 = Y(acc), part = i === pIdx || i === cIdx || i === eIdx, h = Math.max(0.5, y0 - y1)
        pos.set(L.key + ':' + i, { x, y: y1, w: gw, h })
        pts.push(<rect key={`p${L.key}:${i}`} className={`pt${on(L)}${hc(L.key, 'cur')}`} x={x.toFixed(1)} y={y1.toFixed(1)} width={gw.toFixed(1)} height={h.toFixed(1)} fill={col(L.color)}
          fillOpacity={part ? 0.5 : undefined} stroke="var(--panel)" strokeWidth="1"  {...ptProps(L.key, i)} />)
        acc += v
      }
    }
  }
  let ringEl: ReactNode = null
  const rp = ring ? pos.get(ring.key + ':' + ring.i) : undefined
  if (rp) ringEl = 'cx' in rp ? <circle className="focusring" cx={rp.cx.toFixed(1)} cy={rp.cy.toFixed(1)} r="7" /> : <rect className="focusring" x={rp.x - 3} y={rp.y - 3} width={rp.w + 6} height={rp.h + 6} rx="3" />
  const label = `${title || 'Chart'}: ${Ls.map((L) => L.label).join(', ')}. Tab goes to the latest point, the arrow keys move between points and lines, or choose “Table” above the chart.`
  return (
    <svg className={'tcs' + (hasFocus ? ' has-focus' : '') + (hl ? ' fading' : '')} viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="group" aria-label={label}
      data-ml={m.l} data-pw={pw} data-n={n} data-type={type} data-w={W} data-sps={Ls.map((L) => L.key).join(',')} data-panel={panel}>
      {shade && <rect className="tc-band" x={shade.x.toFixed(1)} y={m.t} width={shade.w.toFixed(1)} height={ph} />}
      <line className="guide" x1={guideX ?? 0} x2={guideX ?? 0} y1={m.t} y2={m.t + ph} visibility={guideX == null ? 'hidden' : 'visible'} />
      {grid}{body}{pts}{marks}{tags}{ends}{ringEl}
    </svg>
  )
})

function TableView({ model }: { model: ChartModel }) {
  const t = model.table
  if (!t) return null
  return (
    <div className="tc-tablewrap">
      <table className="tc-table" data-chart-data="">
        <caption>{t.caption}</caption>
        <thead><tr>{t.head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i} className={r.so ? 'so' : undefined}>
              <th scope="row">{r.label}{r.note && <> <small>({r.note})</small></>}</th>
              {r.cells.map((c, j) => <td key={j}>{c.text}{c.sub !== undefined && <small>{c.sub}</small>}</td>)}
            </tr>
          ))}
        </tbody>
        <tfoot><tr><th scope="row">{t.foot.label}</th>{t.foot.cells.map((c, j) => <td key={j}>{c}</td>)}</tr></tfoot>
      </table>
    </div>
  )
}

/** ", ▲ 28% on w/c 7 Dec" */
const Change = ({ d, short }: { d: { text: string; tone: string; isNew: boolean; vs: string }; short?: boolean }) => <>{short ? ' ' : ', '}<b className={'dt ' + d.tone}>{d.text}</b> {short ? '' : d.isNew ? `(${d.vs})` : `on ${d.vs}`}</>

function Tip({ model, keys, i, hl, dark }: { model: ChartModel; keys: string[]; i: number; hl?: string; dark: boolean }) {
  const t = tooltipOf(model, keys, i, hl), bars = model.type !== 'line', col = (c: string) => (dark ? darkColor(c) : c)
  return (
    <>
      <div className="tt-h">{t.head}{t.tags.map((g) => <span key={g} className="so"> {g}</span>)}</div>
      {t.dates && <div className="tt-d">{t.dates}</div>}
      {t.vs && <div className="tt-d">▲▼ after each number: on {t.vs}</div>}
      {t.single ? t.rows.slice(0, 1).map((r) => (
        <div key={r.key}>
          <div className="tt-r"><Sample style="solid" color={col(r.color)} bars={bars} /><span>{r.name}: <b>{r.value}</b>{r.raw}{r.delta && <Change d={r.delta} />}</span></div>
          {r.roll && <div className="tt-r sub"><span>{r.roll.name.charAt(0).toUpperCase() + r.roll.name.slice(1)}: {r.roll.value}</span></div>}
          {r.cmps.map((c, ci) => (
            <div key={ci} className="tt-r sub"><Sample style={c.style} color={col(r.color)} bars={bars} />
              <span>{c.name}: {c.value}{c.change.text && <> · <b className={'chg ' + chg(c.change.dir)}>{c.change.text}</b></>}</span></div>
          ))}
        </div>
      )) : t.rows.map((r) => (
        <div key={r.key} className={'tt-r' + (r.on ? ' on' : '') + (r.isTotal ? ' tot' : '')}><Sample style="solid" color={col(r.color)} bars={bars} />
          <span><span className="nm">{r.name}</span> <b>{r.value}</b>{r.raw}{r.delta && <Change d={r.delta} short={!!t.vs} />}
            {r.roll && <> · {r.roll.name} {r.roll.value}</>}
            {r.cmps.map((c, ci) => <span key={ci}> · {c.name} {c.value}{c.change.text && <> · <b className={'chg ' + chg(c.change.dir)}>{c.change.text}</b></>}</span>)}</span>
        </div>
      ))}
      {t.total && <div className="tt-r tot sum"><span><span className="nm">{t.total.name}</span> <b>{t.total.value}</b>{t.total.change && <> <b className={'chg ' + chg(t.total.change.dir)}>{t.total.change.text}</b></>}</span></div>}
      {t.like && <div className="tt-n">Like for like: {t.like}</div>}
    </>
  )
}

/** From and To. What is being typed stays in the box; the chart follows once both are real dates in the right order. */
function PickDates({ from, to, onPick }: { from: string; to: string; onPick: (from: string, to: string) => void }) {
  const [d, setD] = useState({ from, to }), [was, setWas] = useState(from + to), first = useRef<HTMLInputElement>(null)
  if (was !== from + to) { setWas(from + to); setD({ from, to }) }   // chosen elsewhere (Reset, another range)
  const wrong = !!d.from && !!d.to && d.from > d.to
  const good = (x: string) => /^(19[7-9]|20)\d+-/.test(x) && parseYMD(x) != null
  const done = () => { if (good(d.from) && good(d.to) && !wrong && (d.from !== from || d.to !== to)) onPick(d.from, d.to) }
  return (
    <span className="vq-dates" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) done() }} onKeyDown={(e) => { if (e.key === 'Enter') done() }}>
      {(['from', 'to'] as const).map((k) => <input key={k} ref={k === 'from' ? first : undefined} type="date" data-chart-viewer={k} aria-label={k === 'from' ? 'From' : 'To'} value={d[k]} onChange={(e) => { const v = e.target.value; setD((o) => ({ ...o, [k]: v })) }} />)}
      {(d.from !== from || d.to !== to) && <button type="button" className="mini" data-chart-action="dates-show" disabled={wrong || !good(d.from) || !good(d.to)} onClick={() => { done(); first.current?.focus() }}>Show</button>}
      {wrong && <small role="alert">“From” is after “To”.</small>}
    </span>
  )
}

// ---------------------------------------------------------------- the block
interface SrcData { key: string; base: string; from?: string; to?: string; rows?: NcRecord[]; truncated: boolean; total?: number; error?: string; loading: boolean; loaded: number; at: number }

interface TipState { panel: string; i: number; gx: number; keys: string[]; hl?: string }
/** What a finger tapped: the period, and the line it landed on (if it landed on one). */
interface Tapped extends TipState { key?: string }

/** A "Chart over time" on a page. The field map comes from FieldMapCtx (or the `fieldMap` prop). */
export function TimeChartBlock({ block, fieldMap: fmProp, editor }: { block: Block; fieldMap?: FieldMap; editor?: boolean }) {
  const ctxMap = useContext(FieldMapCtx)
  const rawCfg = (block.config as { timechart?: TimeChartConfig }).timechart
  const cfgKey = JSON.stringify(rawCfg ?? null)
  const now = useMinute()
  // following the page's dates: they take the place of the chart's own range; a step that doesn't fit them is picked automatically
  const page = useContext(DateRangeCtx), scope = block.config.dateScope
  const sel = scope?.mode === 'page' ? scopeSel({ mode: 'page' }, page?.sel) : null, selKey = sel ? JSON.stringify(sel) : ''
  const rawMap = fmProp ?? ctxMap
  const fm = useMemo(() => cleanFieldMap(rawMap), [rawMap])
  // what each person chose here is remembered on their device (per person, page and chart); the builder always shows the design itself
  const { appId, user } = useContext(EditCtx), charts = useContext(ChartsCtx), nav = useContext(NavCtx)
  const saveAs = editor || !charts.pageId ? '' : viewKey(user, appId, charts.pageId, block.id)
  const [first] = useState<SavedView>(() => (saveAs ? readView(saveAs) : {}))
  const [view, setView] = useState<ViewerState>(first.view ?? {}), [table, setTable] = useState(!!first.table), [dates, setDates] = useState(first.dates)
  const dKey = JSON.stringify(dates ?? null)
  const nearSummary = useMemo(() => { const l = charts.blocks ?? [], i = l.findIndex((b) => b.id === block.id); return i >= 0 && [l[i - 1], l[i + 1]].some((b) => b?.type === 'summary') }, [charts.blocks, block.id])
  const { cfg, band } = useMemo((): { cfg: TcFull; band?: { start: number; end: number } } => {
    const own = withScopeDate(tcConfig(rawCfg), scope?.field, fm)
    if (nearSummary) own.autoSummary = undefined   // “Summary in words” beside it says it already
    if (!sel) return { cfg: dates && (own.viewerDates ?? own.viewerPeriod) ? fitPeriod({ ...own, step: undefined, from: undefined, to: undefined, ...dates }, Date.now()) : own }
    // the page's arrows shade the week in the chart's own longer range, instead of cutting the chart down to that week
    const wide = bandRange(own, sel, Date.now())
    if (wide) { const w = windowOf(sel, Date.now()); return { cfg: fitPeriod({ ...own, ...wide }, Date.now()), band: { start: w.start, end: w.end } } }
    return { cfg: fitPeriod({ ...own, range: sel.range, from: sel.from, to: sel.to, step: sel.step }, Date.now()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfgKey, selKey, dKey, scope?.field, fm, nearSummary])
  const hostRef = useRef<HTMLDivElement>(null)
  const width = useWidth(hostRef)
  const dark = usePanelDark(hostRef)

  // ----- loading: one request series per source; a source whose request didn't change is not read again -----
  const names = useNames(cfg, fm)
  const specs = useMemo(() => cfg.sources.map((s) => sourceSpec(fm, cfg, s, now)), [fm, cfg, now])
  const keyAll = specs.map((s) => s?.key ?? '-').join('§')
  const specsRef = useRef(specs)
  specsRef.current = specs
  const [data, setData] = useState<Record<string, SrcData>>({})
  const ctrls = useRef<Record<string, AbortController>>({})
  const seq = useRef<Record<string, number>>({})
  const active = useRef<Record<string, string>>({})
  const lastLoad = useRef<Record<string, number>>({})
  const liveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const retryTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const fails = useRef<Record<string, number>>({})

  const loadOne = useCallback((spec: TcSourceSpec, force = false) => {
    const id = spec.id
    ctrls.current[id]?.abort()
    const ctrl = new AbortController()
    ctrls.current[id] = ctrl
    const my = (seq.current[id] = (seq.current[id] ?? 0) + 1)
    lastLoad.current[id] = Date.now()
    const mine = () => seq.current[id] === my                       // a late answer to an older request is dropped
    clearTimeout(retryTimers.current[id]); delete retryTimers.current[id]
    // a table read a while ago (another page, or an earlier visit) draws at once from the cache while it is read again
    const cached = force ? undefined : peekSource(spec)
    setData((d) => {
      const old = d[id]
      if (cached && !(old?.key === spec.key && old.at >= cached.at && old.rows)) {
        return { ...d, [id]: { key: spec.key, base: spec.base, from: spec.from, to: spec.to, rows: cached.res.rows, truncated: cached.res.truncated, total: cached.res.total, loading: true, loaded: 0, at: cached.at } }
      }
      return { ...d, [id]: { ...(old ?? { key: '', base: '', truncated: false, at: 0 }), loading: true, loaded: 0, error: undefined } }
    })
    loadSource(spec, {
      force, signal: ctrl.signal,
      onProgress: (loaded, total) => { if (mine()) setData((d) => (d[id] ? { ...d, [id]: { ...d[id], loaded, total: total ?? d[id].total } } : d)) },
    }).then((res) => {
      if (!mine()) return
      fails.current[id] = 0
      setData((d) => ({ ...d, [id]: { key: spec.key, base: spec.base, from: spec.from, to: spec.to, rows: res.rows, truncated: res.truncated, total: res.total, loading: false, loaded: res.rows.length, at: Date.now() } }))
    }, (e: unknown) => {
      if (!mine() || isAbort(e)) return
      setData((d) => ({ ...d, [id]: { ...(d[id] ?? { key: '', base: '', truncated: false, at: 0, loaded: 0 }), loading: false, error: String((e as Error)?.message ?? e) } }))
      // try again later (20 s, then longer each time, at most 5 minutes) while this is still the request the chart needs
      const n = (fails.current[id] = (fails.current[id] ?? 0) + 1)
      retryTimers.current[id] = setTimeout(() => {
        delete retryTimers.current[id]
        if (active.current[id] === spec.key && seq.current[id] === my) loadOne(spec, true)
      }, Math.min(300000, LIVE_GAP_MS * 2 ** (n - 1)))
    })
  }, [])

  useEffect(() => {
    const ids = new Set<string>()
    for (const sp of specs) {
      if (!sp) continue
      ids.add(sp.id)
      if (active.current[sp.id] !== sp.key) { active.current[sp.id] = sp.key; loadOne(sp) }
    }
    for (const id of Object.keys(active.current)) if (!ids.has(id)) { ctrls.current[id]?.abort(); clearTimeout(retryTimers.current[id]); delete active.current[id]; seq.current[id] = (seq.current[id] ?? 0) + 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyAll, loadOne])
  useEffect(() => () => {
    Object.values(ctrls.current).forEach((c) => c.abort())
    Object.values(liveTimers.current).forEach(clearTimeout)
    Object.values(retryTimers.current).forEach(clearTimeout)
    active.current = {}; liveTimers.current = {}; retryTimers.current = {}
    forgetTc(block.id)
  }, [block.id])

  // ----- live updates: the server says when a table changed; that table is read again, at most once every 20 s -----
  const bs = block.config.refreshSec
  const liveScope = useContext(LiveScopeCtx)   // (nothing is read while the page is kept in the background)
  const sec = cfg.refreshSec ?? (bs === 0 || (typeof bs === 'number' && bs >= 10) ? bs : undefined)   // never many checks a second
  useEffect(() => {
    const reload = (id: string) => {
      if (liveTimers.current[id]) return
      const run = () => { delete liveTimers.current[id]; const sp = specsRef.current.find((s) => s?.id === id); if (sp) loadOne(sp, true) }
      const wait = (lastLoad.current[id] ?? 0) + LIVE_GAP_MS - Date.now()
      if (wait <= 0) run(); else liveTimers.current[id] = setTimeout(run, wait)
    }
    const items = specs.filter((s): s is TcSourceSpec => !!s).map((sp) => ({ id: sp.id, tableId: sp.tableId, conn: sp.conn, reload: () => reload(sp.id), signature: () => sourceSignature(sp) }))
    return startLive(items, sec, liveScope)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyAll, sec, loadOne])

  // ----- the rows the chart can use: this request's, or the same table's read for a window that covers the new one (a rolling
  // range a day later) while the new window loads; a wider window (Last 7 days → This year) waits for its own rows -----
  const usable = (sp: TcSourceSpec | null) => { const d = sp ? data[sp.id] : undefined; return sp && d?.rows && (d.key === sp.key || (d.base === sp.base && windowCovers(d, sp))) ? d : undefined }
  const rowsSig = specs.map((sp) => { const d = usable(sp); return d ? `${sp!.id}@${d.at}` : '' }).join('|')
  const { rows, truncated } = useMemo(() => {
    const rows: Record<string, NcRecord[] | undefined> = {}, truncated: Record<string, boolean> = {}
    for (const sp of specs) { const d = usable(sp); if (sp && d) { rows[sp.id] = d.rows; truncated[sp.id] = d.truncated } }
    return { rows, truncated }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsSig])
  const waiting = specs.filter((sp): sp is TcSourceSpec => !!sp && !usable(sp) && !data[sp.id]?.error)
  const errors = specs.filter((sp): sp is TcSourceSpec => !!sp && !!data[sp.id]?.error && !usable(sp))
  const stale = specs.filter((sp): sp is TcSourceSpec => !!sp && !!data[sp.id]?.error && !!usable(sp))   // older rows shown, the new read failed
  const updating = specs.some((sp) => sp && data[sp.id]?.loading && usable(sp))

  // ----- staff quick controls; in the builder they go back when the design changes -----
  const [folded, setFolded] = useState(true)   // on a small phone the controls are behind “Change view”
  const [hl, setHl] = useState<Hl | null>(null)
  const [tip, setTip] = useState<TipState | null>(null)
  const [stops, setStops] = useState<Record<string, Stop>>({})
  const [began, setBegan] = useState<Record<string, { of: string; t: number }>>({})
  const [ring, setRing] = useState<(Stop & { panel: string }) | null>(null)
  const design = useRef(cfgKey)
  useEffect(() => {
    if (design.current === cfgKey) return
    design.current = cfgKey; setStops((s) => (Object.keys(s).length ? {} : s))
    if (editor) { setView({}); setTable(false); setDates(undefined) }
  }, [cfgKey, editor])
  useEffect(() => { if (saveAs) writeView(saveAs, { view, table, dates }) }, [saveAs, view, table, dates])
  const reset = () => { setView({}); setTable(false); setDates(undefined); setStops({}) }

  // Day / Week / Month picked on the page stays while the dates change, unless it no longer fits them
  const fitted = useMemo(() => (view.period && !periodOptions(rangeOf(cfg, now), cfg.weekStart).find((o) => o.value === view.period)?.ok ? { ...view, period: undefined } : view), [cfg, now, view])
  const short = useMemo(() => shortNamesOf(cfg, charts.blocks), [cfg, charts.blocks])
  // the same finished days a tile on this page compares, so a button and a tile with the same dates say the same change
  const tile = useMemo(() => (cfg.compare !== 'none' || cfg.viewerCompare ? deltaWindows(cfg, 'prev', now) ?? undefined : undefined), [cfg, now])
  // (a first day counts only for the table, date column and filters it was asked for)
  const starts = useMemo(() => Object.fromEntries(specs.flatMap((sp) => (sp && began[sp.id]?.of === sp.base ? [[sp.id, began[sp.id].t]] : []))), [specs, began])
  const model = useMemo(() => buildChart({ cfg, fieldMap: fm, rows, truncated, now, view: fitted, names, colours: charts.colours, shortNames: short, tile, began: starts }), [cfg, fm, rows, truncated, now, fitted, names, charts.colours, short, tile, starts])
  // a difference: rows that begin inside the dates read may be a table that is new, or one that was quiet. The table's first day says which
  const askFirst = isDiff(model.showAs) ? specs.filter((sp): sp is TcSourceSpec => { const d = usable(sp); return !!sp && !!d && !d.truncated && !sp.text && d.rows!.every((r) => String(r[sp.dateField] ?? '').slice(0, 10) > (sp.from ?? '')) }) : []
  const askKey = askFirst.map((sp) => sp.id + sp.base).join('§')
  useEffect(() => {
    let on = true
    for (const sp of askFirst) firstDay(sp).then((t) => { if (on && t !== undefined) setBegan((b) => (b[sp.id]?.of === sp.base && b[sp.id].t === t ? b : { ...b, [sp.id]: { of: sp.base, t } })) }, () => { /* without it the start is taken from the rows that were read */ })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey])
  const touch = useTouch() && !editor, [tapped, setTapped] = useState<Tapped | null>(null)
  useEffect(() => { setTip(null); setRing(null); setHl(null); setTapped(null) }, [view, table, cfgKey])   // what the tooltip pointed at may be gone

  // ----- what the inspector shows next to the settings -----
  useEffect(() => {
    const sources: Record<string, TcSourceLoad> = {}
    for (const sp of specs) {
      if (!sp) continue
      const d = data[sp.id]
      sources[sp.id] = { name: sp.name, loading: !!d?.loading, loaded: d?.loaded ?? 0, total: d?.total, rows: d?.rows?.length, truncated: !!d?.truncated, error: d?.error }
    }
    publishTc(block.id, {
      loading: waiting.length > 0 || updating, state: waiting.length && !errors.length ? 'loading' : model.state, sources,
      stats: model.sourceStats, info: model.info, leftOut: model.leftOut, rowsBySource: rows,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.id, model, data])

  // ----- tooltip placement (inside the card, above the pointer) -----
  const tipRef = useRef<HTMLDivElement>(null)
  const tipPos = useRef({ x: 0, y: 0 })
  const placeTip = useCallback(() => {
    const t = tipRef.current, host = hostRef.current
    if (!t || !host) return
    const hw = host.clientWidth, tw = t.offsetWidth, th = t.offsetHeight, { x, y } = tipPos.current
    t.style.left = Math.max(4, Math.min(hw - tw - 4, x + 14)) + 'px'
    t.style.top = (y - th - 12 < 4 ? y + 18 : y - th - 12) + 'px'
  }, [])
  useLayoutEffect(() => { if (tip) placeTip() }, [tip, placeTip])

  const slotAt = (svg: SVGSVGElement, clientX: number) => {
    const r = svg.getBoundingClientRect(), d = svg.dataset, W = +(d.w ?? 0), ml = +(d.ml ?? 0), pw = +(d.pw ?? 0), n = +(d.n ?? 0)
    if (!r.width || !n) return null
    const sx = ((clientX - r.left) * W) / r.width
    if (sx < ml - 12 || sx > ml + pw + 12) return null
    let i = d.type === 'line' ? Math.round((sx - ml) / (n > 1 ? pw / (n - 1) : 1)) : Math.floor((sx - ml) / (pw / n))
    i = Math.max(0, Math.min(n - 1, i))
    const x = d.type === 'line' ? (n === 1 ? ml + pw / 2 : ml + (i * pw) / (n - 1)) : ml + (pw / n) * (i + 0.5)
    return { i, x, px: r.left + (x * r.width) / W }
  }
  const keysOf = (svg: SVGSVGElement) => (svg.dataset.sps ?? '').split(',').filter(Boolean)
  const onMouseMove = (e: ReactMouseEvent) => {
    const host = hostRef.current
    const svg = (e.target as Element).closest?.('svg.tcs') as SVGSVGElement | null
    const ae = document.activeElement
    if (!host || !svg || (host.contains(ae) && ae?.matches('[data-pt]'))) { if (!svg && tip && !ring) setTip(null); return }
    const at = slotAt(svg, e.clientX)
    if (!at) { if (tip) setTip(null); return }
    const hr = host.getBoundingClientRect()
    tipPos.current = { x: at.px - hr.left, y: e.clientY - hr.top }
    const panel = svg.dataset.panel ?? 'main'
    if (!tip || tip.panel !== panel || tip.i !== at.i) setTip({ panel, i: at.i, gx: at.x, keys: keysOf(svg), hl: model.view.focus })
    else placeTip()
  }
  const onMouseLeave = () => { if (!ring) setTip(null); setHl(null) }
  const sameHl = (a: Hl | null, b: Hl | null) => a === b || (!!a && !!b && a.sp === b.sp && a.kind === b.kind)
  const onMouseOver = (e: ReactMouseEvent) => {
    const t = e.target as Element
    const lg = t.closest?.('[data-hl-kind]') as HTMLElement | null, chip = t.closest?.('[data-hl-sp]') as HTMLElement | null
    if (chip) { const h = { sp: chip.dataset.hlSp ?? null, kind: null }; setHl((o) => (sameHl(o, h) ? o : h)); return }
    if (lg) { const h = { sp: null, kind: lg.dataset.hlKind ?? null }; setHl((o) => (sameHl(o, h) ? o : h)); return }
    const el = t.closest?.('svg.tcs [data-sp]') as SVGElement | null
    if (el && model.lines.length > 1 && !model.multiples) { const h = { sp: el.dataset.sp ?? null, kind: null }; setHl((o) => (sameHl(o, h) ? o : h)) }
  }
  const onMouseOut = (e: ReactMouseEvent) => { if ((e.target as Element).closest?.('[data-hl-kind],[data-hl-sp],svg.tcs [data-sp]')) setHl(null) }
  const onFocus = (e: ReactFocusEvent) => {
    const el = e.target as Element, host = hostRef.current
    if (!host || (touch && !el.matches(':focus-visible'))) return       // a tap is answered by onTap; this is for a keyboard
    if (el.matches('[data-pt]')) {
      const svg = (el as SVGElement).ownerSVGElement
      if (!svg) return
      const k = (el as SVGElement).dataset.sp ?? '', i = +((el as SVGElement).dataset.i ?? 0), b = el.getBoundingClientRect(), hr = host.getBoundingClientRect()
      tipPos.current = { x: b.left + b.width / 2 - hr.left, y: b.top - hr.top }
      const panel = svg.dataset.panel ?? 'main'
      setTip({ panel, i, gx: NaN, keys: keysOf(svg), hl: lineOf(model, k)?.name ?? '' })
      setRing({ panel, key: k, i })
    } else if (el.matches('[data-hl-kind]')) setHl({ sp: null, kind: (el as HTMLElement).dataset.hlKind ?? null })
  }
  const onBlur = () => { setTip(null); setHl(null); setRing(null) }
  // a click on a point lists the rows behind it (never in the editor, where a click picks the element)
  const drillCfg = block.config.drill, canDrill = !editor && drillReady(drillCfg) && !model.cats && model.state === 'ready'
  const [drill, setDrill] = useState<DrillAt>()
  // … or opens another page on those days (“linkPage”): one page for all lines, or one for each value
  const pageFor = (L?: TcLine) => {
    const to = cfg.linkPage, id = typeof to === 'string' ? to : to && L?.drill !== undefined ? Object.entries(to).find(([v]) => v.trim().toLowerCase() === L.drill!.trim().toLowerCase())?.[1] : undefined
    return id && !editor && nav.go && nav.has?.(id) && !model.cats && model.state === 'ready' ? id : undefined
  }
  const canRows = canDrill || model.lines.some((L) => pageFor(L))
  const rowsAt = (i: number, k?: string) => canRows && !!model.slots[i] && !model.slots[i].future && (canDrill || !!pageFor(k ? lineOf(model, k) : undefined))
  const openDrill = (i: number, k?: string) => {
    const s = model.slots[i], line = k ? lineOf(model, k) : undefined, to = pageFor(line)
    if (to && s && !s.future) {
      nav.go!(to, typeof cfg.linkPage === 'string' ? lineFilter(cfg, fm, line) : undefined, { range: 'custom', from: ymd(s.a), to: ymd(s.b - 1) })
      return
    }
    if (!canDrill || !s || s.future) return
    const L = k ? lineOf(model, k) : undefined, one = drillCfg?.match && L?.drill !== undefined ? L : undefined
    setTip(null)
    setDrill({ title: [block.title || 'Rows', one?.name, tooltipOf(model, [], i).head].filter(Boolean).join(' · '), start: s.a, end: s.b, ...(one ? { value: one.blank ? '' : one.drill } : {}) })
  }
  // arrow keys inside a chart: Left/Right along a line, Up/Down between lines, Home/End to the first/last point
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') { setTip(null); return }
    const el = e.target as SVGElement
    if (!el.matches?.('[data-pt]') || !el.ownerSVGElement) return
    if (canRows && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDrill(+(el.dataset.i ?? 0), el.dataset.sp); return }
    const svg = el.ownerSVGElement
    const all = [...svg.querySelectorAll<SVGElement>('[data-pt]')], sps = [...new Set(all.map((p) => p.dataset.sp ?? ''))]
    const row = (sp: string) => all.filter((p) => p.dataset.sp === sp).sort((a, b) => +(a.dataset.i ?? 0) - +(b.dataset.i ?? 0))
    const mine = row(el.dataset.sp ?? ''), j = mine.indexOf(el), i = +(el.dataset.i ?? 0)
    let next: SVGElement | undefined | null = null
    if (e.key === 'ArrowRight') next = mine[j + 1]
    else if (e.key === 'ArrowLeft') next = mine[j - 1]
    else if (e.key === 'Home') next = mine[0]
    else if (e.key === 'End') next = mine[mine.length - 1]
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const other = sps[sps.indexOf(el.dataset.sp ?? '') + (e.key === 'ArrowDown' ? 1 : -1)]
      if (other != null) next = row(other).reduce<SVGElement | null>((best, p) => (!best || Math.abs(+(p.dataset.i ?? 0) - i) < Math.abs(+(best.dataset.i ?? 0) - i) ? p : best), null)
    } else return
    e.preventDefault()
    if (next && next !== el) {
      const panel = svg.dataset.panel ?? 'main'
      setStops((s) => ({ ...s, [panel]: { key: next!.dataset.sp ?? '', i: +(next!.dataset.i ?? 0) } }))
      all.forEach((p) => p.setAttribute('tabindex', '-1')); next.setAttribute('tabindex', '0')
      next.focus()
    }
  }
  const setFocus = (name: string) => setView((v) => ({ ...v, focus: model.view.focus === name ? '' : idOf(name) || name }))
  const onClick = (e: ReactMouseEvent) => {
    // clicking a line in an overlapping chart focuses that department (a point itself shows its tooltip instead)
    const el = (e.target as Element).closest?.('svg.tcs [data-sp]:not([data-pt])') as SVGElement | null
    if (el && model.lines.length > 1 && !model.multiples) { const L = lineOf(model, el.dataset.sp ?? ''); if (L) setFocus(L.name); return }
    if (!canRows || showTable) return
    const svg = (e.target as Element).closest?.('svg.tcs') as SVGSVGElement | null, pt = (e.target as Element).closest?.('[data-pt]') as SVGElement | null
    if (pt) openDrill(+(pt.dataset.i ?? 0), pt.dataset.sp)
    else if (svg) { const at = slotAt(svg, e.clientX), ks = keysOf(svg); if (at) openDrill(at.i, ks.length === 1 ? ks[0] : undefined) }
  }
  // With a finger: a tap anywhere over a period says what pointing at it says, in a card that stays, with a button to the rows. The line
  // within a fingertip of the tap is the one marked (and the one whose rows are listed, where the chart lists them per line).
  const onTap = (e: ReactMouseEvent) => {
    const t = e.target as Element, lg = t.closest('[data-hl-kind]') as HTMLElement | null, svg = t.closest('svg.tcs') as SVGSVGElement | null
    if (lg) { const h = { sp: null, kind: lg.dataset.hlKind ?? null }; setTapped(null); setHl((o) => (sameHl(o, h) ? null : h)); return }
    setTip(null); setRing(null); setHl(null)
    const p = svg && slotAt(svg, e.clientX), el = t.closest('svg.tcs [data-sp]') as SVGElement | null
    if (!svg || !p) {   // the name at the end of a line focuses that line, as a click does
      const L = el && model.lines.length > 1 && !model.multiples ? lineOf(model, el.dataset.sp ?? '') : undefined
      setTapped(null); if (L) setFocus(L.name)
      return
    }
    let key: string | undefined, best = 28
    for (const m of svg.querySelectorAll<SVGElement>(`[data-pt][data-i="${p.i}"]`)) {
      const r = m.getBoundingClientRect(), d = Math.hypot(Math.max(0, r.left - e.clientX, e.clientX - r.right), Math.max(0, r.top - e.clientY, e.clientY - r.bottom))
      if (d < best) { best = d; key = m.dataset.sp }
    }
    const panel = svg.dataset.panel ?? 'main', keys = keysOf(svg), k = key ?? (keys.length === 1 ? keys[0] : undefined)
    setTapped((o) => (o && o.panel === panel && o.i === p.i && o.key === k ? null : { panel, i: p.i, gx: p.x, keys, key: k, hl: k ? lineOf(model, k)?.name : model.view.focus }))
  }
  const tapRing = useMemo(() => (tapped?.key ? { key: tapped.key, i: tapped.i } : null), [tapped])
  const svgOf = (panel: string) => [...(hostRef.current?.querySelectorAll<SVGSVGElement>('svg.tcs') ?? [])].find((s) => s.dataset.panel === panel)
  const slotX = (svg: SVGSVGElement, i: number) => { const d = svg.dataset, ml = +(d.ml ?? 0), pw = +(d.pw ?? 0), n = +(d.n ?? 1); return d.type === 'line' ? (n === 1 ? ml + pw / 2 : ml + (i * pw) / (n - 1)) : ml + (pw / n) * (i + 0.5) }
  const stepTap = (n: -1 | 1) => setTapped((o) => { const svg = o && svgOf(o.panel); return o && svg ? { ...o, i: o.i + n, gx: slotX(svg, o.i + n) } : o })
  /** Where the tapped point is on the screen (or the top of its period, when the tap was not on a line). */
  const tapRect = (t: Tapped) => {
    const svg = svgOf(t.panel)
    if (!svg) return undefined
    const pt = [...svg.querySelectorAll<SVGElement>(`[data-pt][data-i="${t.i}"]`)].find((p) => p.dataset.sp === t.key)
    if (pt) return pt.getBoundingClientRect()
    const r = svg.getBoundingClientRect(), x = r.left + (slotX(svg, t.i) * r.width) / +(svg.dataset.w ?? 1)
    return new DOMRect(x, r.top + 14, 0, r.height - 40)
  }
  /** Lines are remembered by their real name, so a new short name changes nothing for anyone. */
  const idOf = (name: string) => { const L = model.lines.find((x) => x.name === name); return L?.raw ?? name }
  const setHidden = (hidden: string[]) => setView((v) => ({ ...v, hidden: hidden.map(idOf) }))
  const hiddenNow = model.view.hidden

  // ---------------------------------------------------------------- drawing
  const col = (c: string) => (dark ? darkColor(c) : c)
  const ready = model.state === 'ready'
  const firstLoad = waiting.length > 0
  const setup = !cfg.sources.length || model.state === 'needs-setup'
  const quiet = firstLoad || setup      // nothing to show yet: no summary, number or quick controls above the message
  const showTable = table || model.type === 'table'
    const innerW = Math.max(260, width || 800)
  const progress = (() => {
    const ds = waiting.map((sp) => data[sp.id]).filter(Boolean) as SrcData[]
    const got = ds.reduce((a, d) => a + d.loaded, 0), all = ds.every((d) => d.total !== undefined) ? ds.reduce((a, d) => a + (d.total ?? 0), 0) : undefined
    return got ? `${fmtN(got)}${all ? ` of ${fmtN(Math.max(all, got))}` : ''} rows read` : ''
  })()

  const ownScale = ownScales(model)      // small charts of different numbers: each its own scale
  const at = tapped ?? tip, guideIn = (panel: string) => (at?.panel === panel && !isNaN(at.gx) ? at.gx : null)
  const ringIn = (panel: string) => (tapped ? (tapped.panel === panel && tapped.key ? tapRing : null) : ring?.panel === panel ? ring : null)
  let body: ReactNode, state: string = model.state
  if (!cfg.sources.length) { state = 'needs-setup'; body = <div className="tc-msg">Pick the tables for this chart in the settings →</div> }
  else if (model.state === 'needs-setup') body = <div className="tc-msg">{model.message} Use the settings →</div>
  else if (firstLoad && !errors.length) { state = 'loading'; body = <Skeleton kind="chart" say="Loading the chart…" note={progress || undefined} /> }
  else if (errors.length && !Object.keys(rows).length) { state = 'error'; body = <div className="tc-msg err" role="alert">Couldn’t read the data. {errors.map((sp) => `${sp.name}: ${data[sp.id]?.error}`).join(' · ')}</div> }
  else if (model.state === 'too-many' || model.state === 'empty') body = <div className="tc-msg">{model.message}</div>
  else if (!model.visible.length) body = <div className="tc-msg">Every line is hidden. Pick one above, or “Show all”.</div>
  else if (showTable) body = <TableView model={model} />
  else if (model.multiples && model.small) {
    const cols = innerW > 900 ? 3 : innerW > 540 ? 2 : 1, pw = Math.floor((innerW - (cols - 1) * 14) / cols), all = { focus: '', focusOnly: false }
    body = (
      <div className="sm-grid" style={{ gridTemplateColumns: `repeat(${cols},minmax(0,1fr))` }}>
        {model.small.map((s) => {
          const panel = 'sm:' + s.key
          return (
            <figure className="sm" key={s.key}>
              <figcaption><i style={{ background: col(s.color) }} />{s.name}<span>{s.totalText}{s.change && <> · <b className={'chg ' + chg(s.change.dir)}>{s.change.text}</b></>}</span></figcaption>
              <ChartSvg model={model} keys={[s.key]} W={pw} small fixedH={heightPx(block)} view={all} yTop={ownScale ? yMaxFor(model, [s.key]) : model.yMax} yBot={ownScale ? yMinFor(model, [s.key]) : model.yMin} title={block.title} panel={panel} dark={dark} hl={hl}
                stop={stops[panel] ?? null} ring={ringIn(panel)} guideX={guideIn(panel)} band={band} />
            </figure>
          )
        })}
      </div>
    )
  } else {
    body = <ChartSvg model={model} keys={model.visible} W={innerW} small={false} fixedH={heightPx(block)} view={model.view} yTop={model.yMax} yBot={model.yMin} title={block.title} panel="main" dark={dark} hl={hl}
      stop={stops.main ?? null} ring={ringIn('main')} guideX={guideIn('main')} band={band} />
  }
  const drawnOrHidden = state === 'ready' && !firstLoad, drawn = drawnOrHidden && model.visible.length > 0   // with every line hidden the buttons stay
  // (names that are not on the chart just now, such as one with nothing in these dates, stay hidden)
  const toggleHidden = (name: string, show: boolean) => setView((v) => { const rest = (v.hidden ?? hiddenNow.map(idOf)).filter((x) => x !== name && x !== idOf(name)); return { ...v, hidden: show ? rest : [...rest, idOf(name)] } })

  // headline number (always the amounts, for everything in the chart)
  const k = model.kpi
  const kpi = k && !quiet && (
    <div className="tc-kpi" data-chart-kpi="">
      <div className="kpi-v">{k.main}{k.unit && <span className="u">{k.unit}</span>}</div>
      <div className="kpi-l">{k.label}</div>
      {k.changes.map((h) => h.isNew
        ? <div className="kpi-c" key={h.kind}><b className="up">New</b> · nothing in {h.phrase}</div>
        : <div className="kpi-c" key={h.kind}><b className={chg(h.dir)}>{h.text || '–'}</b> vs {h.phrase}</div>)}
    </div>
  )

  // quick controls
  const c = model.controls, ctr: ReactNode[] = []
  const group = <T extends string>(key: string, label: string, value: T, options: { value: T; label: string }[], pick: (v: T) => void, attrs: (v: T) => Record<string, string> = () => ({})) => ctr.push(
    <div className="vq-g" key={key} role="group" aria-label={label}><span className="vq-l" aria-hidden="true">{label}</span>
      <div className="vq">
        {options.map((o) => <button type="button" key={o.value} data-chart-viewer={key} data-value={o.value} aria-pressed={value === o.value} {...attrs(o.value)} onClick={() => { setTip(null); pick(o.value) }}>{o.label}</button>)}
      </div></div>)
  if (!quiet && c.period) group('period', 'Show each', model.period, c.period.options.map((v: TcPeriod) => ({ value: v, label: cap(v) })), (v) => { setView((s) => ({ ...s, period: v })); setStops({}) })
  if (!quiet && c.compare) group('compare', 'Compare with', c.compare.value, c.compare.options, (v: TcCompare) => setView((s) => ({ ...s, compare: v })))
  if (!quiet && (c.tableButton || c.diff)) {
    const now1 = table && c.tableButton ? 'table' : c.diff?.on ? 'difference' : 'lines'
    group<string>('view', 'View', now1, [{ value: 'lines', label: model.type === 'line' ? 'Lines' : 'Chart' }, ...(c.diff ? [{ value: 'difference', label: 'Difference only' }] : []), ...(c.tableButton ? [{ value: 'table', label: 'Table' }] : [])],
      (v) => { setTable(v === 'table'); if (v !== 'table' && c.diff) setView((s) => ({ ...s, diff: v === 'difference' })) }, (v): Record<string, string> => (v === 'table' ? { 'data-chart-action': 'table' } : {}))
  }
  const design0 = useMemo(() => tcConfig(rawCfg), [cfgKey])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!setup && !sel && (design0.viewerDates ?? design0.viewerPeriod)) {
    const was = design0.range === 'custom' && !dates, custom = cfg.range === 'custom'
    ctr.push(
      <div className="vq-g" key="dates" role="group" aria-label="Dates"><span className="vq-l" aria-hidden="true">Dates</span>
        <Dropdown data={{ 'data-chart-viewer': 'dates' }} label="Dates" value={was ? 'own' : cfg.range} onPick={(v) => {
          const r = rangeOf(cfg, now)
          setTip(null); setStops({})
          setDates(v === 'own' ? undefined : v === 'custom' ? { range: 'custom', from: ymd(r.start), to: ymd(r.end - 1) } : { range: v as TcRange })
        }} options={[...(design0.range === 'custom' ? [{ value: 'own', label: windowOf({ range: 'custom', from: design0.from, to: design0.to }, now).label }] : []),
          ...RANGE_OPTIONS.map((o) => ({ value: o.value as string, label: o.value === 'custom' ? 'Pick dates…' : o.label }))]} />
        {custom && !was && <PickDates from={cfg.from ?? ''} to={cfg.to ?? ''} onPick={(from, to) => setDates({ range: 'custom', from, to })} />}
      </div>)
  }
  const touched = changed({ view: allowedView(design0, view), table, dates: design0.viewerDates ?? design0.viewerPeriod ? dates : undefined })
  if (touched && !setup) ctr.push(<button type="button" key="reset" className="linkbtn" data-chart-action="reset" onClick={reset}>Reset</button>)
  const narrow = width > 0 && width < 400
  const toolbar = ctr.length > 0 && (narrow ? (
    <div className="tc-ctrls folded">
      <button type="button" className="tc-change" data-chart-action="change-view" aria-expanded={!folded} onClick={() => setFolded((f) => !f)}>Change view{touched && folded ? ' · changed' : ''}</button>
      {!folded && ctr}
    </div>
  ) : <div className="tc-ctrls">{ctr}</div>)

  // legend in words
  const words = (s: string) => (touch ? s.replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap') : s)
  const lgd = model.legend, bars = model.type !== 'line'
  const keyItems = lgd && lgd.key.length ? lgd.key.map((x) => (
    x.kind === 'cur' || x.kind === 'prev' || x.kind === 'lastYear'
      ? <span key={x.kind} className={'lg' + (touch && hl?.kind === x.kind ? ' on' : '')} tabIndex={0} data-hl-kind={x.kind} {...(touch ? { role: 'button', 'aria-pressed': hl?.kind === x.kind } : {})}><Sample style={x.style} color={col(x.color)} bars={bars} />{words(x.text)}</span>
      : <span key={x.kind} className="lg mute"><Sample style={x.style} color={col(x.color)} bars={bars} />{words(x.text)}</span>
  )) : null
  let legend: ReactNode = null
  if (lgd && drawnOrHidden) {
    if (lgd.multi) {
      const names = model.lines.map((L) => L.name), tog = c.lines
      legend = (
        <div className="tc-legend multi" data-chart-legend="">
          <p className="lg-cap">{words(lgd.caption)}</p>
          {tog && <div className="lgacts">
            <button type="button" className="linkbtn" data-chart-action="show-all" disabled={!hiddenNow.length && !(model.view.focus && !model.view.focusOnly)} onClick={() => setView((v) => ({ ...v, hidden: cfg.startShown ? [] : undefined, focus: cfg.focus && !model.view.focusOnly ? '' : undefined }))}>Show all</button>
            <button type="button" className="linkbtn" data-chart-action="hide-all" disabled={hiddenNow.length === names.length} onClick={() => setHidden(names)}>Hide all</button>
            <span className="vq" role="group" aria-label="Order of the buttons">
              {([['size', 'Biggest first'], ['az', 'A–Z']] as [TcOrder, string][]).map(([v, t]) => <button type="button" key={v} data-chart-viewer="order" data-value={v} aria-pressed={c.order === v} onClick={() => setView((s) => ({ ...s, order: v }))}>{t}</button>)}
            </span>
          </div>}
          <div className="lgrows">
            {lgd.rows.map((r) => {
              const other = r.other && model.other
              const inner = <><i className={'sw' + (r.isTotal ? ' tot' : r.shared ? ' shr' : '')} style={{ [r.shared ? 'borderColor' : 'background']: col(r.color) }} /><span className="nm">{r.name}{other ? ` (${other.n})` : ''}</span> <span className="tv">{r.totalText}</span>
                {r.change && <> <b className={'chg ' + chg(r.change.dir)}>{r.change.dir ? r.change.text : 'No change'}</b></>}</>
              if (r.onlyInTable) return <div className="lgrow" role="group" aria-label={r.name} key={r.key}><span className="fbtn">{inner}</span><small className="hint">Only in the table</small></div>
              return (
                <div className={'lgrow' + (r.hidden ? ' off' : '') + (r.focused ? ' foc' : '')} role="group" aria-label={r.name} key={r.key} {...(r.hidden ? {} : { 'data-hl-sp': r.key })}>
                  {!tog ? <span className="fbtn">{inner}</span>
                    : other ? <button type="button" className="fbtn" data-chart-action="open-other" aria-expanded={false} title="Show each of these as its own line" onClick={() => { setHl(null); setView((v) => ({ ...v, openOther: true, ...(v.hidden ? { hidden: v.hidden.filter((x) => x !== r.name) } : {}) })) }}>{inner} <span className="more" aria-hidden="true">＋</span></button>
                    : <button type="button" className="fbtn" data-chart-show={r.name} aria-pressed={!r.hidden} title={r.hidden ? `Show ${r.name}` : `Hide ${r.name}`} onClick={() => { setHl(null); toggleHidden(r.name, r.hidden) }}>{inner}</button>}
                  {tog && model.view.focusOnly && !r.isTotal && !r.hidden && <button type="button" className="only" data-chart-compare={r.name} aria-pressed={r.focused} aria-label={`Show the comparison for ${r.name}`} onClick={() => { setHl(null); if (!r.focused) setFocus(r.name) }}>{r.focused ? 'compared' : 'compare'}</button>}
                  {tog && <button type="button" className="only" data-chart-only={r.name} aria-label={`Show only ${r.name}`}
                    onClick={() => { setHl(null); setView((v) => ({ ...v, focus: undefined, hidden: names.filter((x) => x !== r.name).map(idOf) })) }}>only</button>}
                </div>
              )
            })}
            {tog && model.other?.open && <div className="lgrow"><button type="button" className="fbtn" data-chart-action="close-other" aria-expanded onClick={() => { setHl(null); setView((v) => ({ ...v, openOther: undefined })) }}>Fewer</button></div>}
          </div>
          {keyItems && !showTable && <div className="lg-key">{keyItems}</div>}
        </div>
      )
    } else if (keyItems && !showTable) legend = <div className="tc-legend">{keyItems}</div>
  }
  // sources that aren't connected yet: greyed, with their note, and never a line
  const pending = model.pending.length > 0 && !setup && !firstLoad && state !== 'empty' && (
    <ul className="tc-pending" data-chart-pending="">{model.pending.map((p, i) => <li key={i}><i aria-hidden="true" />{p.label} <small>{p.note}</small></li>)}</ul>
  )
  const fs = model.focusState
  const focusState = lgd?.multi && !showTable && drawn && fs && (
    <p className="tc-state" data-chart-focus-state="" aria-live="polite">
      {fs.text && <span>{words(fs.text)}</span>}
      {c.focusOnlyButton && <button type="button" className="mini" data-chart-action="focus-only" onClick={() => setView((s) => ({ ...s, focusOnly: !model.view.focusOnly }))}>{model.view.focusOnly ? 'Compare every line' : 'Compare one line at a time'}</button>}
    </p>
  )

  // notes
  const notes = firstLoad ? [] : model.notes.filter((t) => !(showTable && t.startsWith('One small chart per')))
  const listed = firstLoad ? [] : model.leftOut
  const errNotes = [
    ...(errors.length && Object.keys(rows).length ? errors.map((sp) => `${sp.name}: couldn’t read the data (${data[sp.id]?.error}). It is left out for now.`) : []),
    ...stale.map((sp) => `${sp.name}: couldn’t refresh (${data[sp.id]?.error}) — showing older data. It is tried again shortly.`),
  ]
  const foot = cfg.showBasedOn === false ? '' : firstLoad ? 'Times in studio time' : model.based

  return (
    <div className={'tc' + (dark ? ' dk' : '') + (canRows ? ' can-drill' : '')} ref={hostRef} data-chart-card={block.id} data-ms={model.ms.toFixed(1)}
      {...(touch ? { onClick: onTap } : { onMouseMove, onMouseLeave, onMouseOver, onMouseOut, onClick })}
      onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}>
      {(model.sentence || model.auto || kpi || sel) && !setup && (
        <header className="tc-head">
          <div>{model.auto && !quiet && <p className="tc-auto" data-chart-auto="">{model.auto}</p>}{model.sentence && <p className="tc-sum">{model.sentence}</p>}{sel && <p className="tc-dates" data-chart-dates="">{band ? (drawn && !showTable && !model.cats && band.start < (model.slots[model.slots.length - 1]?.end ?? 0) ? 'Shaded: ' : 'Dates picked: ') : ''}{windowOf(sel, now).label}</p>}</div>
          {kpi}
        </header>
      )}
      {!narrow && toolbar}
      {model.viewerNote && !quiet && <p className="tc-note" data-chart-viewer-note="">{model.viewerNote}</p>}
      {legend}
      {pending}
      {focusState}
      <div className="tc-body" data-chart-state={state}>{body}</div>
      {narrow && toolbar}
      {canRows && drawn && !showTable && <p className="tc-note">{touch ? 'Tap a point, then “See the rows”,' : 'Click a point'} to see the rows behind it{canDrill ? ` (by the date in “${drillCfg!.dateField}”)` : ''}.</p>}
      {notes.map((t, i) => <p className="tc-note" key={i}>{t}</p>)}
      {(listed.length > 0 || errNotes.length > 0) && (
        <ul className="tc-notes" data-chart-leftout="">
          {listed.map((t, i) => <li className="tc-note" key={i}>{t}</li>)}
          {errNotes.map((t, i) => <li className="tc-note err" key={'e' + i}>{t}</li>)}
        </ul>
      )}
      {(foot || (updating && !firstLoad)) && <footer className="tc-foot" data-chart-based="">
        {foot}
        {updating && !firstLoad && <span className="tc-upd" role="status">{foot ? ' · ' : ''}<Loading inline>Updating…</Loading></span>}
      </footer>}
      {tip && drawn && !showTable && tip.i < model.slots.length && tip.keys.some((k) => lineOf(model, k)) && (
        <div className="tc-tip" aria-hidden="true" ref={tipRef}>
          <Tip model={model} keys={tip.keys} i={tip.i} hl={tip.hl} dark={dark} />
        </div>
      )}
      {tapped && drawn && !showTable && tapped.i < model.slots.length && tapped.keys.some((k) => lineOf(model, k)) && (
        <TapCard host={hostRef} className={'tc' + (dark ? ' dk' : '')} label={tooltipOf(model, [], tapped.i).head} at={() => tapRect(tapped)} onClose={() => setTapped(null)}
          onStep={model.slots.length > 1 ? stepTap : undefined} first={tapped.i <= 0} last={tapped.i >= model.slots.length - 1}
          recordsLabel={(pageFor(lineOf(model, tapped.key ?? '')) ? typeof cfg.linkPage === 'object' || lineFilter(cfg, fm, lineOf(model, tapped.key ?? '')) : drillCfg?.match) && lineOf(model, tapped.key ?? '')?.drill ? `See the rows: ${lineOf(model, tapped.key ?? '')?.name}` : 'See the rows'}
          onRecords={rowsAt(tapped.i, tapped.key) ? () => { setTapped(null); openDrill(tapped.i, tapped.key) } : undefined}>
          <Tip model={model} keys={tapped.keys} i={tapped.i} hl={tapped.hl} dark={dark} />
        </TapCard>
      )}
      {drill && drillReady(drillCfg) && <DrillPanel drill={drillCfg} at={drill} onClose={() => setDrill(undefined)} />}
    </div>
  )
}
