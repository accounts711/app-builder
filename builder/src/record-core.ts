// Record popup rules that need no React: which picture field sits on the side, and how. Tested in builder/test/record-core.test.mjs.
import type { ColumnMeta, RecordLayout, SidePhoto } from './types'

/** Thumbnail width in pixels for each side photo size (the picture is square unless "whole picture" is chosen). */
export const SIDE_SIZE = { small: 96, medium: 160, large: 240 } as const

/** Fields a side photo can use: picture / file (Attachment) fields. */
export const photoFields = (cols: ColumnMeta[]): string[] => cols.filter((c) => c.uidt === 'Attachment').map((c) => c.title)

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
