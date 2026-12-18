// Record popup side photo rules, and the merged field list the Record review's filters use.
import test from 'node:test'
import assert from 'node:assert/strict'
import { SIDE_SIZE, photoFields, setSidePhoto, sidePhotoOf } from '../src/record-core.ts'
import { mergeColumns } from '../src/review-core.ts'

const cols = [
  { title: 'Id', uidt: 'ID', pk: true }, { title: 'Item', uidt: 'SingleLineText' },
  { title: 'Photo', uidt: 'Attachment' }, { title: 'Docs', uidt: 'Attachment' },
]

test('side photo: none unless a field is chosen; defaults filled in', () => {
  assert.equal(sidePhotoOf(undefined, cols), null)
  assert.equal(sidePhotoOf({}, cols), null)
  assert.equal(sidePhotoOf({ sidePhoto: { field: '' } }, cols), null)
  assert.deepEqual(sidePhotoOf({ sidePhoto: { field: 'Photo' } }, cols), { photo: { field: 'Photo', side: 'left', size: 'medium', fit: 'cover' }, missing: false })
  assert.deepEqual(sidePhotoOf({ sidePhoto: { field: 'Photo', side: 'right', size: 'large', fit: 'contain' } }, cols)?.photo, { field: 'Photo', side: 'right', size: 'large', fit: 'contain' })
})

test('side photo: odd saved values fall back to the defaults', () => {
  const r = sidePhotoOf({ sidePhoto: { field: 'Photo', side: 'top', size: 'huge', fit: 'stretch' } }, cols)
  assert.deepEqual(r?.photo, { field: 'Photo', side: 'left', size: 'medium', fit: 'cover' })
})

test('side photo: a field the table lost is missing, but not while columns are still loading', () => {
  assert.equal(sidePhotoOf({ sidePhoto: { field: 'Gone' } }, cols)?.missing, true)
  assert.equal(sidePhotoOf({ sidePhoto: { field: 'Gone' } }, [])?.missing, false)
})

test('side photo: only picture fields are offered; sizes grow', () => {
  assert.deepEqual(photoFields(cols), ['Photo', 'Docs'])
  assert.ok(SIDE_SIZE.small < SIDE_SIZE.medium && SIDE_SIZE.medium < SIDE_SIZE.large)
})

test('side photo: attachment fields first, then web address fields, then text fields that hold picture links', () => {
  const more = [
    { title: 'Notes', uidt: 'LongText' }, { title: 'Pic link', uidt: 'SingleLineText' }, { title: 'Site', uidt: 'URL' },
    ...cols, { title: 'Cover', uidt: 'Formula' }, { title: 'Count', uidt: 'Number' }, { title: 'Bad', uidt: 'SingleLineText' },
  ]
  // no record loaded yet: only the field types that are sure to be pictures or addresses
  assert.deepEqual(photoFields(more), ['Photo', 'Docs', 'Site'])
  const sample = {
    Notes: 'a sentence with https://example.com/a.jpg in it', // words around the address: stays text
    'Pic link': 'https://example.com/pot.jpg',
    Cover: 'https://images.example.com/abc123',              // any https address counts when chosen as the picture
    Count: 'https://example.com/x.png',                       // not a field type that holds links
    Bad: 'http://example.com/old.jpg',                         // http pictures are never drawn
    Item: 'Teapot',
  }
  assert.deepEqual(photoFields(more, sample), ['Photo', 'Docs', 'Site', 'Pic link', 'Cover'])
  assert.deepEqual(photoFields([], sample), [])
})

test('side photo: setting options keeps the rest; choosing no field turns it off', () => {
  let l = setSidePhoto({ titleField: 'Item' }, { field: 'Photo' })
  assert.deepEqual(l, { titleField: 'Item', sidePhoto: { field: 'Photo' } })
  l = setSidePhoto(l, { size: 'small' })
  l = setSidePhoto(l, { side: 'right' })
  assert.deepEqual(l.sidePhoto, { field: 'Photo', size: 'small', side: 'right' })
  l = setSidePhoto(l, { field: 'Docs' })
  assert.deepEqual(l.sidePhoto, { field: 'Docs', size: 'small', side: 'right' })
  l = setSidePhoto(l, { field: '' })
  assert.equal(l.sidePhoto, undefined)
  assert.equal(l.titleField, 'Item')
  // an option alone, with no field chosen yet, does not create a side photo
  assert.equal(setSidePhoto({}, { size: 'large' }).sidePhoto, undefined)
})

test('record review filters: fields of several tables merged by name, first table decides the type', () => {
  const a = [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Status', uidt: 'SingleSelect' }, { title: 'Item', uidt: 'SingleLineText' }]
  const b = [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Status', uidt: 'SingleLineText' }, { title: 'Teacher', uidt: 'SingleLineText' }]
  const m = mergeColumns([a, [], b])
  assert.deepEqual(m.map((c) => c.title), ['Id', 'Status', 'Item', 'Teacher'])
  assert.equal(m.find((c) => c.title === 'Status').uidt, 'SingleSelect')
  assert.deepEqual(mergeColumns([]), [])
})

test('record review filters: a choice field shared by two tables offers both tables\' choices', () => {
  const a = [{ title: 'Status', uidt: 'SingleSelect', options: ['Active', 'Lapsed'], colors: { Active: '#0f0' } }]
  const b = [{ title: 'Status', uidt: 'SingleSelect', options: ['Pending', 'Active'], colors: { Pending: '#ff0', Active: '#00f' } }]
  const [s] = mergeColumns([a, b])
  assert.deepEqual(s.options, ['Active', 'Lapsed', 'Pending'])
  assert.deepEqual(s.colors, { Active: '#0f0', Pending: '#ff0' }) // the first table's colour wins
  assert.deepEqual(a[0].options, ['Active', 'Lapsed'])                // the tables' own field lists are not changed
})

test('cover and thumbnail pickers keep the field already chosen, even when the sample record has no picture in it', async () => {
  const { pictureFieldOptions } = await import('../src/record-core.ts')
  const cols = [{ title: 'Photo', uidt: 'Attachment' }, { title: 'Pic link', uidt: 'SingleLineText' }, { title: 'Site', uidt: 'URL' }]
  assert.deepEqual(pictureFieldOptions(cols, { 'Pic link': 'https://x.com/a.jpg' }), ['Photo', 'Site', 'Pic link'])
  assert.deepEqual(pictureFieldOptions(cols, { 'Pic link': '' }, 'Pic link'), ['Photo', 'Site', 'Pic link'])
  assert.deepEqual(pictureFieldOptions(cols, undefined, 'Photo'), ['Photo', 'Site'])
})
