/**
 * 原始问答账本 —— 他说的原话 + 我说的话，全文不截断。
 *
 * 为什么单独一份文件、而不是只靠会话日志：会话日志属于宿主（DSH），压缩、清理、
 * 换机器都不归记忆管。这一层是记忆系统自己的底稿：模型挂了、宫殿写失败，原始问答
 * 也已经在盘上。卡的摘要与宫殿条目都只是它的索引。
 *
 * 为什么按月切文件：一天三十轮，一年一万轮；一个文件会涨到几十 MB，按月切之后
 * 单文件稳定在 1–2 MB，`grep` 仍然好用。读取不在这里做——用 `grep` / `read` 直接翻。
 *
 * 为什么不进宫殿索引：这条链要的是「字面、可翻、不丢」，不是「能搜」。把每轮全文
 * 都塞进向量库，只会把检索结果稀释成噪音，真正要找的要点反而被淹掉。
 *
 * @module dsh-actmem-recap/raw
 */

import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** 账本子目录，位于 `$DSH_HOME/actmem-recap/raw/`。 */
export const RAW_DIR_NAME = 'raw'

/** 单条问答的正文上限：一层是「不截断」，但一条 10 万字的消息也不该撑爆单行。 */
export const RAW_FIELD_MAX_CHARS = 100_000

/**
 * 本月账本文件名。
 * @param date - 任意属于该月的时间。
 * @returns `raw-YYYY-MM.jsonl`。
 */
export function rawFileName(date = new Date()) {
  const pad = value => String(value).padStart(2, '0')
  return `raw-${date.getFullYear()}-${pad(date.getMonth() + 1)}.jsonl`
}

/**
 * 某条问答该写到的文件。
 * @param stateDir - `$DSH_HOME/actmem-recap`。
 * @param atMs - 这条问答的时间。
 */
export function rawPath(stateDir, atMs = Date.now()) {
  return join(stateDir, RAW_DIR_NAME, rawFileName(new Date(atMs)))
}

/**
 * 一条问答在原始账本里的身份键：（会话, 轮次）。
 *
 * 同一轮只该写一次原始账本——`turn/end` 正常只发一次，但宿主重放事件、插件重启后再收到
 * 同一个 `turn/end` 都不该把同一句话记两遍。键同时用于进程内去重和跨重启的盘上扫描。
 * 没有轮次的旧日志 / 测试替身用 `?` 占位，语义同旧实现。
 *
 * @param sessionId - 完整会话 id。
 * @param turn - 轮次（可能缺失）。
 * @returns `sessionId:turn` 或 `sessionId:?`。
 */
export function rawExchangeKey(sessionId, turn) {
  return `${String(sessionId ?? '')}:${Number.isInteger(turn) ? turn : '?'}`
}

/** 原始账本文件名：`raw-YYYY-MM.jsonl`。 */
const RAW_FILE_RE = /^raw-\d{4}-\d{2}\.jsonl$/

/**
 * 扫盘收齐已落账的（会话, 轮次）键，供插件启动时喂给进程内去重集合。
 *
 * 逐文件逐行解析；撕裂行、坏 JSON、缺字段、坏文件一律跳过（原始账本坏了不该让插件起不来）。
 * 不存在的目录返回空集。
 *
 * @param stateDir - `$DSH_HOME/actmem-recap`。
 * @returns `Set<string>`，键见 {@link rawExchangeKey}。
 */
export function readRawExchangeKeys(stateDir) {
  const keys = new Set()
  const dir = join(String(stateDir ?? ''), RAW_DIR_NAME)
  let names = []
  try {
    names = readdirSync(dir).filter(name => RAW_FILE_RE.test(name)).sort()
  } catch {
    return keys
  }
  for (const name of names) {
    let content
    try {
      content = readFileSync(join(dir, name), 'utf8')
    } catch {
      continue
    }
    for (const line of content.split('\n')) {
      const trimmed = line.trim()
      if (trimmed.length === 0) continue
      let entry
      try {
        entry = JSON.parse(trimmed)
      } catch {
        continue
      }
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
      if (typeof entry.sessionId !== 'string' || entry.sessionId.length === 0) continue
      keys.add(rawExchangeKey(entry.sessionId, entry.turn))
    }
  }
  return keys
}

/** 文件末尾是不是换行：撕裂的末行会吞掉下一条追加。只读最后一个字节。 */
function endsWithNewline(file) {
  const fd = openSync(file, 'r')
  try {
    const size = fstatSync(fd).size
    if (size === 0) return true
    const last = Buffer.allocUnsafe(1)
    readSync(fd, last, 0, 1, size - 1)
    return last[0] === 0x0a
  } finally {
    closeSync(fd)
  }
}

/**
 * 追加一轮问答。
 *
 * 失败只告警、不抛：原始账本坏了不该让整轮对话失败，但调用方要把失败写进日志。
 *
 * @param options.stateDir - `$DSH_HOME/actmem-recap`。
 * @param options.atMs - 这一轮的时间。
 * @param options.sessionId - 完整会话 id。
 * @param options.turn - 轮次（可能缺失）。
 * @param options.user - 他的原话，全文。
 * @param options.assistant - 我说的话，全文。
 * @param options.interrupted - 这一轮的回复是否被打断（写卡时不能当结论引用）。
 * @returns 写入的文件路径，或 ''（没有可写内容）。
 */
export function appendRawExchange({ stateDir, atMs = Date.now(), sessionId, turn, user, assistant, exchanges, interrupted = false }) {
  const his = String(user ?? '').slice(0, RAW_FIELD_MAX_CHARS)
  const mine = String(assistant ?? '').slice(0, RAW_FIELD_MAX_CHARS)
  if (his.trim().length === 0 && mine.trim().length === 0) return ''
  const dir = join(stateDir, RAW_DIR_NAME)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, rawFileName(new Date(atMs)))
  if (existsSync(file) && !endsWithNewline(file)) appendFileSync(file, '\n', 'utf8')
  const entry = {
    at: new Date(atMs).toISOString(),
    sessionId: String(sessionId ?? ''),
    ...(Number.isInteger(turn) ? { turn } : {}),
    user: his,
    assistant: mine,
    ...(exchanges?.length > 1 && user.length <= RAW_FIELD_MAX_CHARS && assistant.length <= RAW_FIELD_MAX_CHARS
      ? { exchanges } : {}),
    ...(interrupted === true ? { interrupted: true } : {}),
  }
  appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8')
  return file
}
