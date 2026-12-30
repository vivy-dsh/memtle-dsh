import { join } from 'node:path'
import { createMemoryService } from './service.mjs'
import { registerMemoryHttp } from './http.mjs'
import { registerMemoryInternal } from './internal.mjs'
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
  const service = createMemoryService({
    stateDir,
    drainOnEntry: Boolean(storageKey),
    enforcePinQuota: Boolean(storageKey),
    qqConfigFile: env.SURFCHANNEL_QQ_CONFIG || env.SURFCORE_QQ_CONFIG || env.SURFCHANNEL_QQ_ROOT || env.SURFCHANNEL_DIR
      ? null : join(home, 'surfchannel', 'qq', 'config.json'),
    subject: () => storageKey ?? resolveSubject({ env, webServer: ctx.webServer }),
    archiveSend: (path, body) => callComponent({ home, name: 'mempalace', path, body }),
  })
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
