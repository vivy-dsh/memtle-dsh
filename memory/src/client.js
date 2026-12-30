window.__ModuleLoader__.load({
  id: 'dsh-local-memory',
  factory: (require) => {
    const React = require('react')
    const { createElement: h, useCallback, useEffect, useRef, useState } = React
    const API = '/dsh-memory/api'
    const MEMORY_CSS = `
      .memory-panel{--mp-line:var(--dsw-alias-border-l2,rgba(127,127,127,.24));--mp-line-strong:var(--dsw-alias-border-l3,rgba(127,127,127,.4));--mp-brand:var(--dsw-alias-brand-primary,#2f6fed);--mp-ok:var(--dsw-alias-state-success-primary,#1a7f4b);--mp-warn:var(--dsw-alias-state-warn-primary,#a86a00);--mp-bad:var(--dsw-alias-state-error-primary,#c43b3b);--mp-fg:var(--dsw-alias-label-primary,#1f2329);--mp-fg2:var(--dsw-alias-label-secondary,rgba(0,0,0,.64));--mp-fg3:var(--dsw-alias-label-tertiary,rgba(0,0,0,.46));--mp-bg:var(--dsw-alias-bg-base,#fff);--mp-bg1:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.04));--mp-bg2:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08));height:100%;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;background:var(--mp-bg);color:var(--mp-fg);font:13.5px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
      .memory-panel *{box-sizing:border-box}
      .memory-panel h1,.memory-panel h2,.memory-panel h3,.memory-panel p{margin:0}
      .memory-panel a{color:var(--mp-brand)}
      .mp-head{flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:18px;padding:15px 22px 13px;border-bottom:1px solid var(--mp-line);background:linear-gradient(135deg,color-mix(in srgb,var(--mp-brand) 10%,transparent),color-mix(in srgb,var(--mp-brand) 5%,transparent) 58%,transparent)}
      .mp-head-main{min-width:0}
      .mp-kicker{margin:0 0 2px;font-size:10.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--mp-fg3)}
      .mp-head h1{font-size:19px;font-weight:660;letter-spacing:.01em}
      .mp-sub{margin-top:3px;font-size:12px;color:var(--mp-fg2);max-width:660px}
      .mp-dots{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px 12px;padding-top:2px;max-width:54%}
      .mp-dot{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--mp-fg2);white-space:nowrap}
      .mp-dot::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--mp-fg3);box-shadow:0 0 0 3px rgba(127,127,127,.12);flex:none}
      .mp-dot.ok::before{background:var(--mp-ok);box-shadow:0 0 0 3px rgba(26,127,75,.16)}
      .mp-dot.warn::before{background:var(--mp-warn);box-shadow:0 0 0 3px rgba(168,106,0,.16)}
      .mp-dot.bad::before{background:var(--mp-bad);box-shadow:0 0 0 3px rgba(196,59,59,.16)}
      .mp-alerts{flex:none;display:flex;flex-direction:column;gap:6px;padding:8px 22px 0}
      .mp-alerts:empty{padding:0}
      .mp-alert{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 11px;border-radius:9px;border:1px solid var(--mp-line-strong);background:var(--mp-bg2);font-size:12px;color:var(--mp-fg2)}
      .mp-alert.danger{border-color:rgba(196,59,59,.35);background:rgba(196,59,59,.08);color:var(--mp-bad)}
      .mp-alert.warn{border-color:rgba(168,106,0,.35);background:rgba(168,106,0,.08);color:var(--mp-warn)}
      .mp-tabs{flex:none;display:flex;gap:2px;padding:0 14px;margin-top:8px;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;border-bottom:1px solid var(--mp-line);background:var(--mp-bg1)}
      .mp-tabs::-webkit-scrollbar{display:none}
      .mp-tab{flex:none;appearance:none;background:none;border:0;border-bottom:2px solid transparent;border-radius:6px 6px 0 0;margin:0;padding:9px 12px 7px;font:inherit;font-size:12.5px;font-weight:500;color:var(--mp-fg2);cursor:pointer;transition:background .15s,color .15s,border-color .15s}
      .mp-tab:hover{background:rgba(127,127,127,.08);color:var(--mp-fg)}
      .mp-tab.on{color:var(--mp-brand);border-bottom-color:var(--mp-brand);font-weight:650}
      .mp-tab:focus-visible{outline:2px solid var(--mp-brand);outline-offset:-2px}
      .mp-body{flex:1;min-height:0;overflow:auto;padding:14px 20px 26px;scrollbar-gutter:stable}
      .mp-panel{display:flex;flex-direction:column;gap:13px;width:100%;max-width:1060px;margin:0 auto;outline:0}
      .mp-card{margin:0;padding:13px 15px 15px;border:1px solid var(--mp-line);border-radius:12px;background:var(--mp-bg1);box-shadow:0 1px 2px rgba(16,24,40,.04);min-width:0}
      .mp-card-title{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:660;margin-bottom:6px}
      .mp-card-note{margin-bottom:8px;font-size:12px;color:var(--mp-fg2)}
      .mp-card-body{display:flex;flex-direction:column;gap:8px;min-width:0}
      .mp-card-body>p{font-size:12px;color:var(--mp-fg2);word-break:break-word}
      .mp-card-body>h3{font-size:12.5px;font-weight:650;margin-top:4px}
      .mp-card-body>label{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:1px 0;font-size:12.5px;color:var(--mp-fg2)}
      .mp-card-body>label.mp-field{flex-direction:column;align-items:stretch;gap:4px;font-size:11.5px;color:var(--mp-fg3)}
      .mp-card-body>label.mp-check{display:inline-flex;flex-wrap:nowrap;align-items:center;gap:7px;font-size:12.5px;color:var(--mp-fg);cursor:pointer}
      .mp-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px}
      .mp-stat{padding:9px 11px;border:1px solid var(--mp-line);border-radius:10px;background:var(--mp-bg);min-width:0}
      .mp-stat-value{display:block;font-size:22px;line-height:1.15;font-weight:650;letter-spacing:-.01em;font-variant-numeric:tabular-nums;word-break:break-word}
      .mp-stat-unit{margin-left:3px;font-size:11px;font-weight:500;color:var(--mp-fg3)}
      .mp-stat-label{display:block;margin-top:2px;font-size:11px;color:var(--mp-fg3)}
      .mp-stat.ok .mp-stat-value{color:color-mix(in srgb,var(--mp-ok) 72%,var(--mp-fg))}
      .mp-stat.warn .mp-stat-value{color:color-mix(in srgb,var(--mp-warn) 72%,var(--mp-fg))}
      .mp-stat.bad .mp-stat-value{color:color-mix(in srgb,var(--mp-bad) 72%,var(--mp-fg))}
      .mp-meter{height:9px;border-radius:999px;background:rgba(127,127,127,.18);overflow:hidden;margin:2px 0}
      .mp-meter-fill{height:100%;border-radius:999px;background:var(--mp-ok);transition:width .3s ease}
      .mp-meter-fill.warn{background:var(--mp-warn)}
      .mp-meter-fill.bad{background:var(--mp-bad)}
      .mp-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;border:1px solid var(--mp-line-strong);font-size:11px;line-height:1.6;color:var(--mp-fg2);background:rgba(127,127,127,.06);white-space:nowrap}
      .mp-chip.ok{color:color-mix(in srgb,var(--mp-ok) 72%,var(--mp-fg));border-color:rgba(26,127,75,.35);background:rgba(26,127,75,.1)}
      .mp-chip.warn{color:color-mix(in srgb,var(--mp-warn) 72%,var(--mp-fg));border-color:rgba(168,106,0,.35);background:rgba(168,106,0,.1)}
      .mp-chip.bad{color:color-mix(in srgb,var(--mp-bad) 72%,var(--mp-fg));border-color:rgba(196,59,59,.35);background:rgba(196,59,59,.1)}
      .mp-chip.info{color:var(--mp-brand);border-color:color-mix(in srgb,var(--mp-brand) 35%,transparent);background:color-mix(in srgb,var(--mp-brand) 10%,transparent)}
      .mp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:9px 12px}
      .mp-grid.wide{grid-template-columns:repeat(auto-fit,minmax(258px,1fr))}
      .mp-field{display:flex;flex-direction:column;gap:4px;margin:0;font-size:11.5px;color:var(--mp-fg3);min-width:0}
      .mp-field>input,.mp-field>select,.mp-field>textarea{width:100%}
      .mp-check{display:inline-flex;align-items:center;gap:7px;margin:2px 0;font-size:12.5px;color:var(--mp-fg);cursor:pointer}
      .mp-check input{width:15px;height:15px;accent-color:var(--mp-brand);margin:0;flex:none}
      .memory-panel input[type=text],.memory-panel input[type=number],.memory-panel input[type=password],.memory-panel input:not([type]),.memory-panel select,.memory-panel textarea{font:inherit;font-size:12.5px;color:var(--mp-fg);background:var(--mp-bg);border:1px solid var(--mp-line-strong);border-radius:8px;padding:5px 9px;height:31px;outline:none;transition:border-color .15s,box-shadow .15s}
      .memory-panel textarea{height:auto;min-height:76px;padding:8px 10px;resize:vertical;line-height:1.55}
      .memory-panel input[type=checkbox]{accent-color:var(--mp-brand)}
      .memory-panel input:focus,.memory-panel select:focus,.memory-panel textarea:focus{border-color:var(--mp-brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--mp-brand) 16%,transparent)}
      .memory-panel input:disabled,.memory-panel select:disabled,.memory-panel textarea:disabled{opacity:.55;cursor:not-allowed}
      .mp-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;height:31px;margin:0;padding:0 12px;border-radius:8px;border:1px solid var(--mp-line-strong);background:var(--mp-bg);color:var(--mp-fg);font:inherit;font-size:12px;font-weight:550;white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s,color .15s}
      .mp-btn:hover:not(:disabled){background:var(--mp-bg2);border-color:var(--mp-fg3)}
      .mp-btn:focus-visible{outline:2px solid var(--mp-brand);outline-offset:1px}
      .mp-btn:disabled{opacity:.45;cursor:not-allowed}
      .mp-btn-primary{background:var(--mp-brand);border-color:var(--mp-brand);color:#fff}
      .mp-btn-primary:hover:not(:disabled){background:var(--mp-brand);filter:brightness(1.07)}
      .mp-btn-danger{color:var(--mp-bad);border-color:rgba(196,59,59,.42);background:rgba(196,59,59,.07)}
      .mp-btn-danger:hover:not(:disabled){background:rgba(196,59,59,.14);border-color:var(--mp-bad)}
      .mp-btn-quiet{border-style:dashed;color:var(--mp-fg2)}
      .mp-actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}
      .mp-row{display:flex;flex-wrap:wrap;align-items:center;gap:7px;min-width:0}
      .mp-rec{padding:11px 12px;border:1px solid var(--mp-line);border-radius:10px;background:var(--mp-bg);display:flex;flex-direction:column;gap:5px;min-width:0}
      .mp-rec+.mp-rec{margin-top:8px}
      .mp-rec strong{font-size:13px;font-weight:620;word-break:break-word}
      .mp-rec p{font-size:12.5px;color:var(--mp-fg2);white-space:pre-wrap;word-break:break-word}
      .mp-rec small{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:11px;color:var(--mp-fg3);word-break:break-word}
      .mp-rec>.mp-actions{margin-top:2px}
      .mp-rec.mp-list-row{padding:10px 0;border:0;border-radius:0;background:transparent}
      .mp-rec.mp-list-row+.mp-rec.mp-list-row{margin-top:0;border-top:1px solid var(--mp-line)}
      .mp-rec.mp-list-row:hover{background:var(--mp-bg1)}
      .mp-list-tools{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px 10px;align-items:end;margin-bottom:9px}
      .mp-list-tools>.mp-field:first-child{grid-column:span 2}
      .mp-list-reset{margin-left:auto}
      .mp-list-status{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-height:25px;margin-bottom:8px}
      .mp-list-status>p{margin:0}
      .mp-list-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:14px;text-align:center;font-size:12px;color:var(--mp-fg3);border:1px dashed var(--mp-line-strong);border-radius:10px}
      .mp-rec-head{display:flex;align-items:flex-start;gap:8px;min-width:0}
      .mp-rec-check{width:15px;height:15px;margin:2px 0 0;flex:none;accent-color:var(--mp-brand)}
      .mp-rec-title{flex:1 1 auto;min-width:0;font-size:13px;font-weight:620;word-break:break-word;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
      .mp-rec-actions{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:flex-end;gap:6px;margin-left:auto;flex:none}
      .mp-rec-body{display:flex;flex-direction:column;gap:3px;min-width:0;padding-left:23px}
      .mp-rec p.mp-rec-text,.mp-rec p.mp-rec-reply{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;white-space:normal;text-wrap:pretty}
      .mp-rec p.mp-rec-text{-webkit-line-clamp:3}
      .mp-rec p.mp-rec-reply{color:var(--mp-fg3);-webkit-line-clamp:2}
      .mp-rec p.mp-rec-text.open,.mp-rec p.mp-rec-reply.open{-webkit-line-clamp:unset;display:block}
      .mp-rec-meta{font-variant-numeric:tabular-nums;color:var(--mp-fg2)}
      .mp-rec-meta>span,.mp-rec-meta>time{white-space:nowrap}
      .mp-rec-meta>time{font-weight:550}
      .mp-rec-meta>time+span:not(.mp-chip)::before,.mp-rec-meta>span:not(.mp-chip)+span:not(.mp-chip)::before{content:"· ";color:var(--mp-fg3)}
      .mp-linkbtn{appearance:none;background:none;border:0;border-radius:4px;padding:0;margin:2px 0 0;font:inherit;font-size:11.5px;font-weight:550;color:var(--mp-brand);text-align:left;cursor:pointer}
      .mp-linkbtn:hover{text-decoration:underline}
      .mp-linkbtn:focus-visible{outline:2px solid var(--mp-brand);outline-offset:2px}
      .mp-pager{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;padding-top:10px;border-top:1px solid var(--mp-line)}
      .mp-pager>.mp-actions{margin:0}
      .mp-item{padding:9px 11px;border:1px solid var(--mp-line);border-radius:10px;background:var(--mp-bg);display:flex;flex-wrap:wrap;align-items:center;gap:7px;min-width:0}
      .mp-item+.mp-item{margin-top:7px}
      .mp-item>span{font-size:12.5px;color:var(--mp-fg2);word-break:break-word}
      .mp-item>.mp-actions{margin:0 0 0 auto}
      .mp-item-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:6px 0;border-bottom:1px dashed var(--mp-line);font-size:12px;color:var(--mp-fg2);word-break:break-word}
      .mp-item-row:last-child{border-bottom:0;padding-bottom:0}
      .mp-item-row>span{flex:1 1 200px;min-width:0}
      .mp-pre{margin:0;padding:9px 11px;max-height:280px;overflow:auto;border:1px solid var(--mp-line);border-radius:9px;background:var(--mp-bg2);color:var(--mp-fg);font:11.5px/17px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
      .mp-hint{font-size:11.5px;color:var(--mp-fg3);word-break:break-word}
      .mp-empty{padding:14px;text-align:center;font-size:12px;color:var(--mp-fg3);border:1px dashed var(--mp-line-strong);border-radius:10px}
      .mp-toast{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:60;display:flex;align-items:center;gap:8px;max-width:min(560px,92vw);padding:9px 14px;border-radius:10px;border:1px solid var(--mp-line-strong);background:var(--mp-bg);color:var(--mp-fg);font-size:12.5px;box-shadow:0 8px 28px rgba(16,24,40,.18);animation:mp-in .18s ease}
      .mp-toast::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--mp-ok);flex:none}
      @keyframes mp-in{from{opacity:0;transform:translate(-50%,-6px)}to{opacity:1;transform:translate(-50%,0)}}
      @media(max-width:760px){.mp-head{flex-direction:column;gap:8px;padding:13px 14px 11px}.mp-dots{max-width:100%;justify-content:flex-start}.mp-alerts{padding:7px 14px 0}.mp-tabs{padding:0 8px;margin-top:7px}.mp-body{padding:11px 12px 20px}.mp-grid,.mp-grid.wide{grid-template-columns:1fr}.mp-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.mp-actions{gap:6px}.mp-btn{height:30px;padding:0 10px}.mp-list-tools{grid-template-columns:repeat(2,minmax(0,1fr))}.mp-list-tools>.mp-field:first-child{grid-column:span 2}.mp-rec-head{flex-wrap:wrap}.mp-rec-actions{margin-left:0;justify-content:flex-start}.mp-pager{flex-direction:column;align-items:flex-start}}
      @media(prefers-reduced-motion:reduce){.memory-panel *{transition:none!important;animation:none!important}}
    `
    async function request(path, body, signal) {
      const res = await fetch(`${API}${path}`, body === undefined ? { signal } : {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
      })
      const data = await res.json()
      if (!res.ok || data.ok === false) { const error = new Error([data.error, data.hint].filter(Boolean).join('：') || `HTTP ${res.status}`); error.code = data.code || ''; throw error }
      return data
    }
    /* 记忆列表：排序与筛选都在浏览器半边。卡里 `snapshot.records` 的顺序是服务端契约
       （初次互动/置顶/重要度优先，API 兼容），这里不改它，只派生一份能读成时间线的视图。 */
    const PLATFORM_LABEL = { qq: 'QQ', bili: 'B站', shared: '共享', local: '本机', pet: '桌宠' }
    const platformLabel = value => PLATFORM_LABEL[value] || value || '未知'
    const LIST_DEFAULTS = { q: '', sort: 'newest', platform: 'all', clarity: 'all', status: 'all', flag: 'all', pageSize: 50, expanded: '' }
    const LIST_SORTS = [['newest', '时间 · 最新→最早'], ['oldest', '时间 · 最早→最新'], ['importance', '重要度优先']]
    const LIST_FLAGS = [['pinned', '置顶'], ['firstMet', '初次互动'], ['owner', '管理员互动'], ['merged', '合并事件'], ['initial', '最初互动']]
    const LIST_PAGE_SIZES = [20, 50, 100]
    const pad2 = value => String(value).padStart(2, '0')
    function fmtStamp(value) {
      const time = typeof value === 'number' ? value : Date.parse(String(value ?? ''))
      if (!Number.isFinite(time)) return ''
      const date = new Date(time)
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }
    // 没有 title 的记录用正文前 60 字当标题，正文里再放全文，同一段不显示两遍。
    const headingOf = record => String(record.title || record.text || '').replace(/\s+/g, ' ').trim().slice(0, 60)
    const recordTime = record => { const time = Date.parse(String(record?.createdAt ?? '')); return Number.isFinite(time) ? time : null }
    const hasTag = (record, tag) => Array.isArray(record?.tags) && record.tags.includes(tag)
    function listMatches(record, view) {
      if (!record) return false
      if (view.room && record.room !== view.room) return false
      if (view.platform !== 'all' && String(record.platform ?? '') !== view.platform) return false
      if (view.clarity !== 'all' && String(record.clarity ?? '') !== view.clarity) return false
      if (view.status === 'active' && record.retiredAt) return false
      if (view.status === 'retired' && !record.retiredAt) return false
      if (view.flag === 'pinned' && record.pinned !== true) return false
      if (view.flag === 'firstMet' && record.firstMet !== true) return false
      if (view.flag === 'owner' && !hasTag(record, 'owner')) return false
      if (view.flag === 'merged' && !hasTag(record, 'merged')) return false
      if (view.flag === 'initial' && record.isInitial !== true) return false
      const keyword = String(view.q ?? '').trim().toLowerCase()
      if (!keyword) return true
      const haystack = [record.title, record.text, record.botReply, record.room, record.entryId].filter(Boolean).join('\n').toLowerCase()
      return haystack.includes(keyword)
    }
    function listSort(records, view) {
      const sorted = [...records]
      if (view.sort === 'importance') {
        return sorted.sort((a, b) => {
          const weight = (Number(b.importance) || 0) - (Number(a.importance) || 0)
          if (weight) return weight
          const left = recordTime(a), right = recordTime(b)
          return left === null || right === null ? 0 : right - left
        })
      }
      const direction = view.sort === 'newest' ? -1 : 1
      // 时间相同就 return 0：sort 是稳定排序，原顺序是最后一道保险，不会因为翻页跳位。
      return sorted.sort((a, b) => {
        const left = recordTime(a), right = recordTime(b)
        if (left === null && right === null) return 0
        if (left === null) return 1
        if (right === null) return -1
        return left === right ? 0 : (left - right) * direction
      })
    }
    function listCounts(records) {
      const platforms = new Map(), clarity = new Map()
      let retired = 0
      for (const record of records) {
        const platform = String(record?.platform ?? '')
        const level = String(record?.clarity ?? '')
        platforms.set(platform, (platforms.get(platform) || 0) + 1)
        clarity.set(level, (clarity.get(level) || 0) + 1)
        if (record?.retiredAt) retired += 1
      }
      return { platforms, clarity, retired }
    }
    function MemoryPanel({ Unified } = {}) {
      const [snapshot, setSnapshot] = useState(null)
      const [text, setText] = useState('')
      const [importance, setImportance] = useState(70)
      const [mergeTitle, setMergeTitle] = useState('')
      const [mergePinned, setMergePinned] = useState(true)
      const [scope, setScope] = useState('local')
      const [cardPreview, setCardPreview] = useState(null)
      const [backups, setBackups] = useState([])
      const [selected, setSelected] = useState([])
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [memoryPage, setMemoryPage] = useState(0)
      const [restoreNeedsRefresh, setRestoreNeedsRefresh] = useState(false)
      const [activeTab, setActiveTab] = useState('overview')
      // 列表的筛选/排序/每页/展开状态：一个对象，改动一次只重渲染一次。
      const [listView, setListView] = useState(LIST_DEFAULTS)
      const [pinnedProposals, setPinnedProposals] = useState(null)
      const refreshGeneration = useRef(0)
      const bodyRef = useRef(null)
      const listRef = useRef(null)
      const refresh = useCallback(async () => {
        const generation = ++refreshGeneration.current
        const [card, saved] = await Promise.allSettled([request('/card'), request('/backups')])
        if (generation !== refreshGeneration.current) return
        if (card.status === 'fulfilled') {
          setSnapshot(card.value)
          const ids = new Set(card.value.records.map(record => record.id))
          setSelected(current => current.filter(id => ids.has(id)))
        }
        else setSnapshot(null)
        if (saved.status === 'fulfilled') setBackups(saved.value.backups || [])
        const failure = [card, saved].find(result => result.status === 'rejected')
        setError(failure ? failure.reason.message : '')
        return !failure
      }, [])
      useEffect(() => { void refresh() }, [refresh])
      // 另一端的操作只在版本变化时触发完整读取。保留筛选、草稿和仍存在的勾选项。
      useEffect(() => {
        if (!Unified || busy || !snapshot?.version || typeof document === 'undefined') return
        let stopped = false, checking = false
        const check = async () => {
          if (stopped || checking || document.hidden) return
          checking = true
          const generation = refreshGeneration.current
          try {
            const { version } = await request('/card/version')
            if (!stopped && generation === refreshGeneration.current && version && version !== snapshot.version) await refresh()
          } catch { /* 短暂离线保留已显示的卡片，下次再查。 */ }
          finally { checking = false }
        }
        const timer = setInterval(check, 5000)
        document.addEventListener('visibilitychange', check)
        window.addEventListener('focus', check)
        return () => {
          stopped = true
          clearInterval(timer)
          document.removeEventListener('visibilitychange', check)
          window.removeEventListener('focus', check)
        }
      }, [Unified, busy, snapshot?.version, refresh])
      // 常驻提案只在「记忆卡」页用到，按需加载而不是并进 refresh：
      // 概览页没必要为它多打一次请求。
      const loadProposals = useCallback(async () => {
        try { setPinnedProposals(await request('/actmem/proposals')) } catch (e) { setPinnedProposals({ proposals: [], total: 0, pinnedCount: 0, error: e.message }) }
      }, [])
      useEffect(() => { if (Unified || activeTab === 'card') void loadProposals() }, [activeTab, loadProposals])
      async function decidePin(id, decision) {
        setBusy(true)
        try {
          await request('/actmem/decide-pin', { id, decision })
          setNotice(decision === 'approved' ? '已批准为常驻，这条记忆不再衰减。' : '已拒绝，这条记忆保持普通状态。')
          setError('')
          await Promise.all([refresh(), loadProposals()])
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      useEffect(() => {
        if (!notice) return
        const timer = setTimeout(() => setNotice(''), 4500)
        return () => clearTimeout(timer)
      }, [notice])
      useEffect(() => {
        if (bodyRef.current) bodyRef.current.scrollTop = 0
      }, [activeTab])
      async function act(body) {
        const confirmations = {
          forget: '确定遗忘这条短期记忆？操作前会备份记忆卡，已有的长期归档和备份会保留。',
          'merge-memories': `将选中的 ${body.ids?.length || 0} 条记忆合并为一个事件？原记录会从衰减卡移除，全量归档保留。`,
          'set-first-meet': '将选中的记忆设为初次互动？多条记录会合并，全量归档保留。',
          'clear-first-meet': '取消手动指定的初次互动？取消后这个位置为空。',
        }
        if (confirmations[body.action] && !window.confirm(confirmations[body.action])) return
        setBusy(true); setNotice('')
        try {
          const result = await request('/card', body)
          if (body.action === 'add') setText(current => current === body.text ? '' : current)
          if (['merge-memories', 'set-first-meet', 'maintain', 'compact'].includes(body.action)) setSelected([])
          else if (body.action === 'forget') setSelected(current => current.filter(id => id !== body.id))
          await refresh()
          if (Unified) await loadProposals()
          setNotice(body.action === 'merge-memories' ? `已合并 ${result.merged ?? body.ids.length} 条记忆` : body.action === 'compact' ? `已压缩，调整 ${result.steps ?? 0} 次` : body.action === 'maintain' ? (result.disabled ? '记忆已关闭，未进行整理' : result.changed ? '记忆整理完成，内容已更新' : '记忆整理完成，无需更改') : '记忆已更新')
          return true
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      async function restore(name) {
        if (!window.confirm('恢复这份备份？当前记忆会先保存为新备份。备份之后已处理的事件不会自动重放，恢复后相关记忆可能不在当前卡片中。')) return
        setBusy(true); setNotice('')
        try {
          await request('/restore', { name })
          setSelected([]); setMemoryPage(0); setSnapshot(null); setCardPreview(null)
          setNotice('记忆卡已恢复')
          setRestoreNeedsRefresh(!await refresh())
          if (Unified) await loadProposals()
        } catch (e) { if (e.code === 'MEMORY_RESTORE_PENDING') { setSelected([]); setMemoryPage(0); setSnapshot(null); setCardPreview(null); setRestoreNeedsRefresh(true); setNotice('记忆卡已替换，后续处理尚未完成') }; setError(e.message) } finally { setBusy(false) }
      }
      async function settings(changes) {
        setBusy(true)
        try { const result = await request('/settings', changes); await refresh(); return result.config } catch (e) { setError(e.message); return null } finally { setBusy(false) }
      }
      const button = (label, onClick, extra = {}) => {
        const { kind = 'ghost', className, ...rest } = extra
        return h('button', { type: 'button', disabled: busy, onClick, ...rest, className: ['mp-btn', `mp-btn-${kind}`, className].filter(Boolean).join(' ') }, label)
      }
      const cardRecords = snapshot?.records || []
      const listStats = listCounts(cardRecords)
      // 「记忆列表」严格按时间：默认最早→最新，筛选/排序只派生视图，不改 card 里的顺序。
      const filteredRecords = listSort(cardRecords.filter(record => listMatches(record, listView)), listView)
      const selectedRecords = cardRecords.filter(record => selected.includes(record.id))
      const selectedHasNonOwner = selectedRecords.some(record => !record.tags?.includes('owner'))
      const selectedHasFirstMet = selectedRecords.some(record => record.firstMet)
      const mergeFull = Unified && cardRecords.filter(r => r.pinned && !r.retiredAt && !selected.includes(r.id)).length >= 5
      const memoryPages = Math.max(1, Math.ceil(filteredRecords.length / listView.pageSize))
      const currentMemoryPage = Math.min(memoryPage, memoryPages - 1)
      const pageRecords = filteredRecords.slice(currentMemoryPage * listView.pageSize, (currentMemoryPage + 1) * listView.pageSize)
      const filteredIds = new Set(filteredRecords.map(record => record.id))
      const hiddenSelected = selectedRecords.filter(record => !filteredIds.has(record.id)).length
      const clarityLabels = { vivid: '清晰', clear: '清楚', fuzzy: '模糊', trace: '只剩印象', forgotten: '已遗忘' }
      const cx = (...parts) => parts.filter(Boolean).join(' ')
      const flatten = children => (Array.isArray(children) ? children.flat(Infinity) : [children])
      const card = (title, children, opts = {}) => h('section', { key: opts.key, className: cx('mp-card', opts.className) },
        title ? h('h2', { className: 'mp-card-title' }, title) : null,
        opts.note ? h('p', { className: 'mp-card-note' }, opts.note) : null,
        h('div', { className: 'mp-card-body' }, ...flatten(children)))
      const grid = (children, opts = {}) => h('div', { className: cx('mp-grid', opts.wide && 'wide') }, ...children.flat(Infinity))
      const actions = children => h('div', { className: 'mp-actions' }, ...children.flat(Infinity))
      const row = children => h('div', { className: 'mp-row' }, ...children.flat(Infinity))
      const chip = (label, tone) => h('span', { className: cx('mp-chip', tone) }, label)
      const stat = (label, value, unit, tone) => h('div', { key: label, className: cx('mp-stat', tone) },
        h('span', { className: 'mp-stat-value' }, value, unit ? h('span', { className: 'mp-stat-unit' }, unit) : null),
        h('span', { className: 'mp-stat-label' }, label))
      const meter = (value, tone) => h('div', { className: 'mp-meter', role: 'progressbar', 'aria-valuenow': value, 'aria-valuemin': 0, 'aria-valuemax': 100 },
        h('div', { className: cx('mp-meter-fill', tone), style: { width: `${Math.max(0, Math.min(100, value))}%` } }))
      const field = (label, control) => h('label', { className: 'mp-field' }, label, control)
      const empty = label => h('p', { className: 'mp-empty' }, label)
      const pre = value => h('pre', { className: 'mp-pre' }, value)
      const tabItems = [
        { id: 'overview', label: '概览' },
        { id: 'card', label: '记忆卡' },
        { id: 'settings', label: '设置' },
      ]
      const activeId = tabItems.some(item => item.id === activeTab) ? activeTab : 'overview'
      const goTab = id => setActiveTab(id)
      const onTabKeyDown = (event, index) => {
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          const next = event.key === 'Home' ? 0 : tabItems.length - 1
          setActiveTab(tabItems[next].id)
          if (typeof document !== 'undefined') document.getElementById(`mp-tab-${tabItems[next].id}`)?.focus()
          return
        }
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (!step) return
        event.preventDefault()
        const next = (index + step + tabItems.length) % tabItems.length
        setActiveTab(tabItems[next].id)
        if (typeof document !== 'undefined') document.getElementById(`mp-tab-${tabItems[next].id}`)?.focus()
      }
      const tabbar = h('div', { className: 'mp-tabs', role: 'tablist', 'aria-label': '记忆视图' },
        ...tabItems.map((item, index) => h('button', {
          key: item.id, id: `mp-tab-${item.id}`, type: 'button', role: 'tab',
          'aria-selected': activeId === item.id, 'aria-controls': `mp-panel-${item.id}`, tabIndex: activeId === item.id ? 0 : -1,
          className: cx('mp-tab', activeId === item.id && 'on'),
          onClick: () => setActiveTab(item.id), onKeyDown: event => onTabKeyDown(event, index),
        }, item.label)))
      const panel = (id, children) => h('div', {
        key: id, id: `mp-panel-${id}`, role: 'tabpanel', 'aria-labelledby': `mp-tab-${id}`, tabIndex: 0,
        className: 'mp-panel', hidden: activeId !== id, style: activeId === id ? undefined : { display: 'none' },
      }, ...children.flat(Infinity))
      const percent = Math.max(0, Math.min(100, Math.round(Number(snapshot?.status?.percent) || 0)))
      const capacityLevel = Math.max(Number(snapshot?.status?.level) || 0, Number(snapshot?.status?.alertLevel) || 0)
      const capacityTone = percent >= 90 || capacityLevel >= 3 ? 'bad' : percent >= 70 || capacityLevel >= 2 ? 'warn' : 'ok'
      const firstMetLabel = `初次互动：${snapshot?.firstMet?.source === 'manual' ? '手动指定' : '尚无'}${snapshot?.firstMet?.at ? ` · ${snapshot.firstMet.at.slice(0, 10)}` : ''}`
      const archivedCount = cardRecords.length
      const dots = [
        snapshot ? h('span', { key: 'enabled', className: cx('mp-dot', snapshot.config?.enabled === false ? 'warn' : 'ok') }, snapshot.config?.enabled === false ? '记忆已关闭' : '记忆已启用') : h('span', { key: 'enabled', className: 'mp-dot' }, '正在读取'),
        snapshot ? h('span', { key: 'capacity', className: cx('mp-dot', capacityTone) }, `容量 ${percent}%`) : null,
        snapshot ? h('span', { key: 'records', className: 'mp-dot' }, `${archivedCount} 条记忆`) : null,
        restoreNeedsRefresh || error ? h('span', { key: 'attention', className: 'mp-dot bad' }, restoreNeedsRefresh ? '待恢复输出' : '需要处理') : null,
      ]
      const queueCard = () => card('归档出站', [
            snapshot?.archiveOut
              ? grid([
                ['待投递', snapshot.archiveOut.pending],
                ['冲突', snapshot.archiveOut.conflicts],
                ['已确认', snapshot.archiveOut.receipts],
                ['无效', snapshot.archiveOut.invalid],
              ].map(([label, value]) => stat(label, value ?? 0, '条')))
              : h('p', { className: 'mp-hint' }, '尚未启用归档出站。'),
            snapshot?.archiveOut?.lastError?.message ? h('p', { role: 'alert', className: 'mp-hint' }, `最近错误：${snapshot.archiveOut.lastError.message}`) : null,
          ], { key: 'archive-out' })
      const overview = () => {
        // 用服务端的 `recent`（按时间倒序）；`records` 是按置顶/重要度排的，不能拿来当「最近」。
        const recent = snapshot?.recent?.length ? snapshot.recent : listSort(cardRecords, { sort: 'newest' }).slice(0, 5)
        return [
          card('记忆状态', [
            snapshot ? h('div', { className: 'mp-stats' },
              stat('衰减卡记录', cardRecords.length, '条'),
              stat('衰减卡字数', snapshot.status?.chars ?? 0, '字'),
              stat('可用备份', backups.length, '份')) : h('p', { className: 'mp-hint' }, '正在读取记忆卡…'),
            snapshot?.status ? meter(percent, capacityTone) : null,
            snapshot?.status ? row([
              chip(snapshot.status.levelLabel || '正常', capacityTone),
              h('span', { className: 'mp-hint' }, `已用 ${percent}%`),
              h('span', { className: 'mp-hint' }, `上次整理：${snapshot.status.lastMaintenanceAt || '尚无'}`),
            ]) : null,
            h('p', { className: 'mp-hint' }, firstMetLabel),
          ], { key: 'status' }),
          queueCard(),
          card('最近记忆', [
            recent.length ? recent.map(record => h('div', { key: record.id, className: 'mp-rec' },
              h('strong', null, record.title || record.text),
              record.text && record.title ? h('p', null, record.text) : null,
              h('small', null, `${record.room ? `[${record.room}] ` : ''}${record.entryId ? `#${record.entryId} · ` : ''}${platformLabel(record.platform)} · ${clarityLabels[record.clarity] || record.clarity || ''}${record.importance != null ? ` · 重要度 ${record.importance}` : ''}${record.createdAt ? ` · ${fmtStamp(record.createdAt) || String(record.createdAt).slice(0, 10)}` : ''}${record.pinned ? ' · 置顶' : ''}`))) : empty('尚无衰减记忆；在「记忆卡」页手动记录一条，或等待平台事件写入。'),
            actions([button('查看全部记忆', () => goTab('card'))]),
          ], { key: 'recent' }),
          card('快捷入口', [
            actions([
              button('打开记忆卡', () => goTab('card')),
              button('打开设置与备份', () => goTab('settings')),
            ]),
          ], { key: 'shortcuts' }),
        ]
      }
      const changeList = patch => { setListView(current => ({ ...current, ...patch })); setMemoryPage(0) }
      const resetList = () => { setListView(LIST_DEFAULTS); setMemoryPage(0) }
      const listFiltered = Boolean(String(listView.q).trim()) || listView.platform !== 'all' || listView.clarity !== 'all'
        || listView.status !== 'all' || listView.flag !== 'all' || listView.sort !== 'newest'
      const listActiveLabels = [
        String(listView.q).trim() ? `关键词「${String(listView.q).trim()}」` : '',
        listView.platform !== 'all' ? `平台「${platformLabel(listView.platform)}」` : '',
        listView.clarity !== 'all' ? `清晰度「${clarityLabels[listView.clarity] || listView.clarity}」` : '',
        listView.status === 'active' ? '仅在用' : (listView.status === 'retired' ? '仅已入档' : ''),
        listView.flag !== 'all' ? `标记「${(LIST_FLAGS.find(([id]) => id === listView.flag) || [null, listView.flag])[1]}」` : '',
        listView.sort !== 'newest' ? `排序「${(LIST_SORTS.find(([id]) => id === listView.sort) || [null, listView.sort])[1]}」` : '',
      ].filter(Boolean)
      const memoryListRow = record => {
        const body = String(record.text ?? '')
        const reply = String(record.botReply ?? '')
        const expanded = listView.expanded === record.id
        // 折叠只是显示层：正文始终在 DOM 里（查找、读屏、复制都还能用全文）。
        const foldable = body.length > 150 || reply.length > 100
        return h('article', { key: record.id, className: 'mp-rec mp-list-row' },
          h('div', { className: 'mp-rec-head' },
            h('input', {
              className: 'mp-rec-check', type: 'checkbox', disabled: busy,
              checked: selected.includes(record.id), 'aria-label': `选择记忆：${record.title || record.text}`,
              onChange: e => setSelected(current => e.target.checked ? [...current, record.id] : current.filter(id => id !== record.id)),
            }),
            h('strong', { className: 'mp-rec-title' }, headingOf(record)),
            h('div', { className: 'mp-rec-actions' },
              button(record.pinned ? '取消置顶' : '置顶', () => act({ action: 'pin', id: record.id, pinned: !record.pinned })),
              // 「遗忘」逐行出现、每次都要二次确认，不该按罕见危险操作那样常驻红色（不然 50 行就是一条红带）。
              button('遗忘', () => act({ action: 'forget', id: record.id }), { disabled: busy || record.pinned }))),
          h('div', { className: 'mp-rec-body' },
            body ? h('p', { className: cx('mp-rec-text', expanded && 'open') }, body) : null,
            reply ? h('p', { className: cx('mp-rec-reply', expanded && 'open') }, `回复：${reply}`) : null,
            // 时间放 meta 行第一位：每行一条竖线，竖扫就能读出时间线；其余字段用分隔符串起来。
            h('small', { className: 'mp-rec-meta' },
              record.createdAt ? h('time', { dateTime: record.createdAt }, fmtStamp(record.createdAt) || String(record.createdAt).slice(0, 10)) : null,
              record.room ? h('span', null, `[${record.room}]`) : null,
              record.entryId ? h('span', null, `#${record.entryId}`) : null,
              h('span', null, platformLabel(record.platform)),
              h('span', null, clarityLabels[record.clarity] || record.clarity || ''),
              record.importance != null ? h('span', null, `重要度 ${record.importance}`) : null,
              record.retiredAt ? chip('已入档') : null,
              record.pinned ? chip('置顶', 'info') : null,
              record.firstMet ? chip('初次互动', 'info') : (record.isInitial ? chip('最初互动') : null),
              hasTag(record, 'owner') ? chip('管理员互动') : null,
              hasTag(record, 'merged') ? chip('合并事件') : null),
            foldable ? h('button', {
              type: 'button', className: 'mp-linkbtn',
              onClick: () => setListView(current => ({ ...current, expanded: expanded ? '' : record.id })),
            }, expanded ? '收起' : '展开全文') : null))
      }
      const advancedFilters = () => [
          field('排序', h('select', { 'aria-label': '排序方式', value: listView.sort, onChange: e => changeList({ sort: e.target.value }) },
            ...LIST_SORTS.map(([id, label]) => h('option', { key: id, value: id }, label)))),
          field('平台', h('select', { 'aria-label': '平台筛选', value: listView.platform, onChange: e => changeList({ platform: e.target.value }) },
            h('option', { value: 'all' }, `全部平台（${cardRecords.length}）`),
            ...['qq', 'bili', 'shared', 'local', 'pet']
              .filter(platform => listStats.platforms.get(platform))
              .map(platform => h('option', { key: platform, value: platform }, `${platformLabel(platform)}（${listStats.platforms.get(platform)}）`)))),
          field('清晰度', h('select', { 'aria-label': '清晰度筛选', value: listView.clarity, onChange: e => changeList({ clarity: e.target.value }) },
            h('option', { value: 'all' }, '全部清晰度'),
            ...['vivid', 'clear', 'fuzzy', 'trace']
              .filter(level => listStats.clarity.get(level))
              .map(level => h('option', { key: level, value: level }, `${clarityLabels[level] || level}（${listStats.clarity.get(level)}）`)))),
          field('归档', h('select', { 'aria-label': '归档筛选', value: listView.status, onChange: e => changeList({ status: e.target.value }) },
            h('option', { value: 'all' }, '全部'),
            h('option', { value: 'active' }, `仅在用（${cardRecords.length - listStats.retired}）`),
            h('option', { value: 'retired' }, `仅已入档（${listStats.retired}）`))),
          field('标记', h('select', { 'aria-label': '标记筛选', value: listView.flag, onChange: e => changeList({ flag: e.target.value }) },
            h('option', { value: 'all' }, '全部标记'),
            ...LIST_FLAGS.map(([id, label]) => h('option', { key: id, value: id }, label)))),
          field('每页', h('select', { 'aria-label': '每页条数', value: String(listView.pageSize), onChange: e => changeList({ pageSize: Number(e.target.value) }) },
            ...LIST_PAGE_SIZES.map(size => h('option', { key: size, value: String(size) }, `${size} 条`)))),
      ]
      const memoryListCard = () => card('记忆列表', [
        h('div', { className: 'mp-list-tools', ref: listRef },
          field('关键词', h('input', { 'aria-label': '搜索记忆', value: listView.q, placeholder: '标题、正文、房间或编号…', onChange: e => changeList({ q: e.target.value }) })),
          ...advancedFilters()),
        h('div', { className: 'mp-list-status' },
          h('p', { className: 'mp-hint' }, listFiltered
            ? `筛选后 ${filteredRecords.length} 条 · 共 ${cardRecords.length} 条`
            : `共 ${cardRecords.length} 条`),
          filteredRecords.length ? h('span', { className: 'mp-hint' }, `第 ${currentMemoryPage + 1} / ${memoryPages} 页`) : null,
          selected.length ? h('p', { className: 'mp-hint' }, `已选择 ${selected.length} 条${hiddenSelected ? `（其中 ${hiddenSelected} 条不在当前筛选）` : ''}`) : null,
          selected.length ? button('清除选择', () => setSelected([]), { kind: 'quiet' }) : null,
          h('div', { className: 'mp-list-reset' }, filteredRecords.length ? button('重置筛选', resetList, { disabled: busy || !listFiltered }) : null)),
        ...(filteredRecords.length === 0
          ? [h('div', { key: 'empty', className: 'mp-list-empty' },
            cardRecords.length === 0
              ? '记忆卡里还没有记录；在下方「记录一条记忆」写一条，或等待平台事件写入。'
              : `当前筛选（${listActiveLabels.join('、') || '全部'}）没有匹配到记忆。`,
            cardRecords.length ? button('重置筛选', resetList) : null)]
          : pageRecords.map(memoryListRow)),
        memoryPages > 1 ? h('div', { className: 'mp-pager' },
          h('span', { className: 'mp-hint' }, `第 ${currentMemoryPage + 1} / ${memoryPages} 页`),
          actions([
            button('上一页', () => { setMemoryPage(Math.max(0, currentMemoryPage - 1)); listRef.current?.scrollIntoView?.({ block: 'start' }) }, { disabled: busy || currentMemoryPage === 0 }),
            button('下一页', () => { setMemoryPage(currentMemoryPage + 1); listRef.current?.scrollIntoView?.({ block: 'start' }) }, { disabled: busy || currentMemoryPage + 1 >= memoryPages }),
          ])) : null,
      ], { key: 'list', note: '按时间排序；筛选与排序只影响这个列表的显示，不改动卡里的记忆。' })
      const batchCard = () => card('批量操作', [
          h('p', null, firstMetLabel),
          h('p', null, `已选择 ${selected.length} 条；初次互动只能选择管理员相关的记忆${selectedHasNonOwner ? '（当前包含其他记忆）' : ''}${selectedHasFirstMet ? '；初次互动记录不能直接合并' : ''}`),
          h('p', { className: 'mp-hint' }, '每次合并最多 50 条，标记初次互动最多 20 条；这个位置不会自动产生，只能手动指定。'),
          grid([
            field('合并后的事件标题', h('input', { 'aria-label': '合并后的事件标题', value: mergeTitle, placeholder: '合并后的事件标题（可选）', onChange: e => setMergeTitle(e.target.value) })),
            h('label', { className: 'mp-check' }, h('input', { 'aria-label': '合并后置顶', type: 'checkbox', checked: !mergeFull && mergePinned, disabled: Boolean(mergeFull), onChange: e => setMergePinned(e.target.checked) }), mergeFull ? '常驻已满，合并后不置顶' : '合并后置顶'),
          ], { wide: true }),
          actions([
            button('合并所选', () => act({ action: 'merge-memories', ids: selected, title: mergeTitle, pinned: !mergeFull && mergePinned }), { disabled: busy || selected.length < 2 || selected.length > 50 || selectedHasFirstMet, kind: 'primary' }),
            button('标记初次互动', () => act({ action: 'set-first-meet', ids: selected }), { disabled: busy || !selected.length || selected.length > 20 || selectedHasNonOwner }),
            button('清除初次互动', () => act({ action: 'clear-first-meet' }), { kind: 'danger' }),
          ]),
        ], { key: 'batch' })
      const addCard = () => card('记录一条记忆', [
          h('textarea', { value: text, onChange: e => setText(e.target.value), placeholder: '写下一条记忆', 'aria-label': '记忆内容' }),
          grid([
            field('重要度', h('input', { 'aria-label': '记忆重要度', type: 'number', min: 1, max: 100, value: importance, onChange: e => setImportance(Number(e.target.value)) })),
            field('记忆范围', h('select', { value: scope, onChange: e => setScope(e.target.value), 'aria-label': '记忆范围' },
              h('option', { value: 'local' }, '本机'), h('option', { value: 'shared' }, '共享'))),
          ]),
          actions([
            button('添加记忆', () => act({ action: 'add', text, scope, importance }), { disabled: busy || !text.trim() || importance < 1 || importance > 100, kind: 'primary' }),
            button('整理记忆', () => act({ action: 'maintain' })),
            button('压缩记忆', () => act({ action: 'compact' })),
          ]),
        ], { key: 'add' })
      const pinsCard = () => card('常驻提案', [
          h('p', null, pinnedProposals
            ? `待批 ${pinnedProposals.total ?? 0} 条 · 已常驻 ${pinnedProposals.pinnedCount ?? 0}/5`
            : '正在读取…'),
          h('p', { className: 'mp-hint' }, '模型只能提议，批准必须由人来做。批准后这条记忆永久保留、不再衰减，占掉 5 个常驻位之一。'),
          pinnedProposals?.error ? h('p', { className: 'mp-hint' }, `读取失败：${pinnedProposals.error}`) : null,
          pinnedProposals && (pinnedProposals.proposals || []).length === 0
            ? h('p', { className: 'mp-empty' }, '没有待批的常驻提案。')
            : null,
          ...(pinnedProposals?.proposals || []).map(item => h('div', { key: item.id, className: 'mp-row' },
            h('div', null,
              h('p', null, item.reason || '（这条提案没有写理由）'),
              h('p', { className: 'mp-hint' },
                `记忆 ${item.recordId}`,
                item.stale ? ' · 已超过 30 天' : '',
                item.proposedAt ? ` · 提议于 ${String(item.proposedAt).slice(0, 16).replace('T', ' ')}` : '')),
            actions([
              button('批准常驻', () => decidePin(item.id, 'approved'), { kind: 'primary', disabled: busy || (pinnedProposals.pinnedCount ?? 0) >= 5 }),
              button('拒绝', () => decidePin(item.id, 'rejected'), { disabled: busy }),
            ]))),
        ], { key: 'pins' })
      const statusCard = () => card('卡片现状', [
          h('p', null, '日常提示词使用衰减记忆卡，按平台和设置筛选。'),
          h('div', { className: 'mp-stats' },
            stat('记录', cardRecords.length, '条'),
            stat('已入档', listStats.retired, '条'),
            stat('字数', snapshot?.status?.chars ?? 0, '字'),
            stat('容量', percent, '%', capacityTone)),
          snapshot?.status ? meter(percent, capacityTone) : null,
          h('p', null, snapshot?.status ? `容量状态：${snapshot.status.levelLabel || '正常'} · ${snapshot.status.percent ?? 0}% · 最近整理：${snapshot.status.lastMaintenanceAt || '尚无'}` : '正在读取…'),
          snapshot?.status && Math.max(Number(snapshot.status.level) || 0, Number(snapshot.status.alertLevel) || 0) > (Number(snapshot.status.acknowledgedLevel) || 0) ? actions([button('确认容量提醒', () => act({ action: 'ack', level: Math.max(Number(snapshot.status.level) || 0, Number(snapshot.status.alertLevel) || 0) }), { kind: 'primary' })]) : null,
          actions([button('查看记忆卡原文', async () => { setBusy(true); try { setCardPreview(await request('/card/preview')); setError('') } catch (e) { setError(e.message) } finally { setBusy(false) } })]),
          cardPreview ? h('div', null, cardPreview.truncated ? h('p', { className: 'mp-hint' }, '仅显示前 200 KB。') : null, pre(cardPreview.text || '（暂无记忆卡）')) : null,
        ], { key: 'card' })
      const cardTab = () => [memoryListCard(), batchCard(), addCard(), pinsCard(), statusCard()]
      const numericSettings = snapshot ? [
        ['maxChars', '衰减卡字数上限', 0], ['warnChars', '容量警告字数', 0],
        ['maxRecords', '衰减卡记录上限', 100, 2000], ['minOwnerImportance', '管理员记忆保护阈值', 50, 100],
        ['fullMaxBytes', '全量卡上限（GB）', 0, 100, 1024 ** 3],
        ['recentDays', '最近 N 天保持清楚', 1, 60], ['fuzzyAfterDays', '多少天后开始模糊', 0, 60],
        ['forgetAfterDays', '多少天后可以遗忘', 7, 365], ['dailyHour', '每日整理时间（点）', 0, 23],
      ].map(([key, label, min, max, factor = 1, nested = false]) => {
        const raw = nested ? snapshot.config.injectMaxChars?.[key] : snapshot.config[key]
        return h('label', { key, className: 'mp-field' }, label,
          h('input', {
            key: `${key}:${raw}`, type: 'number', min, max, step: factor > 1 ? 0.5 : 1, disabled: busy,
            'aria-label': label, defaultValue: Number(raw) / factor,
            onBlur: async e => {
              const target = e.target, original = target.value, value = Number(original)
              if (original.trim() && Number.isFinite(value) && value >= min && (max === undefined || value <= max)) {
                const saved = await settings(nested ? { injectMaxChars: { [key]: Math.round(value * factor) } } : { [key]: Math.round(value * factor) })
                const actual = nested ? saved?.injectMaxChars?.[key] : saved?.[key]
                if (actual !== undefined && target.value === original) target.value = String(Number(actual) / factor)
                return
              }
              target.value = String(Number(raw) / factor)
            },
          }))
      }) : null
      const backupCard = () => card('备份', [
          h('p', null, '恢复备份前会先保存当前记忆卡；备份之后已处理的事件不会自动重放。'),
          backups.length ? backups.map(name => h('div', { key: name, className: 'mp-item-row' }, h('span', null, name.startsWith('memory-card-legacy-unattributed-') ? `旧版备份（来源未标注）：${name}` : name), button('恢复', () => restore(name), { kind: 'danger' }))) : empty('暂无备份'),
        ], { key: 'backups' })
      const settingsTab = (includeBackup = true) => [
        card('记忆设置', [
          h('label', { className: 'mp-check' }, h('input', { type: 'checkbox', disabled: busy || !snapshot, checked: snapshot?.config?.enabled === true, onChange: e => settings({ enabled: e.target.checked }) }), '启用记忆'),
        ], { key: 'settings' }),
        snapshot ? card('容量、遗忘与注入规则', [
          h('p', { className: 'mp-hint' }, '数字在离开输入框时保存；0 字符上限表示不限制。'),
          h('p', { className: 'mp-hint' }, '衰减卡条数超限时，可移除的记录会先归档；置顶和受保护的记忆可能使条数超过上限。'),
          grid(numericSettings),
          h('label', { className: 'mp-check' }, h('input', { type: 'checkbox', disabled: busy, checked: snapshot.config.autoCompact === true, onChange: e => settings({ autoCompact: e.target.checked }) }), '满 100% 自动压缩'),
        ], { key: 'limits' }) : card('容量、遗忘与注入规则', [empty('记忆卡不可读，暂时无法调整设置。')], { key: 'limits' }),
        ...(includeBackup ? [backupCard()] : []),
      ]
      if (Unified) return h(Unified, {
        css: MEMORY_CSS, snapshot, busy, act, error, notice, restoreNeedsRefresh,
        refresh: async () => {
          if (await refresh()) setRestoreNeedsRefresh(false)
          await loadProposals()
        },
        cardRecords, filteredRecords, listView, changeList, resetList, listFiltered, advancedFilters,
        toggleExpanded: id => setListView(current => ({ ...current, expanded: current.expanded === id ? '' : id })),
        memoryPage, setMemoryPage, selected, setSelected, hiddenSelected, batchCard, pinnedProposals,
        text, setText, importance, setImportance, scope, setScope, fmtStamp, clarityLabels, platformLabel,
        shortSettings: () => [...settingsTab(false), pinsCard()], statusCard, backupCard, queueCard,
      })
      return h('main', { className: 'memory-panel' },
        h('style', null, MEMORY_CSS),
        h('header', { className: 'mp-head' },
          h('div', { className: 'mp-head-main' },
            h('p', { className: 'mp-kicker' }, 'DSH · 长期记忆'),
            h('h1', null, '记忆'),
            h('p', { className: 'mp-sub' }, '维护长期记忆与衰减记忆卡。')),
          h('div', { className: 'mp-dots' }, ...dots)),
        h('div', { className: 'mp-alerts' },
          error ? h('div', { className: 'mp-alert danger', role: 'alert' }, h('span', null, error), button('关闭提示', () => setError(''), { kind: 'quiet' })) : null,
          restoreNeedsRefresh ? h('div', { className: 'mp-alert warn', role: 'alert' }, h('span', null, '记忆卡已替换，后续处理尚未完成。'), button('重新读取记忆状态', async () => { setBusy(true); try { if (await refresh()) { setRestoreNeedsRefresh(false); setNotice('记忆状态已更新') } } finally { setBusy(false) } })) : null),
        tabbar,
        h('div', { className: 'mp-body', ref: bodyRef },
          panel('overview', overview()),
          panel('card', cardTab()),
          panel('settings', settingsTab())),
        notice ? h('div', { className: 'mp-toast', role: 'status' }, notice) : null)
    }
    function Icon({ size = 20 }) { return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true }, h('path', { d: 'M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5' })) }
    function mount(ctx, Unified) {
      const Panel = Unified ? () => h(MemoryPanel, { Unified }) : MemoryPanel
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'memory', inject: () => ({}) }, Panel))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'memory', order: 12, label: () => Unified ? 'Memtle 记忆管理' : 'memtle记忆管理' }, Icon))
    }
    return { inject: ['slots'], mount, apply(ctx) { mount(ctx) } }
  },
})
