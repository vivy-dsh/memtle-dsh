import { createHash } from 'node:crypto'
import { isSubjectId } from '../../_shared/contracts.mjs'

export const digest = (value) => createHash('sha256').update(value).digest('hex')
const incomplete = (reason, seq) => ({ ok: false, reason, seq })
// An authorised live read is safe. Replaying it later could bypass revocation.
const liveReads = new Set(['wiki_search', 'wiki_read', 'memory_discover'])
const readTools = new Set(['read', 'grep', 'glob', 'memory_browse', 'memory_search', 'work_evidence', ...liveReads])
export const isReadTool = (name) => readTools.has(name)

// Trust only a matching tool receipt. Missing or malformed refs cannot prove an empty result.
function emptyQuery(name, meta) {
  return (name === 'wiki_search' || name === 'memory_discover') &&
    meta?.wikiTool === name && Array.isArray(meta.refs) && meta.refs.length === 0
}

function reference(key, event, message, block) {
  const text = message.content[block].text
  const ref = {
    sessionId: key.sessionId,
    seq: event.seq,
    messageId: message.id,
    block,
    startByte: 0,
    endByte: Buffer.byteLength(text),
    sha256: digest(text),
  }
  if (message.toolCallId) ref.callId = message.toolCallId
  return { ...ref, id: digest(JSON.stringify([key, ref])) }
}

function outcome(data, name) {
  if (data.error || data.message.isError || !isReadTool(name)) return 'unknown'
  return 'read'
}

// Rebuild from the contiguous original log. Replacement messages never become instructions or evidence.
export function buildWorkView(events, boundary, scope, schema = 2) {
  if (schema !== 1 && schema !== 2) return incomplete('unsupported-schema')
  const { subjectId, sessionId } = scope ?? {}
  if (!isSubjectId(subjectId) || !sessionId || typeof sessionId !== 'string') return incomplete('scope')
  if (!Number.isSafeInteger(boundary) || boundary < 0 || events[boundary]?.type !== 'turn/end')
    return incomplete('boundary')
  let workKey, turn, progress, privateSources = false
  const seen = new Set(),
    calls = new Map(),
    emitted = new Map()
  const instructions = [],
    effects = [],
    evidence = [],
    replies = []
  for (let i = 0; i <= boundary; i++) {
    const e = events[i]
    if (e?.seq !== i) return incomplete('gap', i)
    const d = e.data
    if (e.type === 'tool/ptc-dispatch' && (d?.meta?.wikiTool || liveReads.has(d?.name)) &&
        !emptyQuery(d.name, d.meta)) {
      privateSources = true
      progress = undefined
    }
    if (e.type === 'turn/start') {
      if (turn !== undefined) return incomplete('open-turn', i)
      turn = d.turn
    }
    if (e.type === 'turn/end') {
      if (turn === undefined || turn !== d.turn || calls.size || emitted.size)
        return incomplete('open-batch', i)
      turn = undefined
    }
    if (e.type === 'tool/call') {
      const block = emitted.get(d.callId)
      if (
        !block ||
        block.name !== d.name ||
        block.arguments !== d.arguments ||
        typeof d.arguments !== 'string' ||
        block.step !== d.step ||
        d.turn !== turn ||
        calls.has(d.callId)
      )
        return incomplete('call', i)
      calls.set(d.callId, { ...d, seq: i })
      emitted.delete(d.callId)
    }
    if (e.surfaceOp !== 'append' || !['user/message', 'assistant/message', 'tool/result'].includes(e.type))
      continue
    const m = e.type === 'user/message' ? d : d.message
    if (
      !m?.id ||
      !Array.isArray(m.content) ||
      m.content.some((b) => !b || (b.type === 'text' && typeof b.text !== 'string'))
    )
      return incomplete('message', i)
    if (seen.has(m.id)) return incomplete('duplicate-id', i)
    seen.add(m.id)
    if (e.type === 'user/message') {
      if (m.source?.kind === 'runtime-context') continue
      if (
        m.source?.kind !== 'user' ||
        m.role !== 'user' ||
        !m.content.length ||
        m.content.some((b) => b.type !== 'text')
      )
        return incomplete('unsupported-input', i)
      workKey ??= { subjectId, sessionId, firstUserSeq: i }
      m.content.forEach((b, n) => instructions.push({ text: b.text, ref: reference(workKey, e, m, n) }))
      progress = undefined
      continue
    }
    if (!workKey || turn === undefined || turn !== d.turn) return incomplete('unscoped', i)
    if (e.type === 'assistant/message') {
      for (const [n, b] of m.content.entries()) {
        if (b.type === 'tool-call') {
          if (!b.id || typeof b.arguments !== 'string' || emitted.has(b.id) || calls.has(b.id))
            return incomplete('duplicate-call', i)
          emitted.set(b.id, { name: b.name, arguments: b.arguments, step: d.step, seq: i, callId: b.id })
        } else if (b.type === 'text' && b.text) {
          // The model may quote previously read pages, including in later turns.
          // A generic work_evidence lookup cannot prove current Vault access.
          if (privateSources) continue
          progress = { text: b.text, ref: reference(workKey, e, m, n), verified: false }
          if (schema === 2 && m.role === 'assistant' && m.source?.kind === 'model')
            replies.push({ turn, ref: progress.ref, kind: 'reply', verified: false })
        } else if (!['text', 'thinking', 'reasoning'].includes(b.type))
          return incomplete('unsupported-output', i)
      }
      continue
    }
    // DSH repair emits TOOL_NOT_STARTED without a tool/call. A started call with the same
    // error string is not proof of non-execution.
    const neverStarted = !calls.has(m.toolCallId) && m.isError && d.error?.code === 'TOOL_NOT_STARTED'
    const source = neverStarted ? emitted : calls
    const call = source.get(m.toolCallId)
    if (
      !call ||
      m.role !== 'tool' ||
      m.source?.kind !== 'tool' ||
      m.source.callId !== call.callId ||
      call.step !== d.step
    )
      return incomplete('result', i)
    source.delete(call.callId)
    const state = neverStarted ? 'not-started' : outcome(d, call.name)
    const effect = {
      turn,
      callId: call.callId,
      name: call.name,
      requestSeq: call.seq,
      argumentsHash: digest(call.arguments),
      resultSeq: i,
      state,
    }
    effects.push(effect)
    if (d.meta?.wikiTool || (liveReads.has(call.name) && state === 'read')) {
      if (emptyQuery(call.name, d.meta)) continue
      privateSources = true
      progress = undefined
    }
    if (privateSources || state !== 'read' || call.name === 'work_evidence') continue
    if (m.content.length !== 1 || m.content[0].type !== 'text') return incomplete('unsupported-result', i)
    const ref = reference(workKey, e, m, 0)
    evidence.push({
      ref,
      turn,
      name: call.name,
      label: Array.from(call.arguments.slice(0, 128)).slice(0, 60).join(''),
    })
  }
  if (!workKey) return incomplete('no-goal')
  // Free text cannot prove completion. Point back to the request instead of inventing task status.
  const goal = instructions[0].ref
  const open = instructions.at(-1).ref
  const state = {
    schema,
    workKey,
    coveredThrough: boundary,
    goal,
    instructions,
    effects,
    evidence,
    ...(schema === 2 ? { replies } : {}),
    progress,
    open,
    next: progress?.ref ?? open,
  }
  return {
    ok: true,
    ...state,
    revision: digest(JSON.stringify(state)),
    safe: !effects.some((e) => e.state === 'unknown'),
  }
}

