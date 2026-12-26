import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openMemory } from 'dsh-memtle'

const home = mkdtempSync(join(tmpdir(), 'memtle-demo-'))
const memory = await openMemory({ home })
try {
  await memory.observe({ id: 'u101', text: 'KT-31 的试用期限是三日。', at: '2026-01-02' })
  await memory.observe({ id: 'u102', text: 'AK-78 的试用期限是五日。', at: '2026-01-04' })
  const result = await memory.recall({ question: 'KT-31 和 AK-78 的试用期限差多少？' })
  for (const source of result.evidence) console.log(source.id, source.text)
} finally {
  memory.close()
}
