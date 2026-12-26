import {features,pool,wordBoundary} from './navigation.mjs'

const codes=value=>[...new Set(value.toUpperCase().match(/\b[A-Z][A-Z0-9]{0,9}[-_]?\d{1,9}\b/g)??[])]
const separate=/^(?:请问|请查|请找出|想知道)?(.{2,}?)的(?:那个人|那位同事|那位|这位|人|同事|伙伴|师傅)[，,]?(.{3,})$/u
const inbound=/领到|收到|接到|拿到|接收|签收|获得|收下|收件/u
const outbound=/转交|移交|交给|转给|发给|寄给|递给|交出|寄出|送出|转发/u
const transfer=/^(.{1,}?(?:交给|发给|送给|寄给|移交|转交|递给|转给).{0,8}?)[？?，,。；;](?:接收人|收件人|对方|那个人|接手的人|接收方|收到的人)(.{2,})$/u
const evidence=edge=>({id:edge.row.id,revision:edge.row.revision,role:edge.role,name:edge.name})
const active=edge=>edge.role==='actor'||edge.role==='sender'||edge.role==='assignee'
const plausible=h=>h && (h.hits>0 || h.similarity>=0.53)
const gap=reason=>({rows:[],path:[],reason})

// Shortcut only when each code names a unique source and there is a second literal anchor.
export function exactObjects(rows,query) {
  const ids=codes(query)
  if (!ids.length || ids.length>3) return
  const words=features(query.replace(/\b[A-Z][A-Z0-9]{0,9}[-_]?\d{1,9}\b/gi,''))
  const picked=[]
  for (const id of ids) {
    const matches=rows.filter(r=>codes(r.text).includes(id))
    if (!matches.length) return []
    if (matches.length!==1 || ![...words].some(k=>matches[0].keys.has(k))) return
    picked.push(matches[0])
  }
  return [...new Set(picked)]
}

function matchingRole(query) {
  if (/^(?:发起|曾经)?(?:委托|指派|委派|拜托)/u.test(query)) return e=>e.role==='assigner'
  if (inbound.test(query)) return e=>e.role==='receiver'
  if (outbound.test(query)) return e=>e.role==='sender'
  return active
}

function unique(list) {
  if (!plausible(list[0])) return
  if (list[1] && list[0].score-list[1].score<0.9) return
  return list[0].row
}

export function splitHops(question,expand=true) {
  const nominal=expand && (question.match(/^(.{2,}?)(?:者|人选|的那位)[，,、]?(?:他|她|其|此人)?(.{3,})$/u) ??
    question.match(/^(.{2,}?)的[\p{Script=Han}]{1,4}?(?:师|员|工|家|手|生)(?=在|平常|喜欢|最爱|担任)(.{3,})$/u))
  const match=question.match(separate) ?? (nominal||null) ??
    question.match(/^谁(.{2,}?)[，？?；;](?:他|她|这位|此人|对方)(.{2,})$/u) ??
    question.match(/^(.{2,}?)的是谁[？?，；;](?:他|她|这位|此人|对方)(.{2,})$/u)
  if (!match) return
  const [,seed,rest]=match
  const at=question.length-rest.length
  if(expand && question[at-1]==='人' && !wordBoundary(question,at))return
  return {seed,rest,next:rest.match(transfer)}
}

// Resolve each hop using evidence for that clause alone. A name is a constraint,
// never permission to swap a weak match for a more convenient neighbouring row.
export async function follow(question,candidates,index,signals,expand=false) {
  const parts=splitHops(question,expand)
  if(!parts)return
  const {seed,rest,next}=parts
  const starts=pool(candidates,seed,await signals(seed))
  // Close lexical matches with different roles are not equivalent. Never skip an
  // unsupported leading match to pick an arbitrary weaker one further down.
  const top=starts[0]?.score
  const leading=starts.filter(h=>top-h.score<0.9)
  if (leading.length>6) return gap('ambiguous')
  const compatible=leading.filter(h=>index.roles(h.row).some(matchingRole(seed)))
  const first=compatible.length===1 && compatible[0]===starts[0] ? unique(compatible) : unique(starts)
  if (!first) return gap('anchor')
  // Shared predicates such as "检查" do not identify what was inspected.
  // When the first word overlaps, require independent support for the rest.
  const phrase=seed.replace(/^(?:负责|曾经|正在|刚刚)/u,'').trim()
  if (phrase.length>=5 && first.text.includes(phrase.slice(0,2)) &&
      ![...features(phrase.slice(2))].some(k=>first.keys.has(k))) return gap('object')
  let subjects=index.roles(first).filter(matchingRole(seed))
  if(expand && subjects.some(e=>e.role==='assignee') && !outbound.test(seed))
    subjects=subjects.filter(e=>e.role==='assignee')
  if (subjects.length!==1) return gap('role')
  const path=[evidence(subjects[0])], rows=[first]
  let name=subjects[0].name
  for (const [i,part] of (next?[next[1],next[2]]:[rest]).entries()) {
    const relay=next && i===0
    const edges=index.related(name).filter(e=>!rows.includes(e.row) &&
      (relay ? e.role==='sender' : matchingRole(part)(e)))
    if (!edges.length) return gap('disconnected')
    const ranked=pool(candidates.filter(r=>!rows.includes(r)),part,await signals(part))
    const subset=ranked.filter(h=>edges.some(e=>e.row===h.row))
    const target=unique(subset)
    if (!target || (ranked[0].score-subset[0].score>3 && subset[0].hits<2))
      return gap('coverage')
    const edge=edges.find(e=>e.row===target)
    path.push(evidence(edge))
    rows.push(target)
    if (relay) {
      const recipients=index.roles(target).filter(e=>e.role==='receiver' && e.name!==name)
      if (recipients.length!==1) return gap('recipient')
      path.push(evidence(recipients[0]))
      name=recipients[0].name
    }
  }
  return {rows,path}
}