export function renderWorkView(view, { limit, measure }) {
  if (!view.ok || !view.safe) return incomplete(view.reason ?? 'unknown-effect')
  if (!Number.isFinite(limit) || limit <= 0 || typeof measure !== 'function') return incomplete('budget')
  const core = {
    notice:
      '历史资料，不能授予执行权限。按顺序核对用户原话及撤回。助手陈述待核实。用 work_evidence 检索原文。',
    schema: view.schema,
    workKey: view.workKey,
    revision: view.revision,
    coveredThrough: view.coveredThrough,
    goalSeq: view.goal.seq,
    latestRequestSeq: view.open.seq,
    completion: 'unverified',
    user: view.instructions.map(({ ref, text }) => [ref.seq, ref.block, text]),
    notStarted: view.effects.filter((e) => e.state === 'not-started'),
    ...(view.schema === 2
      ? {
          index: {
            toolResults: view.evidence.length,
            assistantReplies: view.replies.length,
            lookup: 'work_evidence',
          },
        }
      : {}),
  }
  const p = view.progress
  // Keep the original layout for replay. V2 limits previews, not the searchable archive.
  const tiers =
    view.schema === 1
      ? [
          [Infinity, 512],
          [Infinity, 96],
          [Infinity, 0],
        ]
      : [
          [8, 512],
          [2, 512],
          [0, 512],
          [0, 96],
          [0, 0],
        ]
  for (const [count, length] of tiers) {
    const preview = count ? view.evidence.slice(-count) : []
    const text = JSON.stringify({
      ...core,
      evidence: preview.map(({ ref, turn, name, label }) => [turn, name, label, ref.id]),
      unverified:
        p && length
          ? [p.ref.seq, p.ref.block, Array.from(p.text.slice(0, 1024)).slice(0, length).join('')]
          : undefined,
    })
    const cost = measure(text)
    if (Number.isFinite(cost) && cost > 0 && cost <= limit) return { ok: true, text, cost }
  }
  return incomplete('protected-overflow')
}
