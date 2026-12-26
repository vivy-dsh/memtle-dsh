import { withTimeout } from './decide.mjs'

// Do not fall back to a chat provider or pass a second copy of the transcript.
const questions = {
  relation: {
    type: 'choice',
    instructions: '只判断措辞表达的修订范围。会议名、日期、文稿名和正文已在本机替换为占位符。',
    criteria: {
      time: '只改同一项约定的时间，未改变其他要求',
      document: '明确废弃整份旧稿并给出完整新稿',
      keep: '局部调整、保留旧稿、无关或无法确定',
    },
  },
  certainty: {
    type: 'choice',
    instructions: '这句话是否明确表示用户已经决定修改？',
    criteria: {
      definite: '直接确定的更正或明确指令',
      uncertain: '提议、转述、条件、疑问、否定或指代不清',
    },
  },
}

function agrees(answer, expected) {
  return answer?.type === 'choice' && answer.choice === expected &&
    Number.isFinite(answer.confidence) && answer.confidence >= 0.9 && answer.confidence <= 1
}

export async function decideRevision(hub, proposal, timeoutMs = 1500) {
  try {
    const result = await withTimeout(hub.decide('decision', {
      state: { update: proposal.wording }, questions, timeoutMs,
    }), timeoutMs)
    return agrees(result?.answers?.relation, proposal.relation) &&
      agrees(result?.answers?.certainty, 'definite')
  } catch {
    return false
  }
}

export function installSubjectJev(ctx) {
  const avatars = ctx.get('orchestrator')?.avatars
  const hub = ctx.get('capabilityHub')
  if (!avatars || !hub?.decide) return
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    // A claimed input must pass through even if the optional reviewer fails.
    const [m] = messages
    try {
      if (!signal.aborted && messages.length === 1 && m.role === 'user' &&
          m.source.kind === 'user' && m.content.length === 1 && m.content[0].type === 'text' &&
          avatars.viewer(agent.session)) {
        await avatars.review(agent.session, m.id, m.content[0].text, async proposal =>
          await decideRevision(hub, proposal) && !signal.aborted && !agent.inbox.hasPending)
      }
    } catch {
      ctx.logger.warn('Diva revision review unavailable. Retaining original text.')
    }
    return next()
  })
}
