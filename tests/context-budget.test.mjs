import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stepBudget } from '../dsh-actmem-recap/src/window-common.mjs'
import { installSubjectWindow } from '../dsh-actmem-recap/src/subject-window.mjs'

const ctx = {
  llm: {
    async resolveModelInfo(provider) {
      return { context: { contextWindow: 8192 }, ...(provider === 'limited' && { defaultMaxTokens: 1024 }) }
    },
  },
  tokenMeter: { measure: () => ({ totalTokens: 6000 }), estimateMessage: () => 100 },
}

test('switching providers refreshes only adapter defaults and leaves the old header intact', async () => {
  const config = Object.freeze({ provider: 'old', model: 'chat', maxTokens: 2048 })
  const auto = { config, adapterDefaults: { maxTokens: true } }
  const plan = (header, provider) => stepBudget(ctx, {}, header, {
    modelSelection: { provider, model: 'chat' }, extra: 100,
  })
  assert.equal((await plan(auto, 'unspecified')).available, 1580)
  assert.equal((await plan(auto, 'limited')).available, 556)
  assert.equal((await plan({ config }, 'limited')).available, -468)
  assert.equal((await plan({ config }, 'unspecified')).available, -468)
})

test('the subject window still enforces input capacity when the model omits its cap', async () => {
  const avatars = {}
  installSubjectWindow({ ...ctx, on() {}, effect: fn => fn() }, avatars)
  const request = { provider: 'unspecified', messages: [] }
  await avatars.window.check({}, request)
  await assert.rejects(avatars.window.check({}, { ...request, messages: Array(80).fill({}) }),
    /AVATAR_CONTEXT_BUDGET/)
})
