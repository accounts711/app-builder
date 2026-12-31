import test from 'node:test'
import assert from 'node:assert/strict'
import { groupProblems } from '../src/direct-core.ts'

const at = (block, text) => ({ app: 'Shop', page: 'P', block, text })
test('problems are put together by reason, the biggest group first, and say what each is about', () => {
  const g = groupProblems([at('a', 'Uses a table that is gone.'), at('b', '“Total” is worked out (Rollup).'), at('c', '“Fee” is worked out (Rollup).'), at('d', '“Total” is worked out (Formula).'), at('e', '“Total” is worked out (Rollup).')])
  assert.deepEqual(g.map((x) => [x.text, x.list.map((p) => [p.block, p.about])]), [
    ['“…” is worked out (Rollup).', [['b', '“Total”'], ['c', '“Fee”'], ['e', '“Total”']]],
    ['Uses a table that is gone.', [['a', '']]],
    ['“Total” is worked out (Formula).', [['d', '']]]])
  assert.deepEqual(groupProblems([]), [])
})
