// The package root serves both library imports and the DSH plugin loader.
export * from './dsh-mempalace/src/standalone/index.mjs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { localStorageKey } from './_shared/local-storage.mjs'
import { mountMemory } from './memory/src/index.mjs'
import { mountPalace } from './dsh-mempalace/src/index.mjs'
import { readCardRecords } from './dsh-actmem-recap/src/cards.mjs'
import * as recap from './dsh-actmem-recap/src/index.mjs'

export const name = 'dsh-memtle'
export const inject = ['webServer', 'connection']

export function apply(ctx, config = {}) {
  const path = process.env.DSH_HOME?.trim() || '~/.dsh'
  const home = path === '~' ? homedir() : /^~[\\/]/.test(path) ? join(homedir(), path.slice(2)) : resolve(path)
  const key = localStorageKey(home, process.env)
  const palace = mountPalace(ctx, config.palace, key, home)
  palace.readRecentCards = () => readCardRecords(join(home, 'actmem-recap'), { limit: 5 })
  mountMemory(ctx, key, home)
  ctx.inject(recap.inject, child => recap.mountRecap(child, config.recap, home))
}

export default { name, inject, apply }
