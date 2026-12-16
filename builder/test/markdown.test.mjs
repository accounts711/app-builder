// The text element's Markdown reader: what it understands, and what it refuses to turn into HTML. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMarkdown, parseInline, plainText, safeHref } from '../src/markdown.ts'

test('headings, paragraphs and line breaks', () => {
  const b = parseMarkdown('# Today\n\nSome words\non two lines\n\n## Kiln ##\n### Small')
  assert.equal(b.length, 4)
  assert.deepEqual(b[0], { k: 'heading', level: 1, children: [{ k: 'text', text: 'Today' }] })
  assert.equal(b[1].k, 'paragraph')
  assert.deepEqual(b[1].children, [{ k: 'text', text: 'Some words' }, { k: 'br' }, { k: 'text', text: 'on two lines' }])
  assert.deepEqual(b[2], { k: 'heading', level: 2, children: [{ k: 'text', text: 'Kiln' }] })
  assert.equal(b[3].level, 3)
  assert.equal(parseMarkdown('####### not a heading')[0].k, 'paragraph') // only up to ###
  assert.deepEqual(parseMarkdown(''), [])
})

test('bold, italic and inline code', () => {
  assert.deepEqual(parseInline('a **bold** and *soft* `code` end'), [
    { k: 'text', text: 'a ' }, { k: 'strong', children: [{ k: 'text', text: 'bold' }] }, { k: 'text', text: ' and ' },
    { k: 'em', children: [{ k: 'text', text: 'soft' }] }, { k: 'text', text: ' ' }, { k: 'code', text: 'code' }, { k: 'text', text: ' end' },
  ])
  assert.deepEqual(parseInline('2 * 3 * 4'), [{ k: 'text', text: '2 ' }, { k: 'em', children: [{ k: 'text', text: ' 3 ' }] }, { k: 'text', text: ' 4' }])
  assert.deepEqual(parseInline('lonely ** stays'), [{ k: 'text', text: 'lonely ** stays' }])
  assert.deepEqual(parseInline('\\*not italic\\*'), [{ k: 'text', text: '*not italic*' }]) // a backslash keeps the mark as text
  assert.equal(plainText(parseInline('**Painted** 🖌️ *today*')), 'Painted 🖌️ today') // emoji pass straight through
})

test('bullet and numbered lists', () => {
  const b = parseMarkdown('- one\n- **two**\n  more of two\n\n1. first\n2) second\ntext after')
  assert.equal(b[0].k, 'list'); assert.equal(b[0].ordered, false); assert.equal(b[0].items.length, 2)
  assert.deepEqual(b[0].items[1], [{ k: 'strong', children: [{ k: 'text', text: 'two' }] }, { k: 'br' }, { k: 'text', text: 'more of two' }])
  assert.equal(b[1].k, 'list'); assert.equal(b[1].ordered, true); assert.deepEqual(b[1].items.map(plainText), ['first', 'second'])
  assert.deepEqual(b[2], { k: 'paragraph', children: [{ k: 'text', text: 'text after' }] })
})

test('links: only http, https and mailto survive', () => {
  assert.deepEqual(parseInline('see [the site](https://example.com/a?b=1)'), [
    { k: 'text', text: 'see ' }, { k: 'link', href: 'https://example.com/a?b=1', children: [{ k: 'text', text: 'the site' }] },
  ])
  assert.equal(parseInline('[mail](mailto:hi@example.com)')[0].href, 'mailto:hi@example.com')
  // dangerous or odd addresses are dropped, but their words are kept
  assert.deepEqual(parseInline('[click](javascript:alert(1))'), [{ k: 'text', text: 'click' }])
  assert.deepEqual(parseInline('[x](data:text/html,hi)'), [{ k: 'text', text: 'x' }])
  assert.deepEqual(parseInline('[x](/relative)'), [{ k: 'text', text: 'x' }])
  assert.equal(safeHref(' https://a.b '), 'https://a.b')
  assert.equal(safeHref('HTTP://A.B'), 'HTTP://A.B')
  assert.equal(safeHref('javascript:x'), undefined)
  assert.equal(safeHref('https://a.b/"onclick=x'), undefined)
})

test('raw HTML is never understood: it stays as text', () => {
  const b = parseMarkdown('<script>alert(1)</script>\n<b>bold?</b> & <img src=x onerror=alert(1)>')
  assert.equal(b.length, 1)
  assert.equal(b[0].k, 'paragraph')
  const kinds = new Set(b[0].children.map((n) => n.k))
  assert.deepEqual([...kinds].sort(), ['br', 'text'])
  assert.equal(plainText(b[0].children), '<script>alert(1)</script>\n<b>bold?</b> & <img src=x onerror=alert(1)>')
})
