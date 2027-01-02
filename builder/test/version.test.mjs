import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { VERSION } from '../src/version.ts'

test('the version is a real day and a number, and Settings shows it', () => {
  const m = /^(\d{4}-\d{2}-\d{2})\.([1-9]\d*)$/.exec(VERSION); assert.ok(m, VERSION); assert.equal(new Date(m[1] + 'T00:00:00Z').toISOString().slice(0, 10), m[1])
  assert.match(readFileSync(new URL('../src/Settings.tsx', import.meta.url), 'utf8'), /App builder version <b>\{VERSION\}<\/b>/)
})
