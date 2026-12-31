// Module hooks for tests that load the browser-side data modules (nocodb.ts, timechart-data.ts, live.ts) straight from the
// TypeScript source: extensionless relative imports resolve to .ts, and the two modules that pull in the whole app (the
// server API client, attachments) are replaced by small stand-ins. Use: await useHooks('./ts-hooks.mjs') (./support/hooks.mjs).
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const STUBS = {
  api: 'export async function errorText(r, what) { return what + " " + r.status + " " + (await r.text()) }\nexport async function getBaseIds() { return [] }\nexport async function getConnections() { return [] }\nexport const findConn = (list, id) => list.find((x) => x.id === id)',
  attachments: 'export const firstImage = () => undefined',
}
export function resolve(spec, ctx, next) {
  const m = /^\.\/(api|attachments)$/.exec(spec)
  if (m && ctx.parentURL?.includes('/builder/src/')) return { url: 'stub:' + m[1], shortCircuit: true }
  if (spec.startsWith('.') && !/\.(m?js|ts|tsx|json|css)$/.test(spec)) {
    const u = new URL(spec + '.ts', ctx.parentURL)
    if (existsSync(fileURLToPath(u))) return { url: u.href, shortCircuit: true }
  }
  return next(spec, ctx)
}
export function load(url, ctx, next) {
  if (url.startsWith('stub:')) return { format: 'module', source: STUBS[url.slice(5)], shortCircuit: true }
  return next(url, ctx)
}
