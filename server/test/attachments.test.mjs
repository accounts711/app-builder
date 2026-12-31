// Which picture exactly is taken off, lists that hold the same files, and when links run out. Names are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { bareFile, readRemove, sameFiles, takeOff } from '../attachments.mjs'
import { linksEnd } from '../pictures.mjs'

const pic = (n, more = {}) => ({ id: 'at' + n, path: `download/x/${n}.jpg`, title: 'image.jpg', size: 3, ...more })
const names = (l) => l.map((x) => x.id)
const gone = (list, ...remove) => takeOff(list, readRemove(remove))
const refused = (f, say) => assert.throws(f, (e) => e.status === 409 && say.test(e.message))

test('one of several pictures with the same name: only the one meant goes, the others stay as they were', () => {
  const list = [pic(1), pic(2, { caption: 'kept' }), pic(3)]
  assert.deepEqual(names(gone(list, { id: 'at2', path: 'download/x/2.jpg', at: 1 })), ['at1', 'at3'])
  assert.deepEqual(gone(list, { id: 'at1', at: 0 }), [list[1], list[2]]); assert.equal(list.length, 3)
  assert.deepEqual(names(gone(list, { id: 'at3', at: 0 }, { id: 'at1', at: 2 })), ['at2'], 'the place is only a hint')
  assert.deepEqual(names(gone(JSON.stringify(list), { path: 'download/x/1.jpg' })), ['at2', 'at3'], 'kept as text, by an older NocoDB without ids')
  assert.deepEqual(names(gone([{ title: 'a', url: 'https://s/1' }, { title: 'a', url: 'https://s/2', id: 'k' }], { url: 'https://s/1' })), ['k'])
})
test('the same picture twice: one entry goes, the one that was pressed', () => {
  const list = [pic(1, { n: 'a' }), pic(2), pic(1, { n: 'b' })]
  assert.deepEqual(gone(list, { id: 'at1', at: 2 }).map((x) => x.n), ['a', undefined]); assert.deepEqual(gone(list, { id: 'at1', at: 0 }).map((x) => x.n), [undefined, 'b'])
  assert.deepEqual(names(gone(list, { id: 'at1', at: 0 }, { id: 'at1', at: 2 })), ['at2']); refused(() => gone(list, { id: 'at1' }, { id: 'at1' }, { id: 'at1' }), /somebody else/)
})
test('a picture that is no longer there is said, never passed over', () => {
  refused(() => gone([pic(1)], { id: 'at9', path: 'download/x/9.jpg' }), /somebody else/); refused(() => gone(null, { id: 'at1' }), /somebody else/)
  refused(() => gone([pic(5, { path: 'download/x/1.jpg' })], { id: 'at1', path: 'download/x/1.jpg' }), /somebody else/)
})
test('a page from before: a name works while only one picture has it', () => {
  assert.deepEqual(names(gone([pic(1), pic(2, { title: 'cup.jpg' })], 'cup.jpg')), ['at1'])
  refused(() => gone([pic(1), pic(2)], 'image.jpg'), /2 pictures here are called “image.jpg”/); refused(() => gone([pic(1), pic(2)], 'image.jpg', 'image.jpg'), /2 pictures/); refused(() => gone([pic(1)], 'vase.jpg'), /somebody else/)
  assert.deepEqual(names(gone([pic(1), pic(2)], 'download/x/1.jpg')), ['at2'])
  for (const bad of [{}, { at: 1 }, 5, null, '', { id: 7 }]) assert.throws(() => readRemove([bad]), (e) => e.status === 400)
  assert.deepEqual(readRemove(undefined), [])
})
test('the same files, whatever links and ids they have now', () => {
  assert.ok(sameFiles([pic(1, { signedPath: 'a' })], [pic(1, { id: 'new', signedPath: 'b' })])); assert.ok(sameFiles(null, [])); assert.ok(!sameFiles([pic(1), pic(2)], [pic(2), pic(1)])); assert.ok(!sameFiles([pic(1)], [pic(1, { title: 'renamed' })]))
  assert.deepEqual(bareFile(pic(1, { signedPath: 'a', signedUrl: 'b', thumbnails: {}, icon: 'kept' })), pic(1, { icon: 'kept' }))
})
test('when links run out: NocoDB’s own, and those of outside storage', () => {
  assert.equal(linksEnd([{ signedPath: 'dltemp/a/1700000002000/x.jpg', thumbnails: { tiny: { signedPath: 'dltemp/b/1700000001000/y.jpg' } } }]), 1700000001000)
  assert.equal(linksEnd([{ signedUrl: 'https://s/x.jpg?X-Amz-Date=20260102T030405Z&X-Amz-Expires=60&X-Amz-Signature=q' }]), Date.UTC(2026, 0, 2, 3, 5, 5))
  assert.equal(linksEnd([{ signedUrl: 'https://s/x.jpg?Expires=1700000000&Signature=q' }]), 1700000000000); assert.equal(linksEnd([{ url: 'https://s/x.jpg' }]), undefined)
})
