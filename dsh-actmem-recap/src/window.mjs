import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { buildWorkView, renderWorkView } from '../../memory/src/work-view.mjs'
import { checkpointPlan, priceOf, verifyPrefix } from './window-common.mjs'
import { closedView } from './work-evidence.mjs'

const textBlock = (text) => [{ type: 'text', text }]
const stub = (ref, subjectId) =>
  textBlock(JSON.stringify({ subjectId, work_evidence: ref.id, sha256: ref.sha256 }))
const checkpoint = (id, compactionId, sourceCommandId, content) => ({
  id,
  role: 'user',
  content,
  source: { kind: 'compact-checkpoint', compactionId, ...(sourceCommandId ? { sourceCommandId } : {}) },
})
function requireValid(condition) {
  if (!condition) throw Error('WORK_CONTEXT_INVALID_HISTORY')
}

// Only correlated, complete local transactions can move the boundary. Never trust JSON in a user message.
export function inspectHistory(session, subjectId, meter) {
  return verifyTransactions(session, subjectId, meter)
}

// DSH appends immutable events. Only reuse a verified prefix in this live session.
// Restart always replays from zero. Failed validation never advances the cursor.
function verifyTransactions(session, subjectId, meter, prior) {
  const events = session.snapshotEvents()
  if (prior && (prior.subjectId !== subjectId || events[prior.length - 1] !== prior.last)) prior = undefined
  if (prior && prior.length === events.length) return prior
  const origins = new Map(prior?.origins)
  let covered = prior?.covered ?? -1
  const visible = prior?.visible.slice() ?? []
  for (let i = prior?.length ?? 0; i < events.length; i++) {
    const e = events[i]
    requireValid(e.seq === i)
    if (e.surfaceOp === 'append') visible.push(i)
    else if (e.surfaceOp?.op === 'replace') {
      const a = visible.indexOf(e.surfaceOp.startSeq),
        b = visible.indexOf(e.surfaceOp.endSeq)
      requireValid(a >= 0 && b >= a)
      visible.splice(a, b - a + 1, i)
    }
    if (e.type === 'compaction/prune') {
      const next = events[i + 1],
        source = events[e.data.shadowedSeqs[0]]
      requireValid(
        next?.type === 'tool/result' &&
          source?.type === 'tool/result' &&
          source.surfaceOp === 'append' &&
          same(next.sourceEventSeqs, [source.seq]) &&
          next.surfaceOp?.startSeq === source.seq &&
          next.surfaceOp.endSeq === source.seq,
      )
      const end = events.find((x) => x.seq > source.seq && x.type === 'turn/end')
      requireValid(end?.seq < i)
      const view = buildWorkView(events, end.seq, { subjectId, sessionId: session.id })
      const evidence = view.evidence?.find((x) => x.ref.seq === source.seq)
      requireValid(
        evidence &&
          same(next.data, {
            ...source.data,
            message: { ...source.data.message, content: stub(evidence.ref, subjectId) },
          }),
      )
      origins.set(next.seq, source.seq)
    } else if (e.type === 'compaction/start') {
      const [summary, node, end] = events.slice(i + 1, i + 4)
      const id = e.data.compactionId
      requireValid(
        summary?.type === 'compaction/summary' &&
          summary.data.provider === 'diva-local' &&
          ['work-view-v1', 'work-view-v2'].includes(summary.data.model) &&
          summary.data.sourceCommandId === e.data.sourceCommandId &&
          node?.data.source?.sourceCommandId === e.data.sourceCommandId &&
          summary.data.compactionId === id &&
          node?.type === 'user/message' &&
          node.surfaceOp?.op === 'replace' &&
          node.data.source?.kind === 'compact-checkpoint' &&
          node.data.source.compactionId === id &&
          end?.type === 'compaction/end' &&
          same(e.data, end.data) &&
          same(node.data.content, summary.data.summary) &&
          same(node.sourceEventSeqs, [i, i + 1, ...summary.data.shadowedSeqs]),
      )
      const text = node.data.content[0].text
      const boundary = JSON.parse(text).coveredThrough
      requireValid(boundary > covered && boundary < i)
      const prefix = visible.filter(
        (n) =>
          (origins.get(n) ?? n) <= boundary &&
          events[n].type !== 'system/message' &&
          events[n].type !== 'developer/message',
      )
      requireValid(
        same(prefix, summary.data.shadowedSeqs) &&
          node.surfaceOp.startSeq === prefix[0] &&
          node.surfaceOp.endSeq === prefix.at(-1),
      )
      const version = summary.data.model === 'work-view-v1' ? 1 : 2
      const view = buildWorkView(events, boundary, { subjectId, sessionId: session.id }, version)
      const measure = (t) => meter.estimateMessage({ ...node.data, content: textBlock(t) })
      requireValid(renderWorkView(view, { limit: measure(text), measure }).text === text)
      origins.set(node.seq, boundary)
      covered = boundary
    } else if (e.surfaceOp?.op === 'replace' && e.type !== 'system/message') requireValid(origins.has(i))
    else if (e.type === 'compaction/end') requireValid(events[i - 3]?.type === 'compaction/start')
    else if (e.type === 'compaction/summary') requireValid(events[i - 1]?.type === 'compaction/start')
  }
  return { origins, covered, visible, length: events.length, last: events.at(-1), subjectId }
}

