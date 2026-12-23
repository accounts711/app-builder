// The change from one number to an earlier one, in words. Shared by tiles (daterange-core.ts) and charts (timechart-core.ts).
import type { DeltaConfig } from './types'

export interface Delta { text: string; tone: 'good' | 'bad' | 'neutral'; dir: number; isNew: boolean }
/**
 * The change from `prev` to `cur`: "▲ 12%", "▼ €340", "▲ 12% (€340)". Nothing before → "New", never a division by zero.
 * `amount` writes a size (always positive) in the number's own unit. Null when either side can't be worked out.
 */
export function deltaOf(cur: number | null | undefined, prev: number | null | undefined, cfg: Omit<DeltaConfig, 'against'>, amount: (v: number) => string): Delta | null {
  if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev)) return null
  const d = cur - prev, dir = Math.sign(d), good = (cfg.goodWhen ?? 'up') === 'up' ? dir > 0 : dir < 0
  if (prev === 0) return cur === 0 ? { text: 'No change', tone: 'neutral', dir: 0, isNew: false } : { text: 'New', tone: good ? 'good' : 'bad', dir, isNew: true }
  const pct = (d / Math.abs(prev)) * 100, whole = Math.round(Math.abs(pct))
  const band = Math.max(0, cfg.neutralBand ?? 0), quiet = d === 0 || Math.abs(pct) < band || (whole === 0 && cfg.show !== 'amount')
  const p = `${whole.toLocaleString('en-GB')}%`, a = amount(Math.abs(d))
  if (quiet) return { text: d === 0 || whole === 0 ? 'No change' : `${dir > 0 ? '+' : '−'}${p}`, tone: 'neutral', dir: 0, isNew: false }
  return { text: `${dir > 0 ? '▲' : '▼'} ${cfg.show === 'amount' ? a : cfg.show === 'both' ? `${p} (${a})` : p}`, tone: good ? 'good' : 'bad', dir, isNew: false }
}

/** The change for a screen reader: words instead of arrows ("up 12%"). */
export const deltaWords = (text: string): string => text.replace(/^▲ /, 'up ').replace(/^▼ /, 'down ').replace(/^\+/, 'up ').replace(/^−/, 'down ').replace(/^New$/, 'new').replace(/^No change/, 'no change')
