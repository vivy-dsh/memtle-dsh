import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { checkpointPlan, contextBudget, priceOf, requestBudget, verifyPrefix } from './window-common.mjs'

const format = 'subject-surface-v1'
const block = text => [{ type: 'text', text }]
function requireValid(ok) {
  if (!ok) throw Error('AVATAR_INVALID_SURFACE')
}

// Only the host can supply a work notice. Retain its native event and bind its
// digest into the checkpoint. The latest status comes from the task projection.
function workNotice(m) {
  if (m.source.kind !== 'dsh-superagent' || m.content.length !== 1 || m.content[0].type !== 'text') return false
  let data
  try { data = JSON.parse(m.content[0].text) } catch { return false }
  const notice = m.source.form === 'notice' && /^dsh-superagent:notice:[a-f0-9]{32}:[a-f0-9]{32}$/.test(m.id)
  const relay = m.source.form === 'relay' && /^dsh-superagent:[a-f0-9]{32}$/.test(m.id) &&
    ['worker_report', 'worker_attention'].includes(data?.kind)
  const ticket = notice ? data?.ticket_ended : relay && data.ticket
  return /^[a-f0-9]{32}$/.test(ticket?.ticket_id) && ticket.read === 'ticket/' + ticket.ticket_id
}

// Never discard a human-facing reply, even when a relay and a user arrive together.
function automatedStep(session, event) {
  let work = false
  for (let i = event.seq - 1; i >= 0; i--) {
    const e = session.eventAt(i)
    if (e.type === 'step/start') return work && e.data.turn === event.data.turn && e.data.step === event.data.step
    if (e.type === 'assistant/message' || e.type === 'turn/start') return false
    if (e.type !== 'user/message' || e.data.source.kind === 'runtime-context') continue
    if (!workNotice(e.data)) return false
    work = true
  }
  return false
}

// Shared speech must match the ledger. Host-only task traffic stays in the session log.
function marker(session, avatars, view, nodes, closed, previous) {
  let localThrough = previous
  const work = []
  for (const seq of nodes) {
    const e = session.eventAt(seq)
    const m = session.deriveEventMessage(e)
    if (view.avatarId === 'master' && (m.role === 'user' ? workNotice(m)
      : m.role === 'assistant' && !e.data.interrupted && !avatars.replies.alias('master', m.id) && automatedStep(session, e))) {
      if (m.content.some(b => b.type === 'tool-call')) return
      work.push([seq, m.id, m.content])
      continue
    }
    if (m.role === 'user') {
      if (['runtime-context', 'compact-checkpoint'].includes(m.source.kind)) continue
      if (m.source.kind === 'dsh-superagent' && m.source.form === 'notice' &&
          m.source.summary === '分身收到新消息，重新核对') continue
      if (m.source.kind !== 'user') return
    } else if (m.role !== 'assistant' || e.data.interrupted) return
    if (m.content.some(b => b.type !== 'text')) return
    const text = m.content.map(b => b.text).join('\n')
    if (!text.trim()) return
    const n = avatars.sequence(session, m.id, m.role, text)
    const original = view.prefix[n - 1] ?? view.events[n - 1 - view.prefix.length]
    requireValid(n > localThrough && same(original, { seq: n, avatarId: view.avatarId, role: m.role, text }))
    localThrough = n
  }
  if (localThrough === previous) return
  const proof = work.length ? { workDigest: createHash('sha256').update(JSON.stringify(work)).digest('hex') } : {}
  return { format, scopeId: view.checkpoint.scopeId, sessionId: session.id, avatarId: view.avatarId, closed, localThrough, ...proof }
}

function inspect(session, avatars, view) {
  const events = session.snapshotEvents()
  const visible = []
  let closed = -1, localThrough = 0
  for (let i = 0; i < events.length; i++) {
    const e = events[i]
    requireValid(e.seq === i)
    if (e.type === 'turn/end') closed = i
    if (e.type === 'compaction/start') {
      const [summary, node, end] = events.slice(i + 1, i + 4)
      const id = e.data.compactionId
      requireValid(visible.at(-1) <= closed && summary?.type === 'compaction/summary' &&
        summary.data.provider === 'diva-local' && summary.data.model === format &&
        summary.data.compactionId === id && end?.type === 'compaction/end' && same(e.data, end.data) &&
        node?.type === 'user/message' && node.data.source.kind === 'compact-checkpoint' &&
        node.data.source.compactionId === id && same(node.data.content, summary.data.summary))
      const data = marker(session, avatars, view, visible, closed, localThrough)
      requireValid(data && same(block(JSON.stringify(data)), node.data.content) &&
        same(summary.data.shadowedSeqs, visible) && same(node.sourceEventSeqs, [i, i + 1, ...visible]) &&
        same(node.surfaceOp, { op: 'replace', startSeq: visible[0], endSeq: visible.at(-1) }))
      localThrough = data.localThrough
      visible.splice(0, visible.length, i + 2)
      i += 3
    } else if (e.type !== 'system/message' && e.type !== 'developer/message') {
      requireValid(!e.type.startsWith('compaction/') && e.surfaceOp?.op !== 'replace' &&
        !(e.type === 'user/message' && e.data.source.kind === 'compact-checkpoint'))
      if (e.surfaceOp === 'append') visible.push(i)
    }
  }
  return { localThrough, closed, visible }
}

