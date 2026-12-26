import { readFileSync, writeFileSync } from 'node:fs'
const file = path => new URL(path, import.meta.url)
const factories = ['memory', 'dsh-mempalace', 'dsh-actmem-recap'].map(dir => {
  const source = readFileSync(file('./' + dir + '/src/client.js'), 'utf8')
  const hook = 'window.__ModuleLoader__.load('
  if (source.split(hook).length !== 2) throw Error('Unexpected client entry for ' + dir)
  return source.replace(hook, 'register(')
})
writeFileSync(file('./client.js'), [
  '(() => {',
  'const modules = []',
  'const register = entry => modules.push(entry)',
  ...factories,
  "window.__ModuleLoader__.load({ id: 'dsh-memtle', factory(require) {",
  '  const parts = modules.map(entry => entry.factory(require))',
  '  return { inject: [...new Set(parts.flatMap(p => p.inject))], apply(ctx) {',
  '    for (const part of parts) part.apply(ctx)',
  '  } }',
  '} })',
  '})()',
].join('\n'))
