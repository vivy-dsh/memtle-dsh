// Optional private-session adapter. All binding fields and selected references come from
// the host. No request text can change the acting subject, session or receipt ID.
import {restrictedMemoryAgent} from '../../../_shared/memory-audience.mjs'
import {evidenceTool,lookup} from '../../../dsh-actmem-recap/src/work-evidence.mjs'

export function bindDiva(memory,context) {
  function checked() {
    const s=context()
    if (s?.owner!==true || s.channel!=='private' || s.role!=='main' ||
        !s.agent?.session?.id || restrictedMemoryAgent(s.agent) ||
        !Number.isSafeInteger(s.epoch) || !memory.boundTo(s)) throw Error('Private binding required')
    return s
  }
  const home=checked()
  const session=home.agent.session
  const generation=home.epoch
  const thread=memory.thread()
  const tool=evidenceTool(()=>home.subject)
  function guard() {
    const s=checked()
    if (s.agent.session!==session || s.epoch!==generation) throw Error('Expired session')
    return s
  }
  return Object.freeze({
    async run(request,options,generate,deliver) {
      const ctx=guard()
      const {question,asOf,entry,mode}=request
      const current=mode==='focus'?ctx.current:undefined
      if (mode==='focus' && !current) throw Error('Missing focus')
      const receipt=mode==='receipt'
      const ref=ctx.receipt
      const input={question,asOf,entry:mode==='focus'?undefined:entry,current,mode:receipt?'off':mode}
      function confirm() {
        const now=guard()
        if (mode==='focus' && current!==now.current) throw Error('Expired focus')
        if (receipt) {
          const allowed=name=>!!now.agent.ctx.tools.get(name,now.agent)
          if (!ref || ref!==now.receipt || !allowed('work_evidence')) throw Error('Missing evidence reference')
          lookup(session,now.subject,{kind:'result',id:ref},allowed)
        }
      }
      return thread.run(input,{...options,guard:confirm},async(packet,signal)=>{
        if (receipt) {
          const source=JSON.parse(await tool.execute({kind:'result',id:ref},{agent:ctx.agent,signal}))
          confirm()
          signal.throwIfAborted()
          if (source.kind!=='result' || source.next!==null || source.ref.id!==ref)
            throw Error('Incomplete evidence')
          packet={...packet,route:'receipt',evidence:[{id:source.ref.id,text:source.text,kind:'tool'}]}
        }
        return generate(packet,signal)
      },deliver)
    },
  })
}
