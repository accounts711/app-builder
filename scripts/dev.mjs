// Runs the API server (8787) and the Vite dev server (5190, proxies /api /nocodb /n8n to the API server).
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// The API server always uses 8787 in development (the front end proxies to it), even if PORT is set by a launcher.
const run = (cmd, args, cwd, env = process.env) => spawn(cmd, args, { cwd, stdio: 'inherit', env })
const server = run(process.execPath, ['--watch', 'server/index.mjs'], root, { ...process.env, PORT: '8787' })
const web = run(process.execPath, [resolve(root, 'builder/node_modules/vite/bin/vite.js'), '--port', '5190', '--strictPort'], resolve(root, 'builder'))
const stop = () => { server.kill(); web.kill() }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
server.on('exit', (c) => { if (c) { console.error('API server stopped'); stop(); process.exit(c) } })
web.on('exit', (c) => { stop(); process.exit(c ?? 0) })
