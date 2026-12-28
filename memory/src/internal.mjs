import { registerComponentInternal } from '../../_shared/ipc.mjs'

export function registerMemoryInternal(ctx, home, service) {
  return registerComponentInternal(ctx, { home, name: 'memory', handle: async ({ method, path, body }) => {
    if (method === 'GET' && path === '/health') return { ok: true }
    if (method === 'POST' && path === '/events') return service.record(body)
    if (method === 'GET' && path === '/card') return service.snapshot()
    if (method === 'GET' && path === '/archive-out/status') return service.archiveOutStatus()
    if (method === 'POST' && path === '/archive-out/drain') return service.drainArchives()
    if (method === 'GET' && path === '/actmem/status') return service.actmemStatus()
    if (method === 'POST' && path === '/actmem/update') return service.action('update', body)
    if (method === 'POST' && path === '/actmem/add') return service.action('add', body)
    if (method === 'POST' && path === '/actmem/pin') return service.action('pin', body)
    // 常驻提案：模型只能 propose，approve/reject 由人经面板或明确指令触发。
    if (method === 'GET' && path === '/actmem/proposals') return service.pendingPins()
    if (method === 'POST' && path === '/actmem/propose-pin') return service.proposePin(body)
    if (method === 'POST' && path === '/actmem/decide-pin') return service.decidePin(body)
    throw new Error('Unknown memory component operation')
  } })
}
