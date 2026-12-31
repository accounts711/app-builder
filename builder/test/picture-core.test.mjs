// Which picture is meant when names repeat, and asking once for new links for all pictures that need them. Names are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createPictureLinks, filesIn, isSigned, refsOf } from '../src/picture-core.ts'

const plain = (n) => ({ id: 'at' + n, path: `download/${n}.jpg`, title: 'image.jpg' })
const signed = (n, k = 1) => ({ ...plain(n), signedPath: `dltemp/${k}/${n}.jpg`, thumbnails: { small: { signedPath: `dltemp/${k}/s/${n}.jpg` } } })

test('pictures with the same name have keys of their own, the same picture twice too', () => {
  const r = refsOf([plain(1), plain(2), plain(1), { url: 'https://s/3.jpg', title: 'image.jpg' }])
  assert.equal(new Set(r.map((x) => x.key)).size, 4)
  assert.deepEqual(r[2].ref, { id: 'at1', path: 'download/1.jpg', at: 2 }); assert.deepEqual(r[3].ref, { url: 'https://s/3.jpg', at: 3 })
})
test('what counts as files', () => {
  assert.equal(filesIn([plain(1)]).length, 1); assert.equal(filesIn(JSON.stringify([plain(1)])).length, 1)
  for (const v of ['[note] {x}', '[{broken', ['a'], [], null, 5, [{ Id: 1 }]]) assert.deepEqual(filesIn(v), [])
  assert.ok(isSigned(signed(1)) && !isSigned(plain(1)))
})
test('many pictures ask one question, and what comes back is used by all', async () => {
  const asked = [], l = createPictureLinks({ gather: 1, ask: async (...a) => { asked.push(a); return a[3].map((k) => ({ Id: Number(k), Pics: [signed(k)] })) } })
  l.note('c', 't', 'Id', [1, 2, 3].map((k) => ({ Id: k, Name: 'Mug', Pics: [plain(k)] })))
  const got = await Promise.all([1, 2, 3, 1].map((k) => l.want('c', `download/${k}.jpg`)))
  assert.deepEqual(got.map((o) => o.signedPath), ['dltemp/1/1.jpg', 'dltemp/1/2.jpg', 'dltemp/1/3.jpg', 'dltemp/1/1.jpg'])
  assert.deepEqual(asked, [['c', 't', 'Id', ['1', '2', '3'], ['Pics']]])
  await l.want('c', 'download/2.jpg'); assert.equal(asked.length, 1, 'known already'); assert.equal(await l.want('other', 'download/2.jpg'), undefined, 'another connection'); assert.equal(await l.want('c', 'download/9.jpg'), undefined)
})
test('a link that was refused is asked for again; one question at a time for the same record', async () => {
  let k = 0; const l = createPictureLinks({ gather: 0, ask: async () => { k++; await new Promise((r) => setTimeout(r, 10)); return [{ Id: 1, Pics: [signed(1, k), signed(2, k)] }] } })
  l.note(undefined, 't', 'Id', [{ Id: 1, Pics: [signed(1), signed(2)] }])
  const first = await l.want(undefined, 'download/1.jpg'); assert.equal(first.signedPath, 'dltemp/1/1.jpg')
  const again = l.want(undefined, 'download/1.jpg', '/nocodb/dltemp/1/s/1.jpg'); await new Promise((r) => setTimeout(r, 3)); const other = l.want(undefined, 'download/2.jpg', '/nocodb/dltemp/1/2.jpg')
  assert.deepEqual([(await again).signedPath, (await other).signedPath, k], ['dltemp/2/1.jpg', 'dltemp/2/2.jpg', 2])
})
test('no answer, no links and records not known yet', async () => {
  const down = createPictureLinks({ gather: 0, ask: async () => { throw new Error('down') } }); down.note('c', 't', 'Id', [{ Id: 1, Pics: [plain(1)] }])
  assert.equal(await down.want('c', 'download/1.jpg'), undefined); assert.equal(down.busy, false); assert.ok(down.signs('c'))
  const older = createPictureLinks({ gather: 0, ask: async () => [{ Id: 1, Pics: [plain(1)] }] }); older.note('c', 't', 'Id', [{ Id: 1, Pics: [plain(1)] }])
  await older.want('c', 'download/1.jpg'); assert.equal(older.signs('c'), false, 'an older NocoDB: nobody asks again'); assert.ok(older.signs('d'))
  const late = createPictureLinks({ gather: 0, ask: async () => [{ Id: 1, Pics: [signed(1)] }] })
  late.noting(new Promise((r) => setTimeout(r, 5)).then(() => late.note('c', 't', 'Id', [{ Id: 1, Pics: [plain(1)] }])))
  assert.ok(await late.want('c', 'download/1.jpg')); await late.settled(); assert.equal(late.busy, false)
})
