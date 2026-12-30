// An app's own picture as its icon.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fitIn, ICON_MAX, iconSrc } from '../src/app-icon-core.ts'
import { migrateLayout, stampVersion } from '../src/portable.ts'

const png = 'data:image/png;base64,iVBORw0KGgo='
test('only a small PNG held in the design is shown; anything else leaves the emoji', () => {
  assert.equal(iconSrc({ iconImage: png }), png)
  for (const bad of [undefined, '', 5, null, {}, 'https://example.com/a.png', '/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,"><script>', 'data:text/html;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(ICON_MAX)]) assert.equal(iconSrc({ iconImage: bad }), undefined, String(bad).slice(0, 40))
})
test('a picture is fitted whole and in the middle', () => {
  assert.deepEqual(fitIn(400, 200, 100), { x: 0, y: 25, w: 100, h: 50 }); assert.deepEqual(fitIn(10, 30, 90), { x: 30, y: 0, w: 30, h: 90 }); assert.deepEqual(fitIn(5000, 1, 64), { x: 0, y: 32, w: 64, h: 1 })
})
test('the picture comes through opening and saving a design, and the emoji stays under it for older screens', () => {
  const l = { version: 2, name: 'Shop', icon: '🏺', iconImage: png, iconPlain: true, pages: [] }, m = migrateLayout(stampVersion(l)).layout
  assert.deepEqual([m.icon, m.iconImage, m.iconPlain], ['🏺', png, true])
})
