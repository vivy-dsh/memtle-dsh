import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'

// Optional pinned token classifier. A name must resolve to a contiguous span in the input.
export async function localRecognizer(directory) {
  const root=resolve(directory)
  const files={
    'config.json':'fbcd62e5b97cf06ce28fb6eaf8f39d6e1e6c82ea9519e3df9c5adfb8571bff32',
    'tokenizer.json':'48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26',
    'tokenizer_config.json':'e6f3b96db926a37d4039995fbf5ad17de158dfb8f6343d607e4dbaad18d75f5a',
    'onnx/model_quantized.onnx':'7f8e1a4dac9c65d880b41c8ebedda02f074536f5ab249bdae66cfe41ae709dee',
  }
  for (const [file,expected] of Object.entries(files)) {
    const hash=createHash('sha256').update(readFileSync(resolve(root,file))).digest('hex')
    if (hash!==expected) throw Error('Unexpected NER file '+file)
  }
  const {pipeline}=await import('@huggingface/transformers')
  const model=await pipeline('token-classification',root,{local_files_only:true,dtype:'q8',
    session_options:{intraOpNumThreads:2}})
  return {
    async names(text) {
      const found=new Set()
      let name='', previous=-2
      for (const {index,word,entity} of await model(text.slice(0,480))) {
        if (entity==='B-PERSON') name=word
        else if (name && index===previous+1 && /^(I|E)-PERSON$/.test(entity)) {
          name+=word
          if (entity==='E-PERSON') {
            if (text.includes(name)) found.add(name)
            name=''
          }
        } else name=''
        previous=index
      }
      return [...found]
    },
    close:()=>model.dispose(),
  }
}
