// Web links in field values: which values count as links, which links are pictures, and what is never a link.
import test from 'node:test'
import assert from 'node:assert/strict'
import { hasImageLinks, httpUrl, imageLinksIn, linkLabel, linksIn, looksLikeImage, safeImageSrc } from '../src/link-core.ts'

test('only whole http(s) addresses count, never javascript:, data:, paths or hidden log-ins', () => {
  assert.equal(httpUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg')
  assert.equal(httpUrl('  http://example.com  '), 'http://example.com/')
  for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', '/nocodb/x.png', 'example.com/a.jpg', 'https://', 'https://a b.com', 'see https://x.com',
    'https://user:pw@evil.example/a.jpg', 'ftp://x.com/a.png', 'https://x.com/"onerror="', 42, null, undefined, {}])
    assert.equal(httpUrl(bad), undefined, String(bad))
})

test('pictures are told apart by file ending, format setting or picture service', () => {
  for (const yes of ['https://x.com/a.JPG', 'https://x.com/a.jpeg?w=200', 'https://x.com/p/a.webp#top', 'https://x.com/a%20b.png', 'https://x.com/img?format=png',
    'https://images.unsplash.com/photo-123?w=400', 'https://i.imgur.com/abc', 'https://lh3.googleusercontent.com/abc=s200', 'https://res.cloudinary.com/demo/image/upload/w_200,h_100/sample'])
    assert.ok(looksLikeImage(yes), yes)
  for (const no of ['https://example.com', 'https://x.com/report.pdf', 'https://x.com/a.jpg/page', 'https://x.com/?q=a.png', 'not a url'])
    assert.ok(!looksLikeImage(no), no)
})

test('a value is links only when all of it is addresses; sentences stay text', () => {
  assert.deepEqual(linksIn('https://x.com/a.jpg').map((l) => [l.url, l.image]), [['https://x.com/a.jpg', true]])
  assert.deepEqual(linksIn('https://x.com/a.jpg, https://x.com/b.png\nhttps://x.com/page').map((l) => l.image), [true, true, false])
  assert.deepEqual(linksIn(['https://x.com/a.jpg', 'https://x.com/b.jpg']).length, 2, 'a lookup of several links')
  assert.deepEqual(linksIn('["https://x.com/a.jpg"]').length, 1, 'a list sent as JSON text')
  assert.equal(linksIn('https://res.cloudinary.com/demo/image/upload/w_200,h_100/s.jpg').length, 1, 'a comma inside an address is kept')
  for (const text of ['Photo: https://x.com/a.jpg', 'hello', '', null, undefined, 12, { url: 'https://x.com/a.jpg' }, ['https://x.com/a.jpg', 'words']])
    assert.deepEqual(linksIn(text), [], JSON.stringify(text))
  assert.deepEqual(linksIn(Array(51).fill('https://x.com/a.jpg')), [], 'too many: shown as text')
})

test('the column choice: automatic, always pictures, or plain text; http pictures are links (the page only loads https ones)', () => {
  assert.deepEqual(linksIn('https://x.com/a.jpg', 'text'), [])
  assert.equal(linksIn('https://x.com/photo', 'auto')[0].image, false)
  assert.equal(linksIn('https://x.com/photo', 'picture')[0].image, true)
  assert.equal(linksIn('http://x.com/a.jpg', 'auto')[0].image, false)
  assert.equal(linksIn('http://x.com/a.jpg', 'picture')[0].image, false)
  assert.ok(hasImageLinks('https://x.com/a.jpg')); assert.ok(!hasImageLinks('https://x.com/page'))
  assert.deepEqual(imageLinksIn('https://x.com/photo http://x.com/b.jpg https://x.com/c').map((l) => l.url), ['https://x.com/photo', 'https://x.com/c'], 'a chosen picture field: every https link')
})

test('links get a short readable name', () => {
  assert.equal(linkLabel('https://www.example.com/'), 'example.com')
  assert.equal(linkLabel('https://example.com/shop/item%20one.jpg?x=1'), 'example.com › item one.jpg')
  assert.match(linkLabel('https://example.com/' + 'a'.repeat(80) + '.jpg'), /^example\.com › a{18}….{18}$/)
})

test('designed picture addresses: https or this app only', () => {
  assert.equal(safeImageSrc('https://x.com/a.jpg'), 'https://x.com/a.jpg')
  assert.equal(safeImageSrc('/nocodb/download/a.png'), '/nocodb/download/a.png')
  for (const bad of ['http://x.com/a.jpg', 'javascript:alert(1)', '//evil.example/a.png', 'data:image/svg+xml,<svg>', '', undefined])
    assert.equal(safeImageSrc(bad), undefined, String(bad))
})

test('a lookup with a blank entry still shows its links; a chosen picture field puts real pictures first', () => {
  assert.deepEqual(linksIn(['https://a.com/x.jpg', null, '', 'https://b.com/y.jpg']).map((l) => l.url), ['https://a.com/x.jpg', 'https://b.com/y.jpg'])
  assert.deepEqual(imageLinksIn('https://site.com/page https://cdn.example/y.jpg').map((l) => l.url), ['https://cdn.example/y.jpg', 'https://site.com/page'])
})
