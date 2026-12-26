import {features,pool} from './navigation.mjs'

// Local projections only. Each fact is usable solely through its visible MemPalace source.
const units='箱|台|张|本|盒|人|册|套|只|个|枚|件|元|吨|公斤|千克|小时|分钟|页|米|份|组|辆|支|次|天|封|盏|包|卷|块|根|把|瓶|部'
const amount=new RegExp('^(.{2,42}?)(库存(?:为|有|是)?|盘点后剩余|现有|剩余|还剩|结存|领走|领用|消耗|发出|出库|售出|补入|入库|新增|增加|减少)了? *(\\d+) *('+units+')$','u')
const unitQuestion=new RegExp('(?:多少|几) *('+units+')','u')
const ignored=/打算|计划|拟将|可能|准备|预计|尚未|没有|未曾|不曾|未能|并非|未归还|没还|未借走|不再|取消了借用/u
const compact=s=>s.replace(/[\s，。？！、,!?]/gu,'').replace(/[里中]?的/gu,'')
const days=/周[一二三四五六日天]/gu
const team=s=>s.match(/^([\p{Script=Han}]{1,8}?(?:小组|部门|中心|队|组|站|部|科|区))(?=的?排班|的?周|[：:])/u)?.[1]??''

export function events(text){
  const out=[]
  for(const raw of text.split(/[。；;！\n]/u)){
    const s=raw.trim()
    if(!s||ignored.test(s))continue
    const count=amount.exec(s)
    if(count){
      const [,key,verb,n,unit]=count
      const op=/补入|入库|新增|增加/u.test(verb)?'add':
        /领走|领用|消耗|发出|出库|售出|减少/u.test(verb)?'subtract':'set'
      out.push({key,kind:'balance',op,n:Number(n),unit})
      continue
    }
    const property=s.match(/^(.{2,36}?)(?:的)?(状态|场地|时间|地点|位置|负责人|颜色)(?:已)?(?:调整为|更新为|改为|改到|为|是|变为|变成)(.{1,30})$/u)
    if(property)out.push({kind:property[2],key:property[1],value:property[3]})
    const keeper=s.match(/^(.{2,32}?)(?:现)?由([\p{Script=Han}]{2,4})保管$/u)
    const borrow=s.match(/^([\p{Script=Han}]{2,4})(?:借走|借用)了?(.{2,32})$/u)
    const back=s.match(/^[\p{Script=Han}]{2,4}(?:把|将)(.{2,32}?)(?:归还给|还给|交还给)([\p{Script=Han}]{2,4})$/u)
    if(keeper||back){
      const [,key,value]=keeper??back
      out.push({kind:'custody',key,value,op:back?'return':'keep'})
    }else if(borrow)out.push({kind:'custody',key:borrow[2],value:borrow[1],op:'borrow'})
    for(const [,key,value] of s.matchAll(/(周[一二三四五六日天])(?:改|现)?由([\p{Script=Han}]{2,4})(?:值班|当班|轮值)/gu))
      out.push({kind:'duty',key,value,team:team(s)})
  }
  return out
}

