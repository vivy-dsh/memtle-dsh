// Composed only by the standalone browser bundle. Split clients keep their own mounts.
function createManagement(React, palace, css) {
  const { createElement: h, useState, useEffect, useRef, useCallback } = React
  const icons = {
    refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
    settings: 'M10 3h4l.6 2.4 2 .9L19 5.5l2 3.4-1.8 1.9v2.4l1.8 1.9-2 3.4-2.4-.8-2 .9L14 21h-4l-.6-2.4-2-.9-2.4.8-2-3.4 1.8-1.9v-2.4L3 8.9l2-3.4 2.4.8 2-.9z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    short: 'M4 11a8 8 0 1 1 2 6M4 5v6h6M12 8v5l3 2',
    long: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
    add: 'M12 5v14M5 12h14', back: 'M11 5l-7 7 7 7M4 12h16', close: 'M6 6l12 12M6 18 18 6',
    search: 'M16 16l5 5M18 11a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
    filter: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
    pin: 'M9 3h6l1 2-1 1v4l3 3v2H6v-2l3-3V6L8 5zM12 15v6',
    note: 'M6 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6zM4 8h4M4 12h4M4 16h4M11 8h5M11 12h3',
    more: 'M5 12h.1M12 12h.1M19 12h.1',
  }
  const icon = (name, size = 16) => h('svg', {
    viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, fill: 'none',
    stroke: 'currentColor', strokeWidth: name === 'more' ? 3.4 : 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
  }, h('path', { d: icons[name] }))
  const button = (text, onClick, glyph, kind = 'ghost', props = {}) =>
    h('button', { type: 'button', className: 'mp-btn mp-btn-' + kind, onClick, ...props }, glyph && icon(glyph), text)
  const tool = (title, glyph, onClick, props) =>
    button(null, onClick, glyph, 'quiet', { 'aria-label': title, title, ...props })
  const search = (label, value, onChange) => h('label', { className: 'mt-search' }, icon('search'),
    h('input', { type: 'search', 'aria-label': label, placeholder: label, value, onChange: e => onChange(e.target.value) }))
  const select = (label, value, values, onChange) => h('select', {
    'aria-label': label, value, onChange: e => onChange(e.target.value),
  }, ...values.map(([id, text]) => h('option', { key: id, value: id }, text)))
  const options = (all, values) => [['', all], ...[...new Set(values)].filter(Boolean).map(v => [v, v])]
  const loading = text => h('p', { className: 'mp-hint', role: 'status', 'aria-busy': true }, text)
  const failure = (message, retry) => h('div', { className: 'mp-alert danger', role: 'alert' },
    h('span', null, message), retry && button('重试', retry))
  const empty = (title, hint, action, glyph = 'note') => h('div', { className: 'mt-empty' },
    h('span', { className: 'mt-symbol' }, icon(glyph, 28)), h('h2', null, title), h('p', null, hint), action)
  const pager = (page, pages, change) => pages > 1 && h('div', { className: 'mt-row mt-pager' },
    button('上一页', () => change(page - 1), null, 'ghost', { disabled: !page }),
    h('span', null, (page + 1) + ' / ' + pages),
    button('下一页', () => change(page + 1), null, 'ghost', { disabled: page + 1 >= pages }))
  function tabs(name, items, value, change) {
    return h('div', { role: 'tablist', 'aria-label': name, className: 'mp-tabs' },
      ...items.map(([id, label, count, glyph], i) => h('button', {
        type: 'button', key: id, role: 'tab', id: 'mt-' + id, 'aria-controls': 'mt-content',
        className: 'mp-tab' + (id === value ? ' on' : ''), tabIndex: id === value ? 0 : -1,
        'aria-selected': id === value, onClick: () => change(id),
        onKeyDown(e) {
          const n = items.length
          const next = { Home: 0, End: n - 1, ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n }[e.key]
          if (next == null) return
          e.preventDefault()
          e.currentTarget.parentElement.children[next].focus()
          change(items[next][0])
        },
      }, glyph && icon(glyph), label, count != null && h('span', { className: 'mt-count' }, count))))
  }

  function Dialog({ title, close, drawer, children }) {
    const ref = useRef(null)
    useEffect(() => {
      const node = ref.current
      const trigger = document.activeElement
      node.showModal()
      node.querySelector('textarea')?.focus()
      return () => { node.close(); trigger?.focus({ preventScroll: true }) }
    }, [])
    return h('dialog', { className: drawer ? 'mt-dialog mt-drawer' : 'mt-dialog', ref,
      'aria-label': title, onCancel: e => { e.preventDefault(); close() },
      onClick: e => {
        if (e.target !== ref.current) return
        const r = ref.current.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
      },
    }, h('div', { className: 'mt-row' }, h('h2', null, title), tool('关闭', 'close', close)), children)
  }

  function Original({ record, open, close, fmtStamp }) {
    const [data, setData] = useState(null)
    const [retry, setRetry] = useState(0)
    useEffect(() => {
      const ctrl = new AbortController()
      setData(null)
      palace.request('/entry?id=' + encodeURIComponent(record.entryId), undefined, ctrl.signal)
        .then(result => { if (!ctrl.signal.aborted) setData(result) })
        .catch(e => { if (!ctrl.signal.aborted) setData({ error: e.message }) })
      return () => ctrl.abort()
    }, [record.entryId, retry])
    return h(Dialog, { title: '记忆详情', close, drawer: true },
      h('h3', null, '短期记忆'), h('p', { className: 'mt-text' }, record.text || record.title),
      h('h3', null, '长期原文 · #' + record.entryId),
      !data ? loading('正在读取原文…') : data.error ? failure(data.error, () => setRetry(retry + 1))
        : data.entry ? h(React.Fragment, null, archiveRow(data.entry, fmtStamp),
          button('在长期记忆中打开', () => open(data.entry), 'long', 'primary'))
          : h('p', null, '当前没有可查看的原文。归档可能仍在处理中，或该内容受保护。'))
  }

  function NewCard({ model, close }) {
    const m = model
    async function save() {
      if (await m.act({ action: 'add', text: m.text, scope: m.scope, importance: m.importance })) {
        m.resetList()
        close()
      }
    }
    return h(Dialog, { title: '记录一条记忆', close },
      h('textarea', { 'aria-label': '记忆内容', value: m.text, placeholder: '写下想记住的事…', onChange: e => m.setText(e.target.value) }),
      h('div', { className: 'mt-row' },
        h('label', { className: 'mp-field' }, '重要度', h('input', { type: 'number', min: 1, max: 100, value: m.importance, onChange: e => m.setImportance(Number(e.target.value)) })),
        h('label', { className: 'mp-field' }, '记忆范围', select('记忆范围', m.scope, [['local', '本机'], ['shared', '共享']], m.setScope))),
      h('p', { className: 'mp-hint' }, '手动记录保存在短期记忆中。'),
      m.error && failure(m.error),
      h('div', { className: 'mt-row mt-end' }, button('取消', close),
        button('添加记忆', save, 'add', 'primary', { disabled: m.busy || !m.text.trim() || m.importance < 1 || m.importance > 100 })))
  }

  const pinned = record => record.pinned && !record.retiredAt
  function ShortRow({ m, record: r, batch, show, full }) {
    const [menu, setMenu] = useState(false)
    const ref = useRef(null)
    useEffect(() => {
      if (!menu) return
      const outside = e => { if (!ref.current?.contains(e.target)) setMenu(false) }
      document.addEventListener('pointerdown', outside)
      return () => document.removeEventListener('pointerdown', outside)
    }, [menu])
    const update = action => {
      setMenu(false)
      void m.act({ action, id: r.id, ...(action === 'pin' ? { pinned: !r.pinned } : {}) })
    }
    const expanded = m.listView.expanded === r.id
    const body = r.text || r.title || ''
    const summary = body.replace(/\s+/g, ' ').trim()
    const automaticTitle = '手动记下：' + summary.slice(0, 24) + (summary.length > 24 ? '…' : '')
    const fold = body.length > 160 || r.botReply
    return h('article', { className: 'mt-card' },
      h('div', { className: 'mt-row mt-meta' },
        batch && h('input', { type: 'checkbox', checked: m.selected.includes(r.id), disabled: m.busy,
          'aria-label': '选择记忆 ' + body.slice(0, 40),
          onChange: e => m.setSelected(e.target.checked ? [...m.selected, r.id] : m.selected.filter(id => id !== r.id)) }),
        h('time', null, m.fmtStamp(r.createdAt)), r.room && h('strong', null, r.room),
        h('span', null, m.platformLabel(r.platform)), r.entryId && h('span', null, '#' + r.entryId),
        r.retiredAt && h('span', null, '已入档'), r.firstMet && h('span', null, '初次互动'),
        h('span', { className: 'mt-spacer' }),
        r.clarity && h('span', { className: 'mt-clarity ' + r.clarity }, m.clarityLabels[r.clarity] || r.clarity),
        h('div', { className: 'mt-menu', ref, onKeyDown: e => {
          if (e.key === 'Escape') { setMenu(false); ref.current.firstChild.focus() }
        }, onBlur: e => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false) } },
        tool('更多操作', 'more', () => setMenu(!menu), { 'aria-expanded': menu }),
        menu && h('div', { className: 'mt-pop' },
          button(r.pinned ? '取消常驻' : full ? '常驻已满' : '设为常驻', () => update('pin'), null, 'quiet',
            { disabled: m.busy || (!r.pinned && (full || Boolean(r.retiredAt))) }),
          button('遗忘', () => update('forget'), null, 'danger', { disabled: m.busy || r.pinned })))),
      r.title && r.title !== body && r.title !== automaticTitle && h('strong', null, r.title),
      h('p', { className: 'mt-text' }, fold && !expanded ? body.slice(0, 160) + (body.length > 160 ? '…' : '') : body),
      expanded && r.botReply && h('p', { className: 'mt-text mp-hint' }, r.botReply),
      h('div', { className: 'mt-row mt-meta' }, r.importance != null && '重要度 ' + r.importance,
        h('span', { className: 'mt-spacer' }),
        fold && button(expanded ? '收起' : '展开', () => m.toggleExpanded(r.id), null, 'quiet'),
        r.entryId && button('查看原文', () => show(r), 'note', 'quiet')))
  }

  function ShortView({ m, show, approvals }) {
    const [filters, setFilters] = useState(false)
    const [batch, setBatch] = useState(m.selected.length > 0)
    const [folded, setFolded] = useState(false)
    const v = m.listView
    const totalPins = m.cardRecords.filter(pinned).length
    const pins = m.filteredRecords.filter(pinned)
    const rest = m.filteredRecords.filter(r => !pinned(r))
    const pages = Math.max(1, Math.ceil(rest.length / v.pageSize))
    const page = Math.min(m.memoryPage, pages - 1)
    const groups = new Map()
    const today = new Date()
    const day = date => m.fmtStamp(date instanceof Date ? date.getTime() : date).slice(0, 10)
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
    for (const r of rest.slice(page * v.pageSize, (page + 1) * v.pageSize)) {
      const stamp = day(r.createdAt)
      const group = v.sort === 'importance' ? '按重要度' : stamp === day(today) ? '今天' : stamp === day(yesterday) ? '昨天' : '更早'
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push(r)
    }
    const row = record => h(ShortRow, { key: record.id, m, record, batch, show, full: totalPins >= 5 })
    const add = () => show('new')
    const filtered = m.listFiltered || v.room
    if (!m.snapshot) return m.error ? null : loading('正在读取短期记忆…')
    return h(React.Fragment, null,
      h('div', { className: 'mt-row mt-tools' },
        search('搜索短期记忆', v.q, q => m.changeList({ q })),
        select('房间', v.room || '', options('全部房间', m.cardRecords.map(r => r.room)), room => m.changeList({ room })),
        button('筛选', () => setFilters(!filters), 'filter', 'ghost', { 'aria-expanded': filters }),
        m.cardRecords.length > 0 && button(batch ? '完成' : '批量', () => { setBatch(!batch); m.setSelected([]) }),
        button('新建记忆', add, 'add', 'primary')),
      filters && h('div', { className: 'mp-list-tools' }, ...m.advancedFilters()),
      filtered && h('div', { className: 'mt-row mp-hint' }, '筛选结果 ' + m.filteredRecords.length + ' 条', button('重置筛选', m.resetList, null, 'quiet')),
      batch && m.hiddenSelected > 0 && h('p', { className: 'mp-alert warn' }, '已选项中有 ' + m.hiddenSelected + ' 条不在当前筛选中。'),
      batch && m.batchCard(),
      h('div', { className: 'mt-row mt-pins' },
        button('常驻记忆  ' + totalPins + ' / 5', () => setFolded(!folded), 'pin', 'quiet', { 'aria-expanded': !folded }),
        pins.length > 0 && h('span', { 'aria-hidden': true }, folded ? '▸' : '▾'),
        m.pinnedProposals?.total > 0 && button('待审批 ' + m.pinnedProposals.total, approvals)),
      !folded && pins.map(row),
      !m.cardRecords.length ? empty('还没有短期记忆', '记录偏好、约定或最近的进展。常驻记忆会保留在列表顶部。', button('记录第一条记忆', add, 'add'))
        : !m.filteredRecords.length && empty('没有匹配的记忆', '试试其他关键词或房间。', button('清除筛选', m.resetList), 'search'),
      ...[...groups].map(([title, records]) => h('section', { key: title, className: 'mt-group' },
        h('h2', null, title), ...records.map(row))),
      pager(page, pages, index => { m.setMemoryPage(index); document.getElementById('mt-content')?.scrollTo(0, 0) }))
  }

  function archiveRow(r, fmtStamp, mode) {
    return h('article', { className: 'mt-card', key: r.id || r.archive_id },
      h('div', { className: 'mt-row mt-meta' },
        h('time', null, fmtStamp(r.timestamp)), h('strong', null, r.project),
        r.topic && h('span', null, r.topic), r.entry_id && h('span', null, '#' + r.entry_id),
        r.source && h('span', null, r.source === 'actmem-archive' ? '卡片归档' : r.source),
        Boolean(r.sensitive) && h('strong', { className: 'mz-badge warn' }, '敏感内容'),
        mode !== 'keyword' && mode !== 'nearby' && r.similarity > 0 && h('span', null, '相似度 ' + Math.round(r.similarity * 100) + '%')),
      h('p', { className: 'mt-text' }, r.content ?? r.text))
  }

  const defaults = { q: '', mode: 'text', topic: '', source: '', days: '', sort: 'newest', page: 0, project: '' }
  function Archives({ stats, filters: f, change, fmtStamp, version }) {
    const [data, setData] = useState(null)
    const [retry, setRetry] = useState(0)
    const semantic = f.mode === 'semantic'
    const [nearbyFor, setNearbyFor] = useState(null)
    const nearby = nearbyFor === f
    const limit = 20
    useEffect(() => {
      const ctrl = new AbortController()
      setData(null)
      if (semantic && !f.q.trim()) return
      const timer = setTimeout(async () => {
        const scope = { project: f.project, topic: f.topic }
        const params = new URLSearchParams({ ...scope, q: f.q.trim(), source: f.source, sort: f.sort, limit, offset: f.page * limit })
        if (f.days) params.set('since', new Date(Date.now() - Number(f.days) * 86400000).toISOString())
        try {
          const result = semantic
            ? await palace.request('/search', { ...scope, query: f.q.trim(), n_results: limit, nearby }, ctrl.signal)
            : await palace.request('/memories?' + params, undefined, ctrl.signal)
          if (!ctrl.signal.aborted) setData(result)
        } catch (e) { if (!ctrl.signal.aborted) setData({ error: e.message }) }
      }, f.q ? 240 : 0)
      return () => { ctrl.abort(); clearTimeout(timer) }
    }, [f, version, retry, nearby])
    const pick = (label, key, values) => select(label, f[key], values, value => change({ ...f, page: 0, [key]: value }))
    const rows = data?.items || data?.results || []
    const fallback = semantic && data?.mode === 'keyword'
    const filtered = Object.keys(defaults).some(key => defaults[key] !== f[key])
    return h(React.Fragment, null,
      h('div', { className: 'mt-row mt-tools' },
        search(semantic ? '描述想找的记忆' : '搜索档案原文', f.q, q => change({ ...f, q, page: 0 })),
        pick('检索方式', 'mode', [['text', '原文检索'], ['semantic', '语义检索']])),
      h('div', { className: 'mt-row mt-tools' },
        pick('房间', 'project', options('全部房间', Object.keys(stats?.projects || {}))),
        pick('话题', 'topic', options('全部话题', Object.keys(stats?.topics || {}))),
        !semantic && pick('来源', 'source', options('全部来源', Object.keys(stats?.sources || {}))),
        !semantic && pick('时间', 'days', [['', '全部时间'], ['7', '近 7 天'], ['30', '近 30 天'], ['90', '近 90 天']]),
        !semantic && pick('排序', 'sort', [['newest', '最新优先'], ['oldest', '最早优先'], ['importance', '重要度优先']]),
        filtered && button('重置', () => change(defaults), null, 'quiet')),
      fallback && h('p', { className: 'mp-hint', role: 'status' }, data.fallbackReason === 'unknown-query'
        ? '当前模型无法充分识别查询文字，已用关键词检索。可在长期记忆设置中换用支持该语言的模型。'
        : '未获得语义匹配，已用关键词检索'),
      !nearby && !rows.length && data?.fallbackReason === 'no-vector-match' && button('查看相近记录', () => setNearbyFor(f)),
      nearby && button('返回严格检索', () => setNearbyFor(null)),
      semantic && !f.q.trim() ? empty('按含义查找', '输入一句话，查找意思相近的长期记忆。', null, 'search')
        : !data ? loading('正在检索档案…') : data.error ? failure(data.error, () => setRetry(retry + 1))
          : !rows.length ? empty(filtered ? '没有匹配的档案' : '还没有长期记忆',
            filtered ? '试试其他关键词或筛选条件。' : '带原文的记忆归档后会出现在这里，也可以从设置中导入。', null, 'long')
            : h(React.Fragment, null,
              !fallback && h('p', { className: 'mp-hint' }, nearby ? '相近记录仅供核对，未按匹配阈值筛选。' : semantic ? (data.mode === 'mixed' ? '语义和关键词匹配' : '语义匹配') : '共 ' + data.total + ' 条，含分块'),
              ...rows.map(row => archiveRow(row, fmtStamp, data.mode)),
              !semantic && pager(f.page, Math.ceil(data.total / limit), page => change({ ...f, page }))))
  }

  function Settings({ m, section, shared }) {
    if (section === 'rules') return h(React.Fragment, null, ...m.shortSettings(),
      h('div', { className: 'mt-row' },
        button('整理记忆', () => m.act({ action: 'maintain' }), null, 'ghost', { disabled: m.busy }),
        button('压缩记忆', () => m.act({ action: 'compact' }), null, 'ghost', { disabled: m.busy })))
    if (section === 'health') return h(React.Fragment, null,
      m.statusCard(), m.queueCard(), h(palace.OverviewTab, shared))
    return h(React.Fragment, null,
      section === 'data' && m.backupCard(),
      h(palace.SettingsTab, { ...shared, section }))
  }

  return function Management(m) {
    const [view, setView] = useState('short')
    const [section, setSection] = useState('')
    const [longTab, setLongTab] = useState('archive')
    const [filters, setFilters] = useState(defaults)
    const [original, setOriginal] = useState(null)
    const [dialog, show] = useState(null)
    const [snapshot, setSnapshot] = useState(null)
    const [error, setError] = useState('')
    const [reopening, setReopening] = useState(false)
    const [version, setVersion] = useState(0)
    const [toast, setToast] = useState(null)
    const generation = useRef(0)
    const notify = useCallback((kind, text) => setToast({ kind, text }), [])
    const closeToast = useCallback(() => setToast(null), [])
    const refreshStatus = useCallback(async () => {
      const id = ++generation.current
      try {
        const result = await palace.request('/status')
        if (id !== generation.current) return
        setSnapshot(result.snapshot)
        setError('')
      } catch (e) { if (id === generation.current) setError(e.message) }
    }, [])
    useEffect(() => { void refreshStatus() }, [view, section, refreshStatus])
    // 模型加载与卡片更新独立。轻量查询模型状态，避免反复扫描整个长期库。
    useEffect(() => {
      if (!snapshot?.models || typeof document === 'undefined') return
      let stopped = false, checking = false
      const check = async () => {
        if (stopped || checking || document.hidden) return
        checking = true
        const current = generation.current
        try {
          const { models } = await palace.request('/models/status')
          if (stopped || current !== generation.current || !models) return
          if (models.embedding !== snapshot.models.embedding || models.error !== snapshot.models.error) {
            await refreshStatus()
          }
        } catch { /* 保留上一次状态，恢复连接后重查。 */ }
        finally { checking = false }
      }
      const timer = setInterval(check, 5000)
      document.addEventListener('visibilitychange', check)
      return () => {
        stopped = true
        clearInterval(timer)
        document.removeEventListener('visibilitychange', check)
      }
    }, [snapshot, refreshStatus])
    const shared = { snapshot, notify, refreshStatus }
    async function reopen() {
      setReopening(true)
      try {
        await palace.request('/retry', {})
        setVersion(v => v + 1)
        notify('ok', '长期记忆数据层已重新打开')
      } catch (e) { notify('error', '重新打开失败，' + e.message) }
      finally { await refreshStatus(); setReopening(false) }
    }
    const refresh = () => {
      void m.refresh()
      void refreshStatus()
      setVersion(v => v + 1)
      setOriginal(null)
    }
    const open = entry => {
      show(null)
      setOriginal(entry)
      setLongTab('archive')
      setView('long')
    }
    const queues = m.snapshot?.archiveOut
    const problem = m.error || error || m.restoreNeedsRefresh || queues?.conflicts || queues?.invalid ||
      snapshot?.models?.error || ['error', 'degraded'].includes(snapshot?.state)
    const ready = m.snapshot && snapshot?.state === 'ready'
    const status = problem ? '需要处理' : !ready || snapshot.models?.embedding === 'loading' ? '准备中' : !m.snapshot.config.enabled ? '短期已关闭' : '运行正常'
    const nav = [['archive', '记忆档案'], ['rooms', '房间'], ['graph', '知识图谱'], ['diary', '日记']]
    function longContent() {
      if (longTab === 'rooms') return h(palace.PalaceTab, { key: version, notify, onOpenProject(project) {
        setFilters({ ...defaults, project })
        setLongTab('archive')
      } })
      if (longTab === 'graph') return h(palace.KnowledgeTab, { key: version, project: filters.project, notify })
      if (longTab === 'diary') return h(palace.DiaryTab, { key: version })
      if (original) return h(React.Fragment, null,
        h('div', { className: 'mt-row' }, button('返回档案列表', () => setOriginal(null), 'back')),
        archiveRow(original, m.fmtStamp))
      return h(Archives, { stats: snapshot?.stats, filters, change: setFilters, fmtStamp: m.fmtStamp, version })
    }
    return h('main', { className: 'memory-panel mempalace-panel mt-panel' },
      h('style', null, m.css + palace.css + css),
      h('header', { className: 'mp-head mt-head' },
        section && tool('返回记忆管理', 'back', () => setSection('')),
        h('div', { className: 'mp-head-main' },
          h('p', { className: 'mp-kicker' }, 'MEMTLE'),
          h('h1', null, section ? '记忆设置' : '记忆管理')),
        h('span', { className: 'mt-spacer' }),
        h('button', { className: 'mt-health' + (status === '运行正常' ? ' ok' : ''), type: 'button',
          onClick: () => setSection('health'), title: '查看运行状态' }, status),
        tool('刷新', 'refresh', refresh, { disabled: m.busy }),
        !section && tool('设置', 'settings', () => setSection('rules'))),
      section ? tabs('记忆设置', [['rules', '短期记忆'], ['model', '长期记忆'], ['data', '数据管理'], ['health', '运行状态']], section, setSection)
        : tabs('记忆类型', [['short', '短期记忆', m.snapshot?.records.length, 'short'],
          ['long', '长期记忆', snapshot?.stats?.total, 'long']], view, setView),
      h('div', { className: 'mp-body', key: section || view, id: 'mt-content', role: 'tabpanel', 'aria-labelledby': 'mt-' + (section || view) },
        h('div', { className: 'mp-panel' },
          m.error && failure(m.error, refresh), error && failure(error, refresh),
          snapshot?.state === 'degraded' && h('div', { className: 'mp-alert danger', role: 'alert' },
            h('span', null, '长期记忆暂时不可用。', snapshot.error, ' ', snapshot.hint),
            button('重新打开数据层', reopen, 'refresh', 'ghost', { disabled: reopening })),
          m.restoreNeedsRefresh && failure('记忆卡已替换，请重新读取状态。', refresh),
          section ? h(Settings, { m, section, shared }) : view === 'short' ?
            h(ShortView, { m, show, approvals: () => setSection('rules') }) :
            h(React.Fragment, null,
              h('nav', { className: 'mt-row mt-nav', 'aria-label': '长期记忆' },
                ...nav.map(([id, label]) => button(label, () => { setLongTab(id); setOriginal(null) }, null, 'quiet',
                  { key: id, 'aria-pressed': id === longTab }))),
              longContent()))),
      dialog === 'new' ? h(NewCard, { model: m, close: () => show(null) })
        : dialog && h(Original, { record: dialog, open, close: () => show(null), fmtStamp: m.fmtStamp }),
      m.notice && h('div', { className: 'mp-toast', role: 'status' }, m.notice),
      h(palace.Toast, { toast, onClose: closeToast }))
  }
}
