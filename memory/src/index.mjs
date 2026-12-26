import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { createMemoryService } from './service.mjs'
import { registerMemoryHttp } from './http.mjs'
import { registerMemoryInternal } from './internal.mjs'
import { createBiliMemory } from './bili-memory.mjs'
import { createSessionMemoryStore } from './session-memory.mjs'
import { startMemoryMaintenance } from './maintenance.mjs'
import { registerAvatarCards } from './avatar-cards.mjs'
import { registerCardPrompt } from './card-prompt.mjs'
import { prepareStateDir, projectHome, resolveComponentPath } from '../../_shared/paths.mjs'
import { resolveSubject } from '../../_shared/subject.mjs'
import { callComponent } from '../../_shared/ipc.mjs'
import { applyCardTools } from './tools.mjs'

export const name = 'dsh-local-memory'
export const inject = ['webServer', 'connection']

export function apply(ctx) {
  return mountMemory(ctx)
}

export function mountMemory(ctx, storageKey, home = projectHome(process.env)) {
  const env = process.env

  const stateDir = prepareStateDir(resolveComponentPath(env, 'DSH_MEMORY_STATE_DIR', join(home, 'memory'), { label: '记忆状态目录' }), '记忆状态目录')
  const dataDir = join(stateDir, 'data'), inboxDir = resolveComponentPath(env, 'DSH_MEMORY_INBOX_DIR', join(stateDir, 'inbox'), { label: '记忆收件目录' })
  const qqFeedFile = resolveComponentPath(env, 'DSH_QQ_PUBLIC_FEED', join(inboxDir, 'qq-public-feed.jsonl'), { label: 'QQ 公开消息流' })
  const biliDynamicsCache = resolveComponentPath(env, 'DSH_BILI_DYNAMICS_CACHE', join(dataDir, 'bili-dynamics-cache.json'), { label: 'B站动态缓存' })
  const alignmentFile = resolveComponentPath(env, 'DSH_ALIGNMENTS_FILE', join(inboxDir, 'alignments.json'), { label: '身份对齐文件' })
  const legacySessionFile = resolveComponentPath(env, 'DSH_SESSION_LEGACY_FILE', join(inboxDir, 'social-v2.json'), { label: '旧会话记忆文件' })
  const biliMemory = createBiliMemory({ stateDir: dataDir, dshHome: home, qqDynamicsCacheFile: biliDynamicsCache })
  if (!existsSync(biliMemory.paths.publication)) biliMemory.ensureRoleFreeOutputs()
  const service = createMemoryService({ stateDir, drainOnEntry: Boolean(storageKey), biliMemory, qqFeedFile, alignmentFile,
    qqConfigFile: env.SURFCHANNEL_QQ_CONFIG || env.SURFCORE_QQ_CONFIG || env.SURFCHANNEL_QQ_ROOT || env.SURFCHANNEL_DIR
      ? null : join(home, 'surfchannel', 'qq', 'config.json'),
    subject: () => storageKey ?? resolveSubject({ env, webServer: ctx.webServer }),
    archiveSend: (path, body) => callComponent({ home, name: 'mempalace', path, body }) })
  service.sessions = createSessionMemoryStore({ stateDir, legacyFile: legacySessionFile })
  try { service.sessions.initialize() }
  catch (error) { console.warn(`会话记忆暂不可用，原始数据已保留：${String(error?.message ?? error)}`) }
  const dispose = registerMemoryHttp(ctx, service)
  let disposeInternal
  try { disposeInternal = registerMemoryInternal(ctx, home, service) } catch (error) { dispose(); throw error }
  const cardPrompt = registerCardPrompt(ctx, service)
  if (env.DIVA_SUBJECT_RUNTIME === '1') registerAvatarCards(ctx, service, stateDir)
  // 记忆卡工具：`tools` 是可选能力，缺它只是没有工具，不影响插件其余部分
  // （与 cardPrompt 同样的降级风格）。`ctx.inject` 本身也可能不存在
  // （测试用的轻量 ctx），同样降级而不是让整个插件起不来。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], child => { applyCardTools(child, service) })
  }
  const stopMaintenance = startMemoryMaintenance(service)
  ctx.effect(() => async () => { stopMaintenance(); disposeInternal(); dispose(); await cardPrompt?.dispose?.(); await service.dispose() })
}

export default { name, inject, apply }