const gap=reason=>({rows:[],route:'state-gap',gap:reason})
const proof=(facts,derived)=>({rows:[...new Set(facts.map(f=>f.row))],route:'state',derived})
function balance(facts,question){
  const start=facts.findLastIndex(f=>f.op==='set')
  if(start<0)return gap('missing-baseline')
  if(start && facts[start-1].row.at===facts[start].row.at)return gap('conflict')
  const chain=facts.slice(start)
  if(chain.some((f,i)=>i>0&&f.row.at===chain[i-1].row.at))return gap('conflict')
  const unit=chain[0].unit
  const asked=question.match(unitQuestion)?.[1]
  if(asked&&asked!==unit)return gap('unit')
  let value=0
  for(const f of chain){
    if(f.unit!==unit)return gap('unit')
    if(!Number.isSafeInteger(f.n))return gap('range')
    value+=f.op==='subtract'?-f.n:f.n
    if(!Number.isSafeInteger(value)||value<0)return gap('range')
  }
  const result=proof(chain,{kind:'balance',value,unit})
  return result.rows.length<=3?result:gap('over-budget')
}
function attributed(source,name,tail,index,role,candidates){
  if(!tail)return proof([source],{kind:role,value:name})
  const related=index.related(name).filter(e=>e.row!==source.row&&e.role==='actor')
  // Without an NER hit, allow only the full name immediately followed by a predicate.
  if(!name.includes('·'))for(const row of candidates){
    if(row===source.row||!row.text.startsWith(name)||ignored.test(row.text))continue
    const rest=row.text.slice(name.length)
    if(!/^(?:出行|最近|通常|经常|平时|擅长|喜欢|常用|偏爱|任职|工作|居住|周[一二三四五六日末])/u.test(rest))continue
    if(index.roles(row).length||/[，。；][^。]+/u.test(rest))continue
    related.push({row,name,role:'actor'})
  }
  const ranked=pool([...new Set(related.map(e=>e.row))],tail,new Map())
  const [a,b]=ranked
  if(!a?.hits||(b&&a.score-b.score<1))return gap('actor-detail')
  const other=related.find(e=>e.row===a.row)
  return {route:'role-join',rows:[source.row,a.row],path:[{row:source.row,role},other]
    .map(e=>({id:e.row.id,revision:e.row.revision,role:e.role,name}))}
}
function delegation(q,candidates,index){
  const m=q.match(/^(?:谁|哪位)(?:委托|指派)(.+?)[？?，,](?:这个人|他|她|对方|此人)(.+)$/u)??
    q.match(/^(?:委托|指派)(?:别人|他人)?(.+?)的(?:人|那位|同事)(.+)$/u)
  const assigned=q.match(/^(.+?)的(?:受托人|被委托人|受托者)(.+)$/u)
  if(!m&&!assigned)return
  const [,action,tail]=m??assigned
  const role=m?'assigner':'assignee'
  const terms=[...features(action)]
  const sources=candidates.filter(r=>terms.length&&terms.every(k=>r.keys.has(k)))
  const edges=sources.flatMap(r=>index.roles(r).filter(e=>e.role===role))
  if(edges.length!==1)return gap('delegation')
  return attributed(edges[0],edges[0].name,tail,index,role,candidates)
}

export function resolveEvents(question,candidates,index){
  const d=delegation(question,candidates,index)
  if(d)return d
  if(/最初|原来|一开始|最早|之前|总计|合计|一共.*和|相比|相差|分别|比较|哪次|为什么/u.test(question))return
  const duty=question.match(/(周[一二三四五六日天])(?:值班|当班|轮值)(?:的)?(?:同事|那位|人)?(.+)$/u)
  if(duty && question.match(days).length>1)return
  const kind=duty?'duty':/(?:谁.*保管|归还|还给谁|谁手里|谁借走|交还给谁)/u.test(question)?'custody':
    /几|多少|库存|剩余|还剩/u.test(question)?'balance':
    question.match(/状态|场地|时间|地点|位置|负责人|颜色/u)?.[0]
  if(!kind)return
  const q=compact(question)
  const all=candidates.flatMap(row=>row.events.filter(f=>f.kind===kind).map(f=>({...f,row})))
  const requested=duty?team(question):''
  let relevant=all.filter(f=>q.includes(compact(f.key))&&(!requested||f.team===requested))
  if(duty&&new Set(relevant.map(f=>f.team)).size>1)return gap('ambiguous-roster')
  if(!relevant.length){
    // Never collapse two sites into one just because they stock the same item.
    const partial=all.filter(f=>f.key.includes('的')&&q.includes(compact(f.key.split('的').at(-1))))
    if(partial.length)return gap('unbound-object')
    if(duty)return gap('missing-roster')
    return
  }
  const keys=new Set(relevant.map(f=>f.key))
  if(keys.size!==1)return gap('ambiguous')
  relevant.sort((a,b)=>a.row.at.localeCompare(b.row.at))
  if(kind==='balance')return balance(relevant,question)
  const last=relevant.at(-1)
  if(last.row.at===relevant.at(-2)?.row.at)return gap('conflict')
  if(kind==='duty'){
    const tail=/^(?:是)?谁[?？]?$/.test(duty[2])?'':duty[2]
    return attributed(last,last.value,tail,index,'duty',candidates)
  }
  if(kind==='custody'&&/归还|还给谁|交还给谁/u.test(question)&&last.op!=='return')return gap('missing-return')
  return proof([last],{kind,value:last.value,op:last.op})
}
