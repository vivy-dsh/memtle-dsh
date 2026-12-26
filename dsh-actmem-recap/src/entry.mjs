/**
 * 宫殿条目的成形：编号与正文。
 *
 * 编号是卡和宫殿之间唯一的指针：卡上写 `#e4k2p`，`memory_browse action:"entry" id:"e4k2p"`
 * 就能按主键取回全文——不经过任何相似度计算，所以永远搜不错。
 *
 * 编号必须**只由（会话 id, 轮次）决定**：重试、重启、补写都会算出同一个编号，
 * 归档端按 `archive_id` 幂等，不会因为重试多出一条。
 *
 * 正文按「字面优先」排：原话、路径、报错、命令原样留在正文里，检索才有东西可匹配。
 *
 * @module dsh-actmem-recap/entry
 */

import { createHash } from 'node:crypto'
import { POINT_FIELDS, POINT_LABELS } from './parse.mjs'

/** 编号字母表：去掉容易看错的 i / l / o / u。 */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'

/** 编号长度。8 位 base32 ≈ 1 万亿种组合，把 6 位撞车概率（约 1 万张 ~4.6%）压到可忽略。 */
export const ENTRY_ID_LENGTH = 8

/**
 * 造一个稳定编号。
 * @param sessionId - 完整会话 id。
 * @param turn - 这一轮的轮次。
 * @returns 8 位小写编号，如 `e4k2p7x9q`；解析端兼容 4–12 位旧编号。
 */
export function mintEntryId(sessionId, turn) {
  const digest = createHash('sha256').update(`${String(sessionId ?? '')}|${String(turn ?? '')}`).digest()
  let id = ''
  for (let index = 0; index < ENTRY_ID_LENGTH; index += 1) id += ALPHABET[digest[index] % ALPHABET.length]
  return id
}

/** `MM-DD HH:mm`，本地时钟。 */
function stamp(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '??-?? ??:??'
  const pad = n => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 条目正文的总字数上限（与归档落库的 4000 字一致）。六栏各自有上限（合计 3600），
 * 加上头行与 8 条工具行会超过 4000；落库时再按位置硬截会先丢掉末尾的工具行（字面锚点）。
 * 所以在这里按总预算裁剪：先保头行 + 全部工具行，再按优先级压六栏。
 */
export const ENTRY_BODY_MAX_CHARS = 4000

/**
 * 正文超预算时六栏的压缩顺序：先砍解释，后砍证据；`who`（原话）最后才动。
 * 与 parse.mjs 的 SHED_ORDER 同向，只是把 `who` 也放在末尾兜底。
 */
const BODY_SHED_ORDER = Object.freeze(['meaning', 'said', 'fact', 'did', 'saw', 'who'])

/** 渲染头行：`[房间] MM-DD HH:mm · 第 N 轮 · sessionId`。返回单元素数组（[0] 是整行）。 */
function renderHeader({ room, at, turn, sessionId }) {
  const rest = [
    stamp(at),
    Number.isInteger(turn) ? `第 ${turn} 轮` : '',
    String(sessionId ?? '').trim(),
  ].filter(part => part.length > 0)
  return [[`[${String(room ?? '').trim() || '其他'}]`, rest.join(' · ')].filter(Boolean).join(' ')]
}

/** 渲染工具段：'工具：' 一行 + 每条一行。没有工具返回未渲染结果。 */
function renderTools(tools) {
  const toolLines = Array.isArray(tools) ? tools.map(line => String(line ?? '').trim()).filter(Boolean) : []
  if (toolLines.length === 0) return { present: false, lines: [], chars: 0 }
  const lines = ['工具：', ...toolLines.map(line => `- ${line}`)]
  return { present: true, lines, chars: lines.join('\n').length + 1 }
}

/**
 * 一栏在预算内的最大字数：能放下就放下整栏；放不下时保留「标签：」前缀与至少一个大字，
 * 其余截掉并在末尾补 `…`（所以保留的字符数是预算 - 前缀 - 1）。前缀本身都放不下就整栏让位。
 */
function fitField(value, labelPrefix, budget) {
  if (value.length <= budget) return value
  const room = budget - labelPrefix.length
  if (room <= 1) return ''
  return `${value.slice(0, room - 1)}…`
}

/**
 * 渲染条目正文。
 *
 * 正文总长 ≤ {@link ENTRY_BODY_MAX_CHARS}：头行与全部工具行整段保留，六栏按
 * {@link BODY_SHED_ORDER} 分享剩余预算（先砍解释，后砍证据，`who` 最后才动）。
 * 没有超预算时与旧格式逐字节一致。
 *
 * @param options.room - 房间名（已洗净）。
 * @param options.points - 六栏（{@link module:dsh-actmem-recap/parse.normalizePoints}）。
 * @param options.tools - 工具行。
 * @param options.at - 这一轮的时间。
 * @param options.turn - 轮次。
 * @param options.sessionId - 完整会话 id，用来反查原始问答。
 * @returns 多行正文（≤4000 字）。
 */
export function renderEntryBody({ room, points, tools, at, turn, sessionId }) {
  const header = renderHeader({ room, at, turn, sessionId })
  const renderedTools = renderTools(tools)
  const body = Object.fromEntries(POINT_FIELDS.map(field => [field, String(points?.[field] ?? '').trim()]))
  const labelPrefix = field => `${POINT_LABELS[field]}：`
  /** 当前状态下的精确正文长度（逐格累加，避免多处记账漂移）。 */
  const measure = () => {
    // 直接用真实输出行量长度：头行里的 `[房间] ` 空格、` · ` 分隔符都不会漏算。
    const lines = [...header]
    for (const field of POINT_FIELDS) {
      if (body[field].length > 0) lines.push(`${labelPrefix(field)}${body[field]}`)
    }
    if (renderedTools.present) lines.push(...renderedTools.lines)
    return lines.join('\n').length
  }
  for (const field of BODY_SHED_ORDER) {
    let total = measure()
    if (total <= ENTRY_BODY_MAX_CHARS) break
    const value = body[field]
    if (value.length === 0) continue
    const replacement = fitField(value, labelPrefix(field), value.length - (total - ENTRY_BODY_MAX_CHARS))
    body[field] = replacement
  }
  const out = [...header]
  for (const field of POINT_FIELDS) {
    const value = body[field]
    if (value.length === 0) continue
    out.push(`${labelPrefix(field)}${value}`)
  }
  if (renderedTools.present) out.push(...renderedTools.lines)
  return out.join('\n')
}
