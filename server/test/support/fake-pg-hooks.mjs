// Module hooks for tests: `import('pg')` gets the fake in fake-pg.mjs.
export function resolve(spec, ctx, next) {
  if (spec === 'pg') return { url: new URL('./fake-pg.mjs', import.meta.url).href, shortCircuit: true }
  return next(spec, ctx)
}
