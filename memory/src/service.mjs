import { appendFileSync, closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { renameSyncWithRetry } from './rename-retry.mjs'
import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { setImmediate as yieldToLoop } from 'node:timers/promises'
import { ACTMEM_SCHEMA_VERSION, ActMemError, anchorCard, bumpRevision, inspectActMem, readRelations } from './actmem.mjs'
import { createArchiveOutbox, normalizeArchiveOutConfig } from './archive-out.mjs'
import { createPendingPinStore, PendingPinError, PIN_QUOTA } from './pending-pins.mjs'
import { isSubjectId } from '../../_shared/contracts.mjs'
import { resolveSubject } from '../../_shared/subject.mjs'
import {
  addManualMemory, archiveDecayedToFull, archiveRetiredToFull, buildCardEntryRecord, clearFirstMeeting, compactMemoryCard, createEmptyCard,
  designateFirstMeeting, ensureFullArchiveStatsAsync, fullMemoryCardStatus, ingestBiliEntries, ingestInboxLines, loadMemoryCard, maintainMemoryCard, memoryCardStatus, mergeMemories,
  filterMemoryRecords, isQqConversationKey, needsDailyDecay, normalizeCard, normalizeMemoryCardConfig, readArchiveRecordPage, recallFullMemoryAsync, redactForMemory, refreshInitialState, renderMemoryCard, resolveMemoryCardPaths, saveFullMemoryCard, saveMemoryCardOutputs, sessionAnchor,
} from './card-engine.mjs'

function atomicJson(file, value) {
  const temp = `${file}.${randomUUID()}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  renameSyncWithRetry(temp, file)
}

/**
 * 常驻配额口径（BILI/FIRST S1）：**未退役**的 pinned 记录才占「常驻位」。
 * decidePin 配额检查、cardRecallView.pinnedTotal、pendingPins().pinnedCount 三处统一走这里，
 * 避免出现「已常驻 6/5（含 retired）」与召回头「常驻 4/5」并存的口径漂移。
 * 不按平台/可见性过滤（那是显示层的事，见 card-prompt 的 filterMemoryRecords）。
 */
export function pinnedInUse(records) {
  return (Array.isArray(records) ? records : []).filter(record => record && record.pinned === true && !record.retiredAt)
}

/** Owns all writes to the memory card and event journal. */
export function createMemoryService({ stateDir, qqConfigFile = null, subject = null, archiveSend = null, drainOnEntry = false, enforcePinQuota = false, now = () => Date.now() }) {
  if (!stateDir) throw new Error('Memory state directory is required')
  const paths = resolveMemoryCardPaths(join(stateDir, 'data'))
  const configFile = join(stateDir, 'config.json')
  const eventsFile = join(paths.dir, 'events.jsonl')
  const cursorFile = join(paths.dir, 'events-cursor.json')
  const legacyMarker = join(paths.dir, 'legacy-imported.json')
  const legacyInflight = join(paths.dir, 'legacy-import-inflight.json')
  const journalInflight = join(paths.dir, 'events-inflight.json')
  const manualActionFile = join(paths.dir, 'manual-action-pending.json')
  const settingsPending = join(paths.dir, 'settings-pending.json')
  const restorePending = join(paths.dir, 'restore-pending.json')
  const pendingPins = createPendingPinStore({ stateDir: paths.dir, now })
  const backupDir = join(stateDir, 'backups')
  let chain = Promise.resolve()
  let featureChain = Promise.resolve()
  let subjectCache = null
  let actmemMigrationBackedUp = false
  let outputsReady = false
  let journalCache = null
  let closing = false
  let disposePromise = null
  const shutdown = new AbortController()
  async function prepareLegacyArchive() {
    if (!existsSync(paths.fullJson) || existsSync(paths.fullJsonl)) return
    await new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./legacy-archive-worker.mjs', import.meta.url), { workerData: { paths }, resourceLimits: { maxOldGenerationSizeMb: 512 } })
      let result
      worker.once('message', value => { result = value })
      worker.once('error', reject)
      worker.once('exit', code => {
        if (code !== 0) reject(new Error(`旧版归档转换工作线程退出（${code}），原文件已保留`))
        else if (!result?.ok) reject(new Error(result?.error || '旧版归档转换失败，原文件已保留'))
        else resolve()
      })
    })
  }
  const serial = (task, { prepareArchive = true } = {}) => {
    if (closing) return Promise.reject(new Error('记忆插件已关闭'))
    const run = async () => { if (prepareArchive) { await prepareLegacyArchive(); await ensureFullArchiveStatsAsync(paths) } return task() }
    const result = chain.then(run, run)
    chain = result.catch(() => {})
    return result
  }
  const featureSerial = task => {
    if (closing) return Promise.reject(new Error('记忆插件已关闭'))
    const result = featureChain.then(task, task)
    featureChain = result.catch(() => {})
    return result
  }
  const readConfigFile = () => {
    if (!existsSync(configFile)) return {}
    const value = JSON.parse(readFileSync(configFile, 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('记忆配置格式无效')
    return value
  }
  const archiveOutbox = archiveSend
    ? createArchiveOutbox({
      stateDir,
      ledgerJsonl: paths.retiredJsonl,
      config: () => { try { return readConfigFile().archiveOut ?? {} } catch { return {} } },
      subject: ensureSubject,
      send: archiveSend,
      log: message => console.warn(message),
      now,
    })
    : null
  const config = () => {
    if (!existsSync(configFile)) return normalizeMemoryCardConfig({ notifyOwner: false })
    return normalizeMemoryCardConfig(JSON.parse(readFileSync(configFile, 'utf8')).memoryCard ?? {})
  }
  // cardInjection 段：记忆卡 runtime context 投递的开关与范围（默认关），见 card-prompt.mjs。
  let cardPromptRevision = 0
  const injectionConfig = () => {
    try { return readConfigFile().cardInjection ?? {} } catch { return {} }
  }
  const card = () => {
    const value = loadMemoryCard(paths)
    if (!value && existsSync(paths.json)) throw new Error('Memory card is corrupt; restore a backup before modifying it')
    return value || createEmptyCard()
  }
  const sessionMapFile = qqConfigFile ? join(dirname(qqConfigFile), 'state', 'sessions.json') : null
  function qqRuntimeSharing() {
    try {
      const raw = JSON.parse(readFileSync(qqConfigFile, 'utf8'))
      const ids = value => Array.isArray(value) ? [...new Set(value.map(item => String(item ?? '').trim()).filter(id => /^\d+$/.test(id)))] : []
      const owner = String(raw.ownerQQ ?? '').trim()
      return {
        ownerPrivateKey: /^\d+$/.test(owner) ? `private:${owner}` : '',
        privateAllowedGroups: ids(raw.allow?.groups),
        privateDeniedGroups: ids(raw.deny?.groups),
        allowAllWhenEmpty: raw.allowAllWhenEmpty === true,
      }
    } catch { return {} }
  }
  function cardPromptConversationKey(agentId) {
    const target = String(agentId ?? '').trim()
    if (!target || !sessionMapFile) return ''
    try {
      const raw = JSON.parse(readFileSync(sessionMapFile, 'utf8'))
      if (!raw?.sessions || typeof raw.sessions !== 'object' || Array.isArray(raw.sessions)) return ''
      const matches = Object.entries(raw.sessions).filter(([key, sessionId]) => isQqConversationKey(key) && String(sessionId ?? '') === target)
      return matches.length === 1 ? matches[0][0] : ''
    } catch { return '' }
  }
  async function ensureSubject() {
    if (subjectCache) return subjectCache
    const resolve = subject ?? (() => resolveSubject({ env: process.env }))
    const value = await resolve()
    if (!isSubjectId(value)) {
      const error = new Error(`主体 ID 无效：${JSON.stringify(value)}`)
      error.code = 'SUBJECT_UNAVAILABLE'
      error.hint = '确认 dsh-diva-core 已启动并完成主体初始化，然后重试'
      throw error
    }
    subjectCache = value
    return value
  }
  async function prepareActMem() {
    const subjectId = await ensureSubject()
    const current = card()
    const inspection = inspectActMem(current, subjectId)
    if (inspection.legacyRecords && current.records.length && !actmemMigrationBackedUp) {
      backupCard()
      actmemMigrationBackedUp = true
    }
    anchorCard(current, { subjectId })
    return { subjectId, card: current, inspection }
  }
  // 渲染读的是活卡或注入文件。
  function platformCardSource(platform) {
    return platform === 'bili' ? paths.promptBili : paths.promptQq
  }
  function fileStamp(file) {
    try { const info = statSync(file); return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` }
    catch (error) { return error?.code === 'ENOENT' ? 'missing' : `error:${error?.code ?? 'unknown'}` }
  }
  function cardVersion() {
    return createHash('sha256').update([paths.json, configFile, eventsFile].map(fileStamp).join('|')).digest('hex')
  }
  function platformCardFingerprint(platform, conversationKey = '') {
    const files = platform === 'qq'
      ? [paths.json, configFile, qqConfigFile, sessionMapFile].filter(Boolean)
      : [platformCardSource(platform)]
    return JSON.stringify([platform, conversationKey, files.map(fileStamp)])
  }
  function platformCardText(platform, conversationKey = '', { compact = false } = {}) {
    if (config().enabled === false) return ''
    if (!existsSync(paths.json)) return ''
    // 没拿到 QQ 会话 key 不代表「没东西给这个会话看」：`local` 记录（归队简报）
    // 不绑定任何会话，任何本机会话都读得到。过滤交给 filterMemoryRecords，
    // 它会放行无归属的 local，同时挡住有 conversationKey 的记录。
    // `cardInjection.genericFallback === false` 可显式关掉这个回退。
    if (platform === 'qq' && !isQqConversationKey(conversationKey)
      && injectionConfig().genericFallback === false) return ''
    if (platform === 'qq' || platform === 'all') {
      const current = card(), cfg = config()
      return renderMemoryCard(current, {
        config: cfg, platform, conversationKey, compact,
        runtimeSharing: platform === 'qq' ? qqRuntimeSharing() : {},
        maxChars: platform === 'bili' ? cfg.injectMaxChars.bili : cfg.injectMaxChars.qq,
      }).trim()
    }
    const file = platformCardSource(platform)
    return existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  }
  function journalSnapshot() {
    try { const st = statSync(eventsFile); return { fingerprint: `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`, identity: `${st.dev}:${st.ino}`, size: st.size } }
    catch (error) { if (error.code === 'ENOENT') return { fingerprint: 'missing', identity: null, size: 0 }; throw error }
  }
  function journalFingerprint() { return journalSnapshot().fingerprint }
  function journalCursor() {
    const cursor = existsSync(cursorFile) ? JSON.parse(readFileSync(cursorFile, 'utf8')).count : 0
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('Memory event cursor is invalid')
    return cursor
  }
  function bloomPositions(platform, id) {
    const hash = createHash('sha256').update(JSON.stringify([platform, id])).digest()
    const first = hash.readUInt32LE(0), step = hash.readUInt32LE(4) | 1
    return [0, 1, 2, 3].map(index => ((first + Math.imul(index, step)) >>> 0) % (512 * 1024 * 8))
  }
  function bloomAdd(bits, platform, id) { for (const n of bloomPositions(platform, id)) bits[n >>> 3] |= 1 << (n & 7) }
  function bloomMaybe(bits, platform, id) { return bloomPositions(platform, id).every(n => (bits[n >>> 3] & (1 << (n & 7))) !== 0) }
  async function* readEvents(start = 0) {
    let handle
    try { handle = await fs.promises.open(eventsFile, 'r') }
    catch (error) { if (error.code === 'ENOENT') return; throw error }
    try {
      const size = (await handle.stat()).size
      if (size) {
        const last = Buffer.alloc(1)
        if ((await handle.read(last, 0, 1, size - 1)).bytesRead !== 1 || last[0] !== 10) throw new Error('Memory event journal is incomplete; restore or repair the journal')
      }
      if (!Number.isSafeInteger(start) || start < 0 || start > size) throw new Error('Memory event cursor is invalid')
      if (start > 0) { const previous = Buffer.alloc(1); if ((await handle.read(previous, 0, 1, start - 1)).bytesRead !== 1 || previous[0] !== 10) throw new Error('Memory event cursor is invalid') }
      if (start === size) return
      let carry = Buffer.alloc(0), offset = start
      const decoder = new TextDecoder('utf-8', { fatal: true })
      const stream = handle.createReadStream({ start, end: size - 1, highWaterMark: 64 * 1024, autoClose: false })
      for await (const chunk of stream) {
        const bytes = carry.length ? Buffer.concat([carry, chunk]) : chunk
        let begin = 0, newline
        while ((newline = bytes.indexOf(10, begin)) !== -1) {
          const line = bytes.subarray(begin, newline); offset += line.length + 1; begin = newline + 1
          if (line.length > 16 * 1024 * 1024) throw new Error('Memory event journal contains an oversized record')
          if (line.length) {
            const text = decoder.decode(line)
            if (text.length > 4 * 1024 * 1024) throw new Error('Memory event journal contains an oversized record')
            yield { event: JSON.parse(text), endOffset: offset }
          }
        }
        carry = bytes.subarray(begin)
        if (carry.length > 16 * 1024 * 1024) throw new Error('Memory event journal contains an oversized record')
      }
      if (carry.length) throw new Error('Memory event journal is incomplete; restore or repair the journal')
    } finally { await handle.close() }
  }
  async function validatedJournal() {
    const fingerprint = journalFingerprint(), cursor = journalCursor()
    if (journalCache && journalCache.fingerprint === fingerprint && journalCache.cursor === cursor) return journalCache
    const bits = Buffer.alloc(512 * 1024)
    let total = 0, cursorOffset = 0
    for await (const { event, endOffset } of readEvents()) {
      if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('Memory event journal contains an invalid record')
      total++
      if (total === cursor) cursorOffset = endOffset
      if (typeof event.platform === 'string' && typeof event.id === 'string') bloomAdd(bits, event.platform, event.id)
    }
    if (journalFingerprint() !== fingerprint) throw new Error('Memory event journal changed while reading')
    if (cursor > total) throw new Error('Memory event cursor is invalid')
    journalCache = { fingerprint, cursor, cursorOffset, total, bits }
    return journalCache
  }
  async function* legacyInboxLines(files, { start = 0 } = {}) {
    for (const file of files) {
      const handle = await fs.promises.open(file, 'r')
      try {
        const decoder = new TextDecoder('utf-8', { fatal: true })
        let carry = Buffer.alloc(0)
        const decode = bytes => {
          if (bytes.length > 16 * 1024 * 1024) throw new Error('Legacy memory inbox contains an oversized record')
          const line = decoder.decode(bytes)
          if (line.length > 4 * 1024 * 1024) throw new Error('Legacy memory inbox contains an oversized record')
          return line
        }
        for await (const chunk of handle.createReadStream({ start, highWaterMark: 64 * 1024, autoClose: false })) {
          const bytes = carry.length ? Buffer.concat([carry, chunk]) : chunk
          let start = 0, end
          while ((end = bytes.indexOf(10, start)) !== -1) {
            const line = decode(bytes.subarray(start, end)); start = end + 1
            if (line) { JSON.parse(line); yield line }
          }
          carry = bytes.subarray(start)
          if (carry.length > 16 * 1024 * 1024) throw new Error('Legacy memory inbox contains an oversized record')
        }
        if (carry.length) { const line = decode(carry); JSON.parse(line); yield line }
      } finally { await handle.close() }
    }
  }
  function archiveSnapshot() {
    try { const st = statSync(paths.fullJsonl); return { identity: `${st.dev}:${st.ino}`, size: st.size } }
    catch (error) { if (error.code === 'ENOENT') return { identity: null, size: 0 }; throw error }
  }
  async function recoverArchive(inflight, inboxLines, entries, cfg, transform = null) {
    const preview = card()
    const evicted = []
    ingestBiliEntries(preview, entries, cfg, inflight.now, evicted)
    ingestInboxLines(preview, inboxLines, cfg, inflight.now, evicted)
    const candidates = new Set([...evicted, ...preview.records].filter(record => record.id && !record.fullArchivedAt).map(record => record.id))
    if (transform) {
      transform(preview, evicted)
      for (const record of [...evicted, ...preview.records]) if (record.id && !record.fullArchivedAt) candidates.add(record.id)
    }
    const existing = new Set(), { size: offset, identity } = inflight.archive
    if (existsSync(paths.fullJsonl)) {
      const before = statSync(paths.fullJsonl)
      if (before.size < offset || (identity !== null && `${before.dev}:${before.ino}` !== identity)) throw new Error('Memory archive changed during recovery')
      if (before.size) {
        const handle = await fs.promises.open(paths.fullJsonl, 'r')
        try {
          const last = Buffer.alloc(1); await handle.read(last, 0, 1, before.size - 1)
          if (last[0] !== 10) throw new Error('Memory archive is incomplete; preserve and repair it before recovery')
          if (offset) { await handle.read(last, 0, 1, offset - 1); if (last[0] !== 10) throw new Error('Memory archive recovery offset is invalid') }
        } finally { await handle.close() }
        if (offset < before.size) for await (const line of legacyInboxLines([paths.fullJsonl], { start: offset })) { const record = JSON.parse(line); if (candidates.has(record?.id)) existing.add(record.id) }
        const after = statSync(paths.fullJsonl)
        if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('Memory archive changed during recovery')
      }
      await ensureFullArchiveStatsAsync(paths, Date.now(), { force: true })
    } else if (identity !== null || offset !== 0) throw new Error('Memory archive disappeared during recovery')
    return existing
  }
  async function importLegacy(subjectId = null) {
    const actmemSubject = subjectId ?? await ensureSubject()
    const inboxSources = () => {
      const rotations = readdirSync(paths.dir).filter(name => /^memory-inbox\.jsonl\.\d+$/.test(name))
      rotations.sort((a, b) => {
        const left = BigInt(a.slice(a.lastIndexOf('.') + 1)), right = BigInt(b.slice(b.lastIndexOf('.') + 1))
        return left === right ? (a < b ? -1 : a > b ? 1 : 0) : left > right ? -1 : 1
      })
      return [...rotations.map(name => join(paths.dir, name)), paths.inbox]
    }
    const sources = inboxSources(), snapshots = [], identities = []
    const fingerprint = file => {
      try { const st = statSync(file); return `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}` }
      catch (error) { if (error.code === 'ENOENT') return 'missing'; throw error }
    }
    const sourcesChanged = () => {
      const current = inboxSources()
      return current.length !== sources.length || current.some((file, index) => file !== sources[index] || fingerprint(file) !== identities[index])
    }
    try {
      for (const source of sources) {
        const before = fingerprint(source); identities.push(before)
        if (before === 'missing') continue
        const temporary = join(paths.dir, `.legacy-inbox-${randomUUID()}.tmp`)
        snapshots.push(temporary)
        await fs.promises.copyFile(source, temporary, fs.constants.COPYFILE_EXCL)
        await fs.promises.chmod(temporary, 0o600)
        if (fingerprint(source) !== before) throw new Error('Legacy memory inbox changed during import')
      }
      const hash = createHash('sha256'); let lineCount = 0
      for await (const line of legacyInboxLines(snapshots)) {
        hash.update(`${Buffer.byteLength(line)}:`).update(line)
        lineCount++
      }
      const bili = []
      hash.update('\0bili:').update(JSON.stringify(bili))
      const digest = hash.digest('hex'), checkpoint = card().meta.legacyImport
      const maxBatches = Math.ceil(Math.max(lineCount, bili.length) / 250)
      if (checkpoint && (checkpoint.digest !== digest || !Number.isSafeInteger(checkpoint.batches) || checkpoint.batches < 0 || checkpoint.batches > maxBatches)) {
        throw new Error('Legacy memory import changed after partial progress; restore the original source before retrying')
      }
      const completed = checkpoint?.batches ?? 0
      let inflight = existsSync(legacyInflight) ? JSON.parse(readFileSync(legacyInflight, 'utf8')) : null
      if (inflight && (inflight.digest !== digest || !Number.isSafeInteger(inflight.batch) || inflight.batch < 1 || inflight.batch > maxBatches || !Number.isSafeInteger(inflight.now) || typeof inflight.config !== 'string' || !inflight.archive || !Number.isSafeInteger(inflight.archive.size) || inflight.archive.size < 0 || !('identity' in inflight.archive))) throw new Error('Legacy memory import recovery marker is invalid or the source changed')
      if (inflight && inflight.batch <= completed) { await fs.promises.rm(legacyInflight); inflight = null }
      if (inflight && inflight.batch !== completed + 1) throw new Error('Legacy memory import recovery marker does not match the card')
      if (sourcesChanged()) throw new Error('Legacy memory inbox changed during import')
      let batch = [], start = 0
      const flush = async () => {
        const batches = start / 250 + 1
        if (batches > completed) {
          const cfg = config(), currentConfig = JSON.stringify(cfg), entries = bili.slice(start, start + 250)
          let existingArchiveIds = null
          if (inflight) {
            if (inflight.batch !== batches || inflight.config !== currentConfig) throw new Error('Legacy memory import configuration changed during recovery')
            existingArchiveIds = await recoverArchive(inflight, batch, entries, cfg)
          } else {
            inflight = { digest, batch: batches, now: Date.now(), config: currentConfig, archive: archiveSnapshot() }
            atomicJson(legacyInflight, inflight)
          }
          maintainMemoryCard({ paths, config: cfg, fullPaths: paths, inboxLines: batch, biliEntries: entries, now: inflight.now, existingArchiveIds, legacyImportCheckpoint: { digest, batches }, actmem: { subjectId: actmemSubject } })
          await fs.promises.rm(legacyInflight)
          inflight = null
        }
        start += 250; batch = []
      }
      for await (const line of legacyInboxLines(snapshots)) {
        batch.push(line)
        if (batch.length === 250) { await flush(); await yieldToLoop() }
      }
      if (batch.length) { await flush(); await yieldToLoop() }
      while (start < bili.length) { await flush(); await yieldToLoop() }
      if (sourcesChanged()) throw new Error('Legacy memory inbox changed during import')
      atomicJson(legacyMarker, { importedAt: new Date().toISOString() })
    } finally {
      for (const file of snapshots) await fs.promises.rm(file, { force: true })
    }
  }
  function applyManualAction(current, action, payload, cfg, now, evicted = null, retired = null) {
    let outcome = { ok: true }
    if (action === 'add') {
      // 摘要卡写入不脱敏（主人 2026-12-11 拍板：允许存储密钥/证件/原话，用户提 issue 再改）。
      // `raw` 只由记忆卡写入路径设置，其它 add 调用方仍走原来的脱敏。
      const text = payload.raw === true
        ? String(payload.text ?? '')
        : redactForMemory(payload.text, { scope: payload.scope === 'bili' || payload.scope === 'shared' ? 'bili' : 'qq' })
      // 宫殿条目先落归档账本、后加卡：卡写失败时最坏是多一条条目，绝不会出现「卡指向不存在的 id」。
      if (payload.entry && retired) {
        const entry = buildCardEntryRecord({
          entryId: payload.entry.id || payload.entryId,
          text: payload.entry.text,
          topic: payload.entry.topic,
          room: payload.room,
          turn: payload.entry.turn,
          at: now,
          sessionId: payload.sessionId,
        }, now)
        if (entry) retired.push({ record: entry, reason: 'card' })
      }
      const result = addManualMemory(current, { ...payload, text }, cfg, now, evicted);
      if (!result.added) {
        // 同一个 sourceId 可能是同一轮的重试（幂等），也可能是 entryId 碰撞：
        // 不同会话撞上同一个编号时，绝不能把后一张卡静默当成重复丢掉。
        // 注意 findDuplicate 也会按正文判重：两个不同 entryId 的会话产出同样 gist
        // 不是编号碰撞，仍按普通重复处理。
        const existing = result.record
        const incomingEntryId = String(payload.entryId ?? payload.entry?.id ?? '')
        const sameEntry = incomingEntryId.length > 0 && String(existing?.entryId ?? '') === incomingEntryId
        const incomingAnchor = sessionAnchor(payload.sessionId)
        const existingAnchor = existing?.provenance?.externalId
        const collision = sameEntry && (incomingAnchor !== undefined && existingAnchor !== undefined
          ? existingAnchor !== incomingAnchor
          : String(existing?.text ?? '') !== String(text))
        if (collision) {
          const error = new Error(`ENTRY_ID_COLLISION: 条目编号 #${existing.entryId} 已属于 ${existingAnchor ?? '另一张卡'}，拒绝覆盖`)
          error.code = 'ENTRY_ID_COLLISION'
          throw error
        }
        throw new Error('Memory is empty or duplicated')
      }
    } else if (action === 'pin') {
      const item = current.records.find(record => record.id === String(payload.id ?? ''))
      if (!item) throw new Error('Memory not found')
      const pinned = payload.pinned !== false
      if (item.pinned !== pinned) { item.pinned = pinned; item.anchor = pinned; outcome.revision = bumpRevision(item) }
      else outcome.revision = item.revision
    } else if (action === 'update') {
      const item = current.records.find(record => record.id === String(payload.id ?? ''))
      if (!item) throw new ActMemError('ACTMEM_UPDATE_INVALID', '记忆不存在或已被删除')
      if (payload.expectedRevision !== undefined && payload.expectedRevision !== item.revision) {
        throw new ActMemError('ACTMEM_REVISION_CONFLICT', `记忆已被修改（当前 revision ${item.revision}）`, '刷新后基于最新 revision 重试')
      }
      let changed = false
      const scope = item.scope === 'bili' ? 'bili' : 'qq'
      if (payload.text !== undefined) {
        const text = redactForMemory(payload.text, { scope, maxChars: 1200 })
        if (!text) throw new ActMemError('ACTMEM_UPDATE_INVALID', '记忆正文不能为空')
        if (text !== item.text) { item.text = text; changed = true }
      }
      if (payload.title !== undefined) {
        const title = redactForMemory(payload.title, { scope, maxChars: 100 }).slice(0, 80)
        if (title !== item.title) { item.title = title; changed = true }
      }
      if (!item.text && !item.title) throw new ActMemError('ACTMEM_UPDATE_INVALID', '记忆正文和标题不能都为空')
      if (payload.importance !== undefined && payload.importance !== item.importance) { item.importance = payload.importance; changed = true }
      if (payload.pinned !== undefined && payload.pinned !== item.pinned) { item.pinned = payload.pinned; item.anchor = payload.pinned; changed = true }
      if (payload.relations !== undefined) {
        for (const relation of payload.relations) {
          if (relation.targetId === item.id || !current.records.some(record => record.id === relation.targetId)) {
            throw new ActMemError('ACTMEM_RELATION_INVALID', `关系目标不存在：${relation.targetId}`)
          }
        }
        if (JSON.stringify(payload.relations) !== JSON.stringify(item.relations ?? [])) { item.relations = payload.relations; changed = true }
      }
      if (changed) outcome.revision = bumpRevision(item)
      else outcome.revision = item.revision
    } else if (action === 'forget') {
      const item = current.records.find(record => record.id === String(payload.id ?? ''))
      if (!item || item.pinned) throw new Error('Memory not found or pinned')
      if (retired && !item.retiredAt) retired.push({ record: item, reason: 'forgotten' })
      current.records = current.records.filter(record => record !== item)
      current.stats.forgotten = (Number(current.stats.forgotten) || 0) + 1
    } else if (action === 'ack') {
      current.alerts.acknowledgedLevel = Math.max(0, Math.min(3, Number(payload.level) || Number(current.alerts.level) || 0))
      current.alerts.acknowledgedAt = new Date(now).toISOString()
    } else if (action === 'compact') {
      outcome.steps = compactMemoryCard(current, cfg, { targetRatio: payload.targetRatio ?? 0.8, now, retired })
      current.lastMaintenanceAt = new Date(now).toISOString()
    }
    else if (action === 'set-first-meet') outcome = designateFirstMeeting(current, payload.ids, { now })
    else if (action === 'clear-first-meet') outcome = clearFirstMeeting(current)
    else if (action === 'merge-memories') outcome = mergeMemories(current, payload.ids, { title: payload.title, pinned: payload.pinned !== false, now })
    else throw new Error('Unknown memory action')
    if (outcome.ok === false) throw new Error(outcome.error || 'Memory action failed')
    current.updatedAt = new Date(now).toISOString()
    return outcome
  }
  function safeManualPayload(action, payload) {
    if (action === 'add') {
      // `local` 必须放行：它是归队简报与记忆卡工具写入本机记录用的 scope，
      // 白名单漏掉它会被静默降级成 qq —— 于是「写进去了却谁都不该看」。
      const scope = ['bili', 'shared', 'local'].includes(payload.scope) ? payload.scope : 'qq'
      // 溯源锚点：合法的 `sessionId` 放行，形状不对就丢掉（不抛错——溯源缺失
      // 不该让写入失败，卡片内容仍然有价值）。
      const sessionId = typeof payload.sessionId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(payload.sessionId)
        ? payload.sessionId
        : undefined
      // 每轮摘要卡：`raw` 关掉脱敏；`room`/`entryId`/`sourceId` 是卡与宫殿条目之间的指针。
      const raw = payload.raw === true
      const room = typeof payload.room === 'string' ? payload.room.trim().slice(0, 8) : ''
      const entryId = typeof payload.entryId === 'string' && /^[A-Za-z0-9]{4,12}$/.test(payload.entryId) ? payload.entryId : ''
      const sourceId = typeof payload.sourceId === 'string' && /^[A-Za-z0-9:._-]{1,120}$/.test(payload.sourceId) ? payload.sourceId : ''
      const entry = payload.entry === null || typeof payload.entry !== 'object' || Array.isArray(payload.entry)
        ? undefined
        : {
          id: typeof payload.entry.id === 'string' && /^[A-Za-z0-9]{4,12}$/.test(payload.entry.id) ? payload.entry.id : '',
          text: typeof payload.entry.text === 'string' ? payload.entry.text.slice(0, 4000) : '',
          topic: typeof payload.entry.topic === 'string' ? payload.entry.topic.trim().slice(0, 24) : '',
          turn: Number.isInteger(payload.entry.turn) ? payload.entry.turn : undefined,
        }
      const cleanText = raw ? String(payload.text ?? '') : redactForMemory(payload.text, { scope: scope === 'qq' ? 'qq' : 'bili' })
      const cleanTitle = raw ? String(payload.title ?? '') : redactForMemory(payload.title ?? '', { scope, maxChars: 100 })
      return { scope, text: cleanText, title: cleanTitle, importance: Number.isFinite(Number(payload.importance)) ? Number(payload.importance) : undefined,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(raw ? { raw: true } : {}),
        ...(room ? { room } : {}),
        ...(entryId ? { entryId } : {}),
        ...(sourceId ? { sourceId } : {}),
        ...(payload.sensitive === undefined ? {} : { sensitive: payload.sensitive === true }),
        ...(entry === undefined || !entry.id || !entry.text ? {} : { entry }),
        tags: Array.isArray(payload.tags) ? payload.tags.map(tag => raw ? String(tag).slice(0, 100) : redactForMemory(String(tag), { scope, maxChars: 100 })) : [] }
    }
    if (action === 'merge-memories' || action === 'set-first-meet') {
      const ids = Array.isArray(payload.ids) ? [...new Set(payload.ids.map(String).filter(Boolean))] : []
      const limit = action === 'merge-memories' ? 50 : 20
      if (ids.length > limit) throw new Error(`一次最多选择 ${limit} 条记忆`)
      return action === 'merge-memories' ? { ids, title: redactForMemory(String(payload.title ?? '').trim().slice(0, 80), { scope: 'qq', maxChars: 100 }), pinned: payload.pinned !== false } : { ids }
    }
    if (action === 'pin') return { id: String(payload.id ?? ''), pinned: payload.pinned !== false }
    if (action === 'update') {
      const id = String(payload.id ?? '')
      if (!id) throw new ActMemError('ACTMEM_UPDATE_INVALID', '记忆 ID 不能为空')
      const expectedRevision = payload.expectedRevision === undefined ? undefined : Number(payload.expectedRevision)
      if (expectedRevision !== undefined && !Number.isSafeInteger(expectedRevision)) throw new ActMemError('ACTMEM_UPDATE_INVALID', 'expectedRevision 必须是整数')
      const importance = payload.importance === undefined ? undefined : Number(payload.importance)
      return {
        id, expectedRevision,
        ...(payload.text !== undefined ? { text: String(payload.text) } : {}),
        ...(payload.title !== undefined ? { title: String(payload.title) } : {}),
        ...(importance !== undefined ? { importance: Number.isFinite(importance) ? Math.max(1, Math.min(100, Math.round(importance))) : undefined } : {}),
        ...(payload.pinned !== undefined ? { pinned: payload.pinned === true } : {}),
        ...(payload.relations !== undefined ? { relations: readRelations(payload.relations, { strict: true }) } : {}),
      }
    }
    if (action === 'forget') return { id: String(payload.id ?? '') }
    if (action === 'ack') return { level: Number(payload.level) || 0 }
    if (action === 'maintain') return { forceDecay: payload.forceDecay === true }
    if (action === 'compact') {
      const value = Number(payload.targetRatio)
      return { targetRatio: Number.isFinite(value) && value !== 0 ? value : 0.8 }
    }
    if (action === 'clear-first-meet') return {}
    throw new Error('Unknown memory action')
  }
  async function resumeManualAction({ fresh = false } = {}) {
    if (!existsSync(manualActionFile)) return null
    const pending = JSON.parse(readFileSync(manualActionFile, 'utf8'))
    if (!pending || pending.version !== 1 || typeof pending.id !== 'string' || typeof pending.action !== 'string' || !pending.payload || typeof pending.payload !== 'object' || Array.isArray(pending.payload) || !Number.isSafeInteger(pending.now) || typeof pending.config !== 'string' || !pending.archive || !Number.isSafeInteger(pending.archive.size) || pending.archive.size < 0 || !('identity' in pending.archive)) throw new Error('Manual memory action recovery data is invalid')
    const cfg = config()
    if (JSON.stringify(cfg) !== pending.config) throw new Error('Manual memory action configuration changed during recovery')
    if (card().meta.manualAction?.id === pending.id) {
      saveMemoryCardOutputs(paths, card(), cfg)
      if (!['add','maintain','ack'].includes(pending.action)) cardPromptRevision++
      saveFullMemoryCard(paths, cfg, pending.now)
      await fs.promises.rm(manualActionFile)
      return { ok: true, recovered: true }
    }
    const transform = pending.action === 'maintain' ? null : (preview, evicted) => applyManualAction(preview, pending.action, pending.payload, cfg, pending.now, evicted)
    const existing = fresh ? null : await recoverArchive(pending, [], [], cfg, transform)
    let outcome
    if (pending.action === 'maintain') {
      const { subjectId } = await prepareActMem()
      const result = maintainMemoryCard({ paths, config: cfg, fullPaths: paths, forceDecay: pending.payload.forceDecay === true, now: pending.now, existingArchiveIds: existing, manualActionCheckpoint: { id: pending.id }, actmem: { subjectId } })
      outcome = { ok: true, changed: result.changed }
    } else {
      const { card: current } = await prepareActMem()
      archiveDecayedToFull(paths, current, cfg, pending.now, existing)
      const evicted = [], retired = []
      outcome = applyManualAction(current, pending.action, pending.payload, cfg, pending.now, evicted, retired)
      const records = [...new Map([...evicted, ...current.records].map(record => [record.id, record])).values()]
      archiveDecayedToFull(paths, { ...current, records }, cfg, pending.now, existing)
      for (const record of evicted) if (!record.retiredAt) retired.push({ record, reason: 'evicted' })
      if (retired.length) archiveRetiredToFull(paths, retired, pending.now)
      if (evicted.length) refreshInitialState(current)
      current.meta.manualAction = { id: pending.id }
      saveMemoryCardOutputs(paths, current, cfg, pending.now)
      if (!['add','ack'].includes(pending.action)) cardPromptRevision++
      saveFullMemoryCard(paths, cfg, pending.now)
    }
    await fs.promises.rm(manualActionFile)
    return outcome
  }
  function restoreDigest() {
    try { return createHash('sha256').update(readFileSync(paths.json)).digest('hex') }
    catch (error) { if (error.code === 'ENOENT') return null; throw error }
  }
  async function recoverRestore() {
    if (!existsSync(restorePending)) return
    let pending
    try { pending = JSON.parse(readFileSync(restorePending, 'utf8')) } catch { throw new Error('记忆恢复记录损坏，原文件已保留') }
    if (!pending || pending.version !== 1 || !(pending.before === null || /^[a-f0-9]{64}$/.test(pending.before || '')) || !/^[a-f0-9]{64}$/.test(pending.after || '') || typeof pending.config !== 'string') throw new Error('记忆恢复记录无效，原文件已保留')
    const current = restoreDigest()
    if (current === pending.after) {
      if (JSON.stringify(config()) !== pending.config) throw new Error('记忆恢复期间配置发生变化，原文件已保留')
      saveMemoryCardOutputs(paths, card(), config())
      outputsReady = true
    } else if (current !== pending.before) throw new Error('记忆恢复期间记忆卡发生变化，原文件已保留')
    await fs.promises.rm(restorePending)
  }
  async function processPending() {
    mkdirSync(paths.dir, { recursive: true, mode: 0o700 })
    await recoverRestore()
    card() // Never replace a malformed card with an empty one.
    if (existsSync(settingsPending)) {
      let pending
      try { pending = JSON.parse(readFileSync(settingsPending, 'utf8')) } catch { throw new Error('记忆设置恢复记录损坏，原文件已保留') }
      if (!pending || pending.version !== 1 || !['oldConfig', 'newConfig', 'card'].every(key => /^[a-f0-9]{64}$/.test(pending[key] || ''))) throw new Error('记忆设置恢复记录无效，原文件已保留')
      const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
      const current = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}
      const configHash = hash(current)
      if (configHash !== pending.oldConfig && configHash !== pending.newConfig) throw new Error('记忆设置恢复期间配置发生变化，原文件已保留')
      if (configHash === pending.newConfig) {
        const currentCard = !existsSync(paths.json) && pending.initialCard ? pending.initialCard : card()
        if (hash(currentCard) !== pending.card) throw new Error('记忆设置恢复期间记忆卡发生变化，原文件已保留')
        saveMemoryCardOutputs(paths, currentCard, config())
      }
      await fs.promises.rm(settingsPending)
    }
    if (existsSync(manualActionFile)) { await validatedJournal(); await resumeManualAction() }
    if (config().enabled === false) return
    let actmemPromise = null
    const prepare = () => actmemPromise ??= prepareActMem()
    if (!existsSync(legacyMarker) && config().enabled !== false) {
      await validatedJournal() // Validate before legacy import changes the card or creates the marker.
      const { subjectId } = await prepare()
      await importLegacy(subjectId)
    }
    const journal = await validatedJournal(), { cursor, total } = journal
    let inflight = existsSync(journalInflight) ? JSON.parse(readFileSync(journalInflight, 'utf8')) : null
    if (inflight && (!Number.isSafeInteger(inflight.start) || !Number.isSafeInteger(inflight.end) || inflight.start < 0 || inflight.end <= inflight.start || inflight.end - inflight.start > 250 || inflight.end > total || typeof inflight.digest !== 'string' || !Number.isSafeInteger(inflight.now) || typeof inflight.config !== 'string' || !inflight.archive || !Number.isSafeInteger(inflight.archive.size) || inflight.archive.size < 0 || !('identity' in inflight.archive))) throw new Error('Memory event recovery marker is invalid')
    if (inflight && inflight.end === cursor) { await fs.promises.rm(journalInflight); inflight = null }
    if (inflight && inflight.start !== cursor) throw new Error('Memory event recovery marker does not match the cursor')
    if (cursor === total) {
      if (!outputsReady) { if (existsSync(paths.json)) saveMemoryCardOutputs(paths, card(), config()); outputsReady = true }
      return
    }
    const cfg = config()
    // Bilibili ingestion caps each batch at 300. Process bounded batches and persist a cursor after each one.
    let seen = cursor, applied = cursor, batch = [], batchOffset = journal.cursorOffset
    const flush = async () => {
      if (!batch.length) return
      const inboxLines = batch.filter(e => e.platform === 'qq').map(e => JSON.stringify(e))
      const biliEntries = batch.filter(e => e.platform === 'bili').map(e => ({ ...e, type: e.kind || 'dynamic' }))
      const digest = createHash('sha256').update(JSON.stringify(batch)).digest('hex')
      let existingArchiveIds = null
      if (inflight) {
        if (inflight.end !== applied + batch.length || inflight.digest !== digest || inflight.config !== JSON.stringify(cfg)) throw new Error('Memory event journal or configuration changed during recovery')
        existingArchiveIds = await recoverArchive(inflight, inboxLines, biliEntries, cfg)
      } else {
        inflight = { start: applied, end: applied + batch.length, digest, now: Date.now(), config: JSON.stringify(cfg), archive: archiveSnapshot() }
        atomicJson(journalInflight, inflight)
      }
      if (journalFingerprint() !== journal.fingerprint) throw new Error('Memory event journal changed while reading')
      const { subjectId } = await prepare()
      maintainMemoryCard({ paths, config: cfg, fullPaths: paths,
        inboxLines, biliEntries, now: inflight.now, existingArchiveIds, actmem: { subjectId } })
      applied += batch.length
      atomicJson(cursorFile, { count: applied })
      journal.cursor = applied
      journal.cursorOffset = batchOffset
      await fs.promises.rm(journalInflight)
      inflight = null
      batch = []
    }
    for await (const { event, endOffset } of readEvents(journal.cursorOffset)) {
      seen++
      if (seen > total) break
      batch.push(event)
      batchOffset = endOffset
      if (batch.length === (inflight ? inflight.end - inflight.start : 250)) { await flush(); await yieldToLoop() }
    }
    if (seen < total) throw new Error('Memory event journal changed while reading')
    await flush()
    if (!outputsReady) { if (existsSync(paths.json)) saveMemoryCardOutputs(paths, card(), config()); outputsReady = true }
  }
  async function prepareContext() {
    if (config().enabled === false && !existsSync(settingsPending) && !existsSync(restorePending)) return
    await prepareLegacyArchive()
    await ensureFullArchiveStatsAsync(paths)
    await processPending()
  }
  function normalizeEvent(event) {
    if (!event || !['qq', 'bili'].includes(event.platform) || typeof event.id !== 'string' || !event.id.trim() || event.id.length > 200) {
      throw new Error('A platform and stable event id are required')
    }
    const platform = event.platform
    const text = redactForMemory(event.text, { scope: platform, maxChars: 600 })
    if (!text || text.startsWith('/')) throw new Error('Memory event text is empty or unsupported')
    const at = event.at === undefined ? new Date().toISOString() : new Date(event.at).toISOString()
    return { id: event.id, platform, text, at, kind: platform === 'bili' ? (['video', 'dynamic', 'comment'].includes(event.kind) ? event.kind : 'dynamic') : (event.kind === 'private' ? 'private' : 'group'),
      isOwner: event.isOwner === true, isSelf: event.isSelf === true, private: event.private === true || event.kind === 'private',
      direct: event.direct === true, sender: redactForMemory(event.sender ?? '', { scope: platform, maxChars: 100 }),
      senderId: String(event.senderId ?? '').slice(0, 80), groupId: String(event.groupId ?? '').slice(0, 80),
      conversationKey: String(event.conversationKey ?? '').slice(0, 120), title: redactForMemory(event.title ?? text, { scope: platform, maxChars: 100 }) }
  }
  function backupCard() {
    if (!existsSync(paths.json)) return
    mkdirSync(backupDir, { recursive: true, mode: 0o700 })
    copyFileSync(paths.json, join(backupDir, `memory-card-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}.json`))
  }
  function readPreview(file) {
    if (!existsSync(file)) return { ok: true, text: '', truncated: false }
    const fd = openSync(file, 'r')
    try {
      const size = fstatSync(fd).size, buffer = Buffer.alloc(Math.min(size, 200000))
      const bytes = readSync(fd, buffer, 0, buffer.length, 0)
      return { ok: true, text: buffer.subarray(0, bytes).toString('utf8'), truncated: size > bytes }
    } finally { closeSync(fd) }
  }
  /**
   * 手动动作的唯一实现。抽出来是为了让 `decidePin` 能在**同一条 serial 队列内**
   * 直接复用：`action()` 自己也走 `serial()`，队列内再调它会等自己 → 死锁。
   */
  async function runManualAction(action, payload = {}) {
    await processPending()
    mkdirSync(paths.dir, { recursive: true, mode: 0o700 })
    const cfg = config(), at = now()
    if (action === 'maintain' && cfg.enabled === false) return { ok: true, disabled: true }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid memory action payload')
    payload = safeManualPayload(action, payload)
    const { card: current } = await prepareActMem()
    // Check the preview before writing the journal. Merges can free an occupied slot.
    const previousPins = enforcePinQuota ? pinnedInUse(current.records).length : 0
    if (action !== 'maintain') applyManualAction(current, action, payload, cfg, at)
    if (enforcePinQuota && pinnedInUse(current.records).length > Math.max(PIN_QUOTA, previousPins)) {
      throw new ActMemError('PIN_QUOTA_EXCEEDED', '常驻记忆已满，请先取消一条常驻。')
    }
    backupCard()
    const pending = { version: 1, id: randomUUID(), action, payload, now: at, config: JSON.stringify(cfg), archive: archiveSnapshot() }
    atomicJson(manualActionFile, pending)
    return resumeManualAction({ fresh: true })
  }

  const api = {
    dispose() {
      if (!disposePromise) {
        closing = true
        shutdown.abort(new Error('记忆插件已关闭'))
        disposePromise = (async () => { await Promise.all([chain, featureChain]) })()
      }
      return disposePromise
    },
    record(event) { return serial(async () => {
      const value = normalizeEvent(event)
      mkdirSync(paths.dir, { recursive: true, mode: 0o700 })
      if (config().enabled === false) { const error = new Error('Memory is disabled; enable it before recording events'); error.code = 'MEMORY_DISABLED'; throw error }
      const subjectId = await ensureSubject()
      if (event?.subjectId !== undefined && event.subjectId !== subjectId) {
        throw new ActMemError('ACTMEM_SUBJECT_MISMATCH', '事件属于另一个主体，拒绝写入')
      }
      await prepareActMem()
      await prepareLegacyArchive()
      await ensureFullArchiveStatsAsync(paths)
      await processPending()
      if (config().enabled === false) { const error = new Error('Memory is disabled; enable it before recording events'); error.code = 'MEMORY_DISABLED'; throw error }
      card()
      const journal = await validatedJournal()
      let exists = false
      if (bloomMaybe(journal.bits, value.platform, value.id)) {
        for await (const { event } of readEvents()) if (event.platform === value.platform && event.id === value.id) exists = true
        if (journalFingerprint() !== journal.fingerprint) { journalCache = null; throw new Error('Memory event journal changed while reading') }
      }
      if (!exists) {
        const before = journalSnapshot()
        if (before.fingerprint !== journal.fingerprint) { journalCache = null; throw new Error('Memory event journal changed while reading') }
        const line = `${JSON.stringify(value)}\n`
        try { appendFileSync(eventsFile, line, { mode: 0o600 }) } catch (error) { journalCache = null; throw error }
        const after = journalSnapshot()
        if (after.size !== before.size + Buffer.byteLength(line) || (before.identity !== null && after.identity !== before.identity)) {
          journalCache = null
        } else {
          journal.fingerprint = after.fingerprint
          journal.total++
          bloomAdd(journal.bits, value.platform, value.id)
        }
      }
      await processPending()
      return { ok: true, duplicate: exists }
    }, { prepareArchive: false }) },
    cardVersion,
    snapshot() { return serial(async () => {
      await processPending()
      const current = card()
      const firstMet = { source: current.meta?.firstMetSource || '', at: current.meta?.firstMetAt || '', recordId: current.meta?.firstMetEventId || '', mergedCount: current.meta?.firstMetRecordIds?.length || 0 }
      const cfg = config(), status = memoryCardStatus(current, cfg)
      status.alertLevel = Math.max(status.level, Number(current.alerts?.level) || 0)
      status.acknowledgedLevel = Number(current.alerts?.acknowledgedLevel) || 0
      const records = [...current.records].sort((a, b) => {
        const first = Number(b.firstMet === true) - Number(a.firstMet === true)
        if (first) return first
        const pinned = Number(b.pinned === true) - Number(a.pinned === true)
        if (pinned) return pinned
        if (a.pinned && b.pinned) {
          const seen = (Date.parse(b.lastSeenAt) || 0) - (Date.parse(a.lastSeenAt) || 0)
          if (seen) return seen
        }
        return (Number(b.importance) || 0) - (Number(a.importance) || 0) || (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
      })
      // 「最近记忆」只按时间：`records` 那份排序是服务端契约（初次互动/置顶/重要度优先，
      // 给旧 API 调用方保留），面板的「记忆列表」自己按 createdAt 排序，不依赖这份顺序。
      // 实测坑：2026-12-02 面板第 5 条停在 09:31 的记录，看上去像「改完之后一条都没进卡」。
      const recent = [...current.records]
        .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
        .slice(0, 5)
      return { ok: true, version: cardVersion(), records, recent, firstMet, status, config: cfg, archiveOut: api.archiveOutStatus() }
    }) },
    maintenance(now = Date.now()) { return serial(async () => {
      if (existsSync(settingsPending) || existsSync(restorePending)) await processPending()
      if (config().enabled === false) return { ok: true, disabled: true }
      await processPending()
      const cfg = config()
      const { subjectId } = await prepareActMem()
      if (needsDailyDecay(card(), cfg, now)) backupCard()
      const result = maintainMemoryCard({ paths, config: cfg, fullPaths: paths, now, actmem: { subjectId } })
      return { ok: true, changed: result.changed }
    }) },
    updateSettings(changes) { return serial(async () => {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('Invalid memory settings')
      await processPending()
      const previous = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}
      const next = normalizeMemoryCardConfig({ ...config(), ...changes, injectMaxChars: { ...config().injectMaxChars, ...changes.injectMaxChars } })
      mkdirSync(stateDir, { recursive: true, mode: 0o700 })
      const hadCard = existsSync(paths.json), currentCard = card(), nextConfig = { ...previous, memoryCard: next }
      const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
      atomicJson(settingsPending, { version: 1, oldConfig: hash(previous), newConfig: hash(nextConfig), card: hash(currentCard), ...(!hadCard ? { initialCard: currentCard } : {}) })
      atomicJson(configFile, nextConfig)
      cardPromptRevision++
      saveMemoryCardOutputs(paths, currentCard, next)
      await fs.promises.rm(settingsPending)
      return { ok: true, config: next }
    }) },
    archiveStatus() { return serial(() => {
      let valid = false
      try {
        if (statSync(paths.fullStats).size <= 1024 * 1024) {
          const data = JSON.parse(readFileSync(paths.fullStats, 'utf8'))
          valid = Boolean(data && typeof data === 'object' && !Array.isArray(data) && Number.isFinite(Number(data.records)) && Number(data.records) >= 0)
        }
      } catch {}
      const source = existsSync(paths.fullJsonl) ? paths.fullJsonl : (existsSync(paths.fullJson) ? paths.fullJson : '')
      if (!valid && source) return { ok: true, pending: true, records: null, bytes: statSync(source).size, maxBytes: config().fullMaxBytes, archiveOut: api.archiveOutStatus() }
      return { ok: true, pending: false, ...fullMemoryCardStatus(paths, config()), archiveOut: api.archiveOutStatus() }
    }, { prepareArchive: false }) },
    drainArchives() {
      if (!archiveOutbox) return Promise.resolve({ ok: true, skipped: 'disabled' })
      return featureSerial(() => archiveOutbox.drain())
    },
    archiveOutStatus() {
      if (!archiveOutbox) return { ok: true, enabled: false, pending: 0, conflicts: 0, receipts: 0, invalid: 0, lastError: null, nextAttemptAt: null, scanOffset: 0, config: normalizeArchiveOutConfig({ enabled: false }) }
      return archiveOutbox.status()
    },
    search(query, limit = 40, { signal } = {}) { return serial(async () => { signal?.throwIfAborted(); await processPending() }).then(() => recallFullMemoryAsync(paths, query, { limit, signal })) },
    archiveRecord(location) { return readArchiveRecordPage(paths, location) },
    archivePreview() { return serial(async () => {
      await processPending()
      return readPreview(paths.fullMarkdown)
    }) },
    cardPreview() { return serial(async () => { await processPending(); return readPreview(paths.markdown) }) },
    backups() { return serial(() => existsSync(backupDir) ? readdirSync(backupDir).filter(name => /^memory-card-[a-zA-Z0-9._-]+\.json$/.test(name)).sort().reverse() : [], { prepareArchive: false }) },
    restore(name) { return serial(async () => {
      if (!/^memory-card-[a-zA-Z0-9._-]+\.json$/.test(String(name))) throw new Error('Invalid backup name')
      const source = join(backupDir, name)
      if (!existsSync(source)) throw new Error('Memory backup not found')
      const parsed = JSON.parse(readFileSync(source, 'utf8'))
      if (!parsed || !Array.isArray(parsed.records)) throw new Error('Memory backup is corrupt')
      await recoverRestore()
      const subjectId = await ensureSubject()
      const normalized = normalizeCard(parsed)
      const meta = normalized.meta?.actmem
      if (meta && Number(meta.schemaVersion) > ACTMEM_SCHEMA_VERSION) {
        throw new ActMemError('ACTMEM_SCHEMA_UNSUPPORTED', `备份使用了更新的 ActMem schema ${meta.schemaVersion}`)
      }
      if (meta?.subjectId && meta.subjectId !== subjectId) {
        throw new ActMemError('ACTMEM_SUBJECT_MISMATCH', `备份属于另一个主体（${meta.subjectId}），拒绝恢复`, '只恢复本安装自己的记忆备份')
      }
      for (const record of normalized.records) {
        if (record.subjectId && record.subjectId !== subjectId) throw new ActMemError('ACTMEM_SUBJECT_MISMATCH', `备份中的记忆 ${record.id} 属于另一个主体，拒绝恢复`)
      }
      anchorCard(normalized, { subjectId })
      const damaged = existsSync(paths.json) && !loadMemoryCard(paths)
      if (!damaged && existsSync(paths.json)) inspectActMem(card(), subjectId)
      if (!damaged) await processPending()
      backupCard()
      const target = `${JSON.stringify(normalized, null, 2)}\n`
      atomicJson(restorePending, { version: 1, before: restoreDigest(), after: createHash('sha256').update(target).digest('hex'), config: JSON.stringify(config()) })
      outputsReady = false
      atomicJson(paths.json, normalized)
      cardPromptRevision++
      try {
        if (damaged) await processPending()
        const restored = card()
        saveMemoryCardOutputs(paths, restored, config())
        if (existsSync(restorePending)) await fs.promises.rm(restorePending)
        outputsReady = true
      } catch (error) {
        const failure = new Error(`记忆卡已替换，但后续处理未完成：${String(error?.message ?? error)}；请检查后刷新状态`)
        failure.code = 'MEMORY_RESTORE_PENDING'
        throw failure
      }
      return { ok: true }
    }) },
    async action(action, payload = {}) {
      const result = await serial(() => runManualAction(action, payload))
      // Schedule after commit and outside the card queue. Failed deliveries
      // remain in the durable outbox for the existing periodic retry.
      if (drainOnEntry && action === 'add' && payload.entry && result?.ok) {
        void api.drainArchives().catch(error => console.warn('Archive pending', error?.code ?? 'delivery failed'))
      }
      return result
    },
    // 常驻卡注入（card-prompt.mjs）：同步取配置、卡文本与廉价指纹。
    cardInjectionConfig() { return injectionConfig() },
    cardPromptRevision() { return cardPromptRevision },
    cardPromptConversationKey,
    cardPromptText(platform = 'qq', conversationKey = '', options = {}) { return platformCardText(platform, conversationKey, options) },
    cardPromptFingerprint(platform = 'qq', conversationKey = '') { return platformCardFingerprint(platform, conversationKey) },
    /**
     * memory_card_recall 的可见范围：沿用 card-prompt 的 platform / conversationKey / sensitive 过滤。
     * 面板与 /export 不走这里，保留全量。
     * @param agentId - 当前 agent 会话 id（用来反查 QQ conversationKey）。
     */
    cardRecallView(agentId) { return serial(async () => {
      await processPending()
      const current = card()
      const injection = injectionConfig()
      const platform = injection.platform === 'bili' ? 'bili' : 'qq'
      const conversationKey = platform === 'qq' ? cardPromptConversationKey(agentId) : ''
      if (platform === 'qq' && !isQqConversationKey(conversationKey) && injection.genericFallback === false) {
        return { records: [], pinnedTotal: 0 }
      }
      const records = filterMemoryRecords(current, {
        platform,
        config: config(),
        conversationKey,
        runtimeSharing: platform === 'qq' ? qqRuntimeSharing() : {},
      })
      const pinnedTotal = pinnedInUse(current.records).length
      return { records, pinnedTotal }
    }, { prepareArchive: false }) },
    /** 待办常驻提案 + 卡上当前常驻，放在一起才能判断还有没有空位。 */
    pendingPins() { return serial(async () => {
      const listed = pendingPins.pending()
      const { card: current } = await prepareActMem()
      // 与 decidePin / cardRecallView 同一口径：已退役的 pinned 不占「常驻位」，也不进 pinned 列表。
      const pinned = pinnedInUse(current.records)
      return {
        ok: true,
        ...listed,
        pinnedCount: pinned.length,
        pinnedTotal: pinned.length,
        pinned: pinned.map(record => ({
          id: record.id, title: record.title ?? '', text: String(record.text ?? '').slice(0, 200),
        })),
      }
    }, { prepareArchive: false }) },
    /**
     * 入队一条常驻提案。**只写账本，不动卡**——批准才由 `decidePin` 执行。
     * @param payload - `{ recordId, reason, proposedBy }`。
     */
    proposePin(payload = {}) { return serial(async () => {
      const { card: current } = await prepareActMem()
      const recordId = String(payload.recordId ?? '').trim()
      const record = (current.records ?? []).find(item => item.id === recordId)
      const outcome = pendingPins.propose({
        recordId,
        reason: payload.reason,
        proposedBy: payload.proposedBy,
        recordExists: record !== undefined,
        isPinned: record?.pinned === true,
      })
      return { ok: true, ...outcome }
    }, { prepareArchive: false }) },
    /**
     * 裁决一条提案；批准时**才**真正 pin。
     * 顺序：先校验提案与卡（含 5 条常驻硬配额），再 pin 卡，最后落账本。
     * 任一步失败提案都保持 pending，可以重试；不会出现「账本已 approved、卡未常驻」。
     * @param payload - `{ id, decision, decidedBy }`。
     */
    decidePin(payload = {}) { return serial(async () => {
      const id = typeof payload.id === 'string' ? payload.id.trim() : ''
      if (!id) throw new PendingPinError('PIN_PROPOSAL_REQUIRED', '必须指定提案 id')
      if (payload.decision !== 'approved' && payload.decision !== 'rejected') {
        throw new PendingPinError('PIN_DECISION_INVALID', `裁决必须是 approved 或 rejected，收到 ${String(payload.decision)}`)
      }
      const ledger = pendingPins.readLedger()
      const proposal = ledger.proposals.find(item => item.id === id)
      if (proposal === undefined) {
        throw new PendingPinError('PIN_PROPOSAL_NOT_FOUND', `提案 ${id} 不存在`, '列一下待办，确认 id')
      }
      if (proposal.status !== 'pending') {
        throw new PendingPinError('PIN_PROPOSAL_DECIDED', `提案 ${id} 已经 ${proposal.status}，不能重复裁决`)
      }
      if (payload.decision === 'rejected') {
        const rejected = pendingPins.decide({ id, decision: 'rejected', decidedBy: payload.decidedBy })
        return { ok: true, proposal: rejected.proposal, pinned: false }
      }
      const { card: current } = await prepareActMem()
      const record = (current.records ?? []).find(item => item.id === proposal.recordId)
      if (record === undefined) {
        throw new PendingPinError('PIN_RECORD_NOT_FOUND', `记忆 ${proposal.recordId} 不存在或已遗忘，提案无法生效`)
      }
      // 配额只数未退役的常驻（pinnedInUse）；retiredAt 的 pinned 不算占位——
      // 否则一条已退役的旧常驻会把 5 个永久位永久卡成 4 个，且与面板/召回显示的数字对不上。
      const pinnedCount = pinnedInUse(current.records).length
      if (record.pinned !== true && pinnedCount >= PIN_QUOTA) {
        throw new PendingPinError(
          'PIN_QUOTA_EXCEEDED',
          `常驻配额已满（${pinnedCount}/${PIN_QUOTA}），不能再批准第 ${pinnedCount + 1} 条`,
          '先取消一条已有的常驻再批准；不会自动替换或挤掉旧条目',
        )
      }
      if (record.pinned !== true) await runManualAction('pin', { id: proposal.recordId, pinned: true })
      const decided = pendingPins.decide({ id, decision: 'approved', decidedBy: payload.decidedBy })
      return { ok: true, proposal: decided.proposal, pinned: true }
    }, { prepareArchive: false }) },
    actmemStatus() { return serial(async () => {
      const exists = existsSync(paths.json)
      const loaded = exists ? loadMemoryCard(paths) : null
      let subjectId = subjectCache, degraded = null
      if (!subjectId) {
        try { subjectId = await ensureSubject() } catch (error) { degraded = String(error?.message ?? error) }
      }
      const meta = loaded?.meta?.actmem ?? null
      return { ok: true, subjectId: subjectId ?? null, subjectAvailable: Boolean(subjectId),
        cardSubjectId: meta?.subjectId ?? null, schemaVersion: meta?.schemaVersion ?? null,
        migratedAt: meta?.migratedAt ?? null, records: loaded?.records?.length ?? 0,
        revisionMax: Math.max(0, ...(loaded?.records ?? []).map(record => Number(record.revision) || 0)),
        damaged: exists && !loaded, degraded }
    }, { prepareArchive: false }) },
  }
  api.actmem = Object.freeze({
    status: () => api.actmemStatus(),
    record: event => api.record(event),
    add: payload => api.action('add', payload),
    update: payload => api.action('update', payload),
    pin: payload => api.action('pin', payload),
    proposePin: payload => api.proposePin(payload),
    pendingPins: () => api.pendingPins(),
    decidePin: payload => api.decidePin(payload),
    forget: payload => api.action('forget', payload),
    merge: payload => api.action('merge-memories', payload),
    snapshot: () => api.snapshot(),
  })
  return api
}
