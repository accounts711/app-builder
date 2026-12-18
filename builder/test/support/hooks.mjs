// Installs module hooks for a test file: in-thread (module.registerHooks) where Node has it, else module.register.
import * as mod from 'node:module'
export async function useHooks(file) {
  const url = new URL(file, import.meta.url)
  if (typeof mod.registerHooks === 'function') mod.registerHooks(await import(url.href))
  else mod.register(url.href)
}
