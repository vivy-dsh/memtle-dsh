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
  readFileSync(file('./memory/src/management.js'), 'utf8'),
  'const css = ' + JSON.stringify(readFileSync(file('./memory/src/management.css'), 'utf8')),
  "window.__ModuleLoader__.load({ id: 'dsh-memtle', factory(require) {",
  '  const parts = modules.map(entry => entry.factory(require))',
  '  const [memory, palace, recap] = parts',
  "  const Management = createManagement(require('react'), palace.views, css)",
  '  return { inject: [...new Set(parts.flatMap(p => p.inject))], apply(ctx) {',
  '    memory.mount(ctx, Management)',
  '    recap.apply(ctx)',
  '  } }',
  '} })',
  '})()',
].join('\n'))
