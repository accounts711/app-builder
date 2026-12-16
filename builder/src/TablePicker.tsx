import { useEffect, useState } from 'react'
import { getTableTitle } from './nocodb'
import type { TableMeta } from './types'

/** Tables grouped by base when the connection covers several; a plain list otherwise. */
export function TableOptions({ tables }: { tables: TableMeta[] }) {
  const bases = [...new Set(tables.map((t) => t.base ?? ''))]
  if (bases.length <= 1) return <>{tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</>
  return <>{bases.map((b) => (
    <optgroup key={b} label={tables.find((t) => (t.base ?? '') === b)?.baseTitle ?? b ?? 'Tables'}>
      {tables.filter((t) => (t.base ?? '') === b).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
    </optgroup>
  ))}</>
}

/**
 * A table picker that never loses a table it cannot list: when the chosen table is not in the list (another base, a table the
 * connection no longer lists, or a list that failed to load), its own name is fetched and shown, so saving keeps the choice.
 */
export function TablePicker({ value, tables, conn, onChange, none = '— choose —' }: { value?: string; tables: TableMeta[]; conn?: string; onChange: (id?: string) => void; none?: string }) {
  const [title, setTitle] = useState<string>()
  const missing = !!value && !tables.some((t) => t.id === value)
  useEffect(() => {
    setTitle(undefined)
    if (missing) getTableTitle(value!, conn).then(setTitle).catch(() => setTitle(undefined))
  }, [missing, value, conn])
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">{none}</option>
      {missing && <option value={value}>{title ?? value} (not in the list)</option>}
      <TableOptions tables={tables} />
    </select>
  )
}
