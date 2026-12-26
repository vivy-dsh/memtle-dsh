import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isSubjectId } from './contracts.mjs'
import { subjectFromEnv } from './subject.mjs'

// The archive protocol requires a subject-shaped key. It identifies the local
// store, never a user or an authorization grant. Only the unified entry uses it.
export function localStorageKey(home, env) {
  if (env.DIVA_SUBJECT_RUNTIME === '1') throw Error('Use the DIVA component entries in a managed runtime')
  const dir = join(home, 'memtle')
  const file = join(dir, 'storage-key')
  const explicit = subjectFromEnv(env)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    writeFileSync(file, explicit ?? 'subject_' + randomUUID(), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const key = readFileSync(file, 'utf8')
  if (!isSubjectId(key) || (explicit && explicit !== key)) throw Error('MEMTLE storage key mismatch')
  return key
}