async function replace(ctx, avatars, step, view, history, pending) {
  const { agent, turn, signal, messages, modelSelection } = step
  const s = agent.session, meter = ctx.tokenMeter
  const { visible, closed, localThrough } = history
  const prior = s.requestHeader()
  if (!prior || !visible.length || visible.at(-1) > closed || agent.inbox.hasPending ||
      !same(s.surface.nodes.slice(-visible.length), visible)) return
  const reminders = visible.map(n => s.eventAt(n)).filter(e =>
    e.type === 'user/message' && e.data.source.kind === 'runtime-context')
  if (!reminders.length) return
  const stamp = () => [s.seq, s.surface.contentGeneration, s.requestHeader(), agent.inbox.hasPending]
  const before = stamp()
  const config = { ...prior.config, ...modelSelection }
  const info = await ctx.llm.resolveModelInfo(config.provider, config.model, signal)
  const incoming = messages.reduce((n, m) => n + meter.estimateMessage(m), 0)
  const budget = contextBudget(info, config, meter.measure(s, { ...prior, config }).totalTokens, incoming)
  if (!budget || (reminders.length < 3 && budget.pressure === 'keep' && !avatars.hasRevision(view, localThrough))) return
  const data = marker(s, avatars, view, visible, closed, localThrough)
  if (!data) return
  const message = {
    id: randomUUID(), role: 'user', source: { kind: 'compact-checkpoint', compactionId: randomUUID() },
    content: block(JSON.stringify(data)),
  }
  // DSH restores the current runtime reminder after replacement. Charge that copy too.
  const last = reminders.at(-1).data
  const other = last.source.sections?.filter(x => x.name !== 'diva:avatars').map(x => x.text) ?? []
  const reminder = block([...other, avatars.projection(view, data.localThrough)].join('\n\n'))
  const cost = meter.estimateMessage(message) + meter.estimateMessage({ ...last, content: reminder }) + 64
  const plan = checkpointPlan(s, priceOf(s, meter, visible), message, turn, format, cost)
  if (plan.gain <= 0 || budget.available + plan.gain < 0) return
  await verifyPrefix(ctx, s)
  signal.throwIfAborted()
  if (!same(before, stamp()) || !avatars.current(s, view.through)) return
  pending.add(s)
  s.append(plan.batch)
  await verifyPrefix(ctx, s)
  inspect(s, avatars, view)
  pending.delete(s)
}

export function installSubjectWindow(ctx, avatars) {
  if (!avatars || avatars.window) throw Error('AVATAR_WINDOW_CONFLICT')
  const pending = new WeakSet()
  const history = (session, view) => {
    if (pending.has(session)) throw Error('AVATAR_COMMIT_UNKNOWN')
    return inspect(session, avatars, view)
  }
  ctx.on('agent/pre-step', async (step, next) => {
    // The agent has claimed this input. Preserve admission even on failure.
    const s = step.agent.session
    try {
      const view = avatars.snapshot(s)
      if (view) await replace(ctx, avatars, step, view, history(s, view), pending)
    } catch (error) {
      ctx.logger.warn('Diva subject window: %s', error.message)
    }
    return next()
  }, { prepend: true })
  const gate = {
    cost: text => ctx.tokenMeter.estimateMessage({ role: 'user', content: block(text) }),
    boundary(s, view) { return history(s, view).localThrough },
    async check(s, request) {
      const info = await ctx.llm.resolveModelInfo(request.provider, request.model, request.signal)
      const budget = requestBudget(ctx.tokenMeter, s, info, request)
      if (!budget || budget.available < 0) throw Error('AVATAR_CONTEXT_BUDGET')
    },
  }
  ctx.effect(() => {
    avatars.window = gate
    return () => { if (avatars.window === gate) delete avatars.window }
  })
}