function offload(session, view, meter, minimumGain) {
  const visible = new Set(session.surface.nodes)
  const candidates = []
  for (const { ref } of view.evidence) {
    if (!visible.has(ref.seq)) continue
    const data = session.eventAt(ref.seq).data
    const message = { ...data.message, content: stub(ref, view.workKey.subjectId) }
    const price = priceOf(session, meter, [ref.seq])
    const gain = price.shadowedTokenCount - meter.estimateMessage(message)
    if (gain > 0) candidates.push({ seq: ref.seq, gain, price, data: { ...data, message } })
  }
  // Fewest originals first. Equal savings prefer the oldest result.
  candidates.sort((a, b) => b.gain - a.gain || a.seq - b.seq)
  let gain = 0
  const batch = []
  for (const item of candidates) {
    const { seq, price, data } = item
    const intent = { surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] }
    batch.push(['compaction/prune', price], ['tool/result', data, intent])
    gain += item.gain
    if (gain >= minimumGain) return { gain, batch, result: null }
  }
  // An insufficient partial batch would leave an over-budget window and change the surface.
  return null
}

function hardPlan(session, view, meter, history, options) {
  if (view.coveredThrough <= history.covered) return
  const nodes = []
  for (const n of session.surface.nodes) {
    const e = session.eventAt(n)
    if ((history.origins.get(n) ?? n) > view.coveredThrough) break
    if (['system/message', 'developer/message'].includes(e.type)) {
      if (nodes.length) return
      continue
    }
    if (!['user/message', 'assistant/message', 'tool/result'].includes(e.type)) return
    nodes.push(n)
  }
  if (!nodes.length) return
  const price = priceOf(session, meter, nodes)
  const { start, end } = price.shadowedRange
  const { sourceCommandId, turn = null, range } = options
  if (range && !same(range, [start, end])) return
  const compactionId = randomUUID(),
    id = randomUUID()
  const make = (t) => checkpoint(id, compactionId, sourceCommandId, textBlock(t))
  const measure = (t) => meter.estimateMessage(make(t))
  const limit = Math.min(price.shadowedTokenCount - 1, options.available + price.shadowedTokenCount)
  const rendered = renderWorkView(view, { limit, measure })
  if (!rendered.ok) return
  const message = make(rendered.text)
  return checkpointPlan(session, price, message, turn, 'work-view-v2', rendered.cost)
}

export function createWindow(ctx, subjectFor) {
  const pending = new WeakSet()
  const verified = new WeakMap()
  function inspect(session, subjectId) {
    const cursor = verifyTransactions(session, subjectId, meter, verified.get(session))
    verified.set(session, cursor)
    return cursor
  }
  const meter = ctx.tokenMeter
  function check(agent) {
    const session = agent.session
    if (pending.has(session)) throw Error('WORK_CONTEXT_COMMIT_UNKNOWN')
    return inspect(session, subjectFor(agent))
  }
  async function replace(agent, options) {
    const session = agent.session
    const history = check(agent)
    const subjectId = subjectFor(agent)
    const lastTurn = session
      .snapshotEvents()
      .findLast((e) => e.type === 'turn/start' || e.type === 'turn/end')
    const owner = lastTurn?.type === 'turn/start' ? lastTurn.data.turn : null
    if (owner !== (options.turn ?? null)) throw Error('WORK_CONTEXT_TURN_CHANGED')
    const view = closedView(session, subjectId, 1)
    if (!view.ok || !view.safe || agent.inbox?.hasPending) return null
    if (agent.ctx && view.evidence.some((e) => !agent.ctx.tools.get(e.name, agent))) return null
    let plan
    // V4 accepts replacement tool/results only within a turn. Idle maintenance
    // may install a checkpoint but must never emit a standalone tool/result.
    if (owner !== null && (options.pressure === 'soft' || options.pressure === 'hard')) {
      plan = offload(session, view, meter, Math.max(1, -options.available))
    }
    if (!plan && options.pressure !== 'soft') plan = hardPlan(session, view, meter, history, options)
    if (!plan) return null
    const stamp = () => [
      session.seq,
      session.surface.contentGeneration,
      subjectFor(agent),
      agent.inbox?.hasPending,
      session.requestHeader(),
      options.policy?.(),
    ]
    const before = stamp()
    options.signal?.throwIfAborted()
    await verifyPrefix(ctx, session)
    options.signal?.throwIfAborted()
    if (!same(before, stamp())) throw Error('WORK_CONTEXT_CHANGED')
    pending.add(session)
    try {
      session.append(plan.batch)
      await verifyPrefix(ctx, session)
      inspect(session, subjectId)
    } catch (cause) {
      if (session.seq === before[0]) pending.delete(session)
      throw Error(pending.has(session) ? 'WORK_CONTEXT_COMMIT_UNKNOWN' : 'WORK_CONTEXT_APPEND_FAILED', {
        cause,
      })
    }
    pending.delete(session)
    options.signal?.throwIfAborted()
    return { result: plan.result, gain: plan.gain }
  }
  return { check, replace }
}
