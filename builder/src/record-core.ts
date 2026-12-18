// Record popup rules that need no React: which picture field sits on the side, and how. Tested in builder/test/record-core.test.mjs.
import { LINKABLE_TYPES, imageLinksIn } from './link-core.ts'
import type { ColumnMeta, NcRecord, RecordLayout, SidePhoto } from './types'

/** Thumbnail width in pixels for each side photo size (the picture is square unless "whole picture" is chosen). */
export const SIDE_SIZE = { small: 96, medium: 160, large: 240 } as const

/**
 * Fields a side photo can use: picture / file (Attachment) fields first, then web address (URL) fields, then text, formula and
 * lookup fields whose value in `sample` (a record of the table, when one is loaded) holds picture links. Without a sample only
 * the first two are offered: a text field is not suggested on a guess.
 */
export function photoFields(cols: ColumnMeta[], sample?: NcRecord): string[] {
  const att = cols.filter((c) => c.uidt === 'Attachment')
  const url = cols.filter((c) => c.uidt === 'URL')
  const other = sample ? cols.filter((c) => c.uidt !== 'URL' && LINKABLE_TYPES.has(c.uidt) && imageLinksIn(sample[c.title]).length > 0) : []
  return [...att, ...url, ...other].map((c) => c.title)
}

/** Fields offered as a cover, thumbnail or side picture: photoFields, plus the field already chosen (a blank sample record
 * must never make the choice vanish from its own list). */
export const pictureFieldOptions = (cols: ColumnMeta[], sample?: NcRecord, current?: string): string[] => {
  const out = photoFields(cols, sample)
  return current && !out.includes(current) ? [...out, current] : out
}

/** Shown under a picture field choice when the list holds link fields, not just attachments. */
export const PICTURE_LINK_HINT = 'A link field shows each https link in it as a picture. Text fields are listed when the first record holds a web address.'

/**
 * The side photo to draw, with its defaults filled in, or null when the layout has none. `missing` is true when the table no
 * longer has the field: the editor names it in grey, the finished app leaves the space out. With no columns known yet nothing
 * counts as missing (the record may still be loading).
 */
export function sidePhotoOf(layout: RecordLayout | undefined, cols: ColumnMeta[]): { photo: Required<SidePhoto>; missing: boolean } | null {
  const p = layout?.sidePhoto
  if (!p?.field) return null
  return {
    photo: { field: p.field, side: p.side === 'right' ? 'right' : 'left', size: p.size && p.size in SIDE_SIZE ? p.size : 'medium', fit: p.fit === 'contain' ? 'contain' : 'cover' },
    missing: cols.length > 0 && !cols.some((c) => c.title === p.field),
  }
}

/** Change one side photo option; choosing no field turns the side photo off (and forgets its options). */
export function setSidePhoto(layout: RecordLayout, patch: Partial<SidePhoto>): RecordLayout {
  const next: SidePhoto | undefined = 'field' in patch && !patch.field ? undefined : { ...(layout.sidePhoto ?? { field: '' }), ...patch } as SidePhoto
  return { ...layout, sidePhoto: next?.field ? next : undefined }
}
