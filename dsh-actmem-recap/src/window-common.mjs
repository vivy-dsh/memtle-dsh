import { isDeepStrictEqual as same } from 'node:util'

export function priceOf(session, meter, nodes) {
  return {
    shadowedSeqs: nodes,
    shadowedRange: { start: nodes[0], end: nodes.at(-1) },
    shadowedTokenCount: nodes.reduce(
      (sum, n) => sum + meter.estimateMessage(session.deriveEventMessage(session.eventAt(n))),
      0,
    ),
  }
}

export function checkpointPlan(session, price, message, turn, model, cost) {
  const { compactionId, sourceCommandId } = message.source
  const { start, end } = price.shadowedRange
  const nodes = price.shadowedSeqs
  const summary = message.content
  const lifecycle = { compactionId, turn, ...(sourceCommandId ? { sourceCommandId } : {}) }
  const startSeq = session.seq,
    summarySeq = startSeq + 1
  const intent = {
    surfaceOp: { op: 'replace', startSeq: start, endSeq: end },
    sourceEventSeqs: [startSeq, summarySeq, ...nodes],
  }
  const batch = [
    ['compaction/start', lifecycle],
    [
      'compaction/summary',
      {
        ...price,
        compactionId,
        ...(sourceCommandId ? { sourceCommandId } : {}),
        summary,
        provider: 'diva-local',
        model,
      },
    ],
    ['user/message', message, intent],
    ['compaction/end', lifecycle],
  ]
  return {
    batch,
    gain: price.shadowedTokenCount - cost,
    result: { ...price, ...lifecycle, summary, startSeq, summarySeq, endSeq: startSeq + 3 },
  }
}

export async function verifyPrefix(ctx, session) {
  const expected = session.snapshotEvents()
  if (!(await ctx.sessions.flush(session))) throw Error('WORK_CONTEXT_NOT_DURABLE')
  const handle = await ctx.sessionPersistence.open(session.id, 'read')
  try {
    const { events } = await handle.read(0, expected.length)
    if (!same(events, expected)) throw Error('WORK_CONTEXT_LOG_MISMATCH')
  } finally {
    await handle.close()
  }
}

// Both admission and the final adapter gate pay for the same context. Header and tool
// prices already present in the meter must not be added a second time.
export function contextBudget(info, config, measured, incoming = 0, projected = 0) {
  const size = info.context?.contextWindow
  const output = config.maxTokens ?? info.defaultMaxTokens
  if (
    ![size, output, measured, incoming, projected].every((n) => Number.isFinite(n) && n >= 0) ||
    !Number.isSafeInteger(size) ||
    !Number.isSafeInteger(output) ||
    !output
  )
    return null
  const margin = Math.ceil(size / 16)
  const limit = size - output - margin
  if (limit <= 0) return null
  const used = Math.ceil(Math.max(measured + incoming, projected))
  const target = Math.floor(limit * 0.8)
  return {
    size,
    output,
    margin,
    limit,
    used,
    target,
    available: limit - used,
    pressure: used > limit ? 'hard' : used >= target ? 'soft' : 'keep',
  }
}

export function requestBudget(meter, session, info, request) {
  const size = request.messages.reduce((n, m) => n + meter.estimateMessage(m), 0) +
    meter.estimateMessage({ role: 'user', content: [{ type: 'text', text: JSON.stringify(request.tools ?? []) }] })
  return contextBudget(info, request, meter.measure(session).totalTokens, 0, size)
}
