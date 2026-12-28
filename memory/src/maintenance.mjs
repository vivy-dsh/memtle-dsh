/** Local-only daily decay and archive maintenance; no platform messages or network calls. */
export function startMemoryMaintenance(service, { timers = globalThis, log = console.warn } = {}) {
  let stopped = false
  const drain = async () => {
    try {
      const result = await service.drainArchives?.()
      if (result?.ok === false) log(`归档投递失败：${result.code || 'ACTMEM_ARCHIVE_FAILED'}`)
    } catch (error) { log(`归档投递失败：${String(error?.message ?? error)}`) }
  }
  const maintain = async () => {
    if (stopped) return
    try {
      await service.maintenance()
    } catch (error) { log(`记忆整理失败：${String(error?.message ?? error)}`) }
    if (stopped) return
    await drain()
  }
  const first = timers.setTimeout(maintain, 8000)
  const interval = timers.setInterval(maintain, 10 * 60 * 1000)
  first?.unref?.(); interval?.unref?.()
  return () => { stopped = true; timers.clearTimeout(first); timers.clearInterval(interval) }
}
