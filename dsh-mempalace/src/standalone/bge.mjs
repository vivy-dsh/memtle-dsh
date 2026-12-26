import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

// Optional local Chinese encoder. The model is supplied separately. Never fall back to a download.
export async function localEncoder(directory) {
  const path=resolve(directory)
  const expected={
    'config.json':'d4193ead3a810fd694fa8a31d7fc72fbaebc0668b603e398734bf2f6538ff42f',
    'tokenizer.json':'48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26',
    'tokenizer_config.json':'e6f3b96db926a37d4039995fbf5ad17de158dfb8f6343d607e4dbaad18d75f5a',
    'onnx/model_quantized.onnx':'15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc',
  }
  for (const [file,hash] of Object.entries(expected)) {
    if (createHash('sha256').update(readFileSync(resolve(path,file))).digest('hex')!==hash.toLowerCase())
      throw Error('Unexpected BGE file '+file)
  }
  const {pipeline}=await import('@huggingface/transformers')
  const model=await pipeline('feature-extraction',path,{local_files_only:true,dtype:'q8',
    session_options:{intraOpNumThreads:2}})
  return {
    name:'Xenova/bge-small-zh-v1.5-q8',dim:512,
    async encode(text) {
      const {data}=await model(text,{pooling:'cls',normalize:true})
      if (!(data instanceof Float32Array) || data.length!==512) throw Error('Invalid embedding')
      return data
    },
    close:()=>model.dispose(),
  }
}
