import { fitIn, ICON_MAX, ICON_SIZES, iconSrc } from './app-icon-core'
import type { AppLayout } from './types'

export const DEFAULT_ICON = '📋'

/** What is inside an app's icon tile: its own picture, or its emoji. */
export function IconFace({ layout }: { layout: Pick<AppLayout, 'icon' | 'iconImage'> }) {
  const src = iconSrc(layout)
  return src ? <img src={src} alt="" draggable={false} /> : <>{layout.icon || DEFAULT_ICON}</>
}
/** Class names for the tile: a picture may go without the colour behind it. */
export const iconCls = (l: Pick<AppLayout, 'iconImage' | 'iconPlain'>, more = '') => 'iface-icon' + (more && ' ' + more) + (iconSrc(l) ? ' pic' + (l.iconPlain ? ' plain' : '') : '')

/** An app's icon outside the app itself (the list of apps, the app switcher), in the app's own colour. */
export function AppIcon({ layout, big }: { layout: AppLayout; big?: boolean }) {
  return <span className={iconCls(layout, big ? 'big' : '')} style={{ background: layout.iconPlain && iconSrc(layout) ? undefined : layout.theme?.primary || layout.color || '#166ee1' }} aria-hidden="true"><IconFace layout={layout} /></span>
}

/** Makes a chosen picture into an icon: square, see-through where the picture is, and small. Throws in plain words. */
export async function makeIcon(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Choose a PNG picture (JPG and WebP work too).')
  if (file.size > 15_000_000) throw new Error('That picture is too big. Choose one under 15 MB.')
  const pic = await createImageBitmap(file).catch(() => { throw new Error('That picture could not be read. Try another one.') })
  try {
    for (const size of ICON_SIZES) {
      const c = document.createElement('canvas'), at = fitIn(pic.width, pic.height, size)
      c.width = c.height = size
      const g = c.getContext('2d')
      if (!g) break
      g.imageSmoothingQuality = 'high'
      g.drawImage(pic, at.x, at.y, at.w, at.h)
      const url = c.toDataURL('image/png')
      if (url.length <= ICON_MAX && iconSrc({ iconImage: url })) return url
    }
  } finally { pic.close() }
  throw new Error('That picture could not be made small enough. Try a simpler one.')
}
