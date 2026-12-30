import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../dsh-mempalace/src/client.js', import.meta.url), 'utf8')
function render(size, width, connected = true) {
  const nodes = Array.from({ length: size }, (_, i) => ({ name: '测试房间名称' + i, memoryCount: i + 1 }))
  const edges = connected ? [{ projectA: nodes[0].name, projectB: nodes[1].name, strength: 1, topic: '共同话题' }] : []
  const state = [{ nodes, edges }, width]
  const elements = []
  const opened = []
  const react = {
    useState: initial => [state.length ? state.shift() : initial, () => {}],
    useEffect() {}, useRef: () => ({ current: null }), useMemo: fn => fn(), useCallback: fn => fn,
    createElement(type, props, ...children) { elements.push({ type, ...props, children }) },
  }
  let entry
  new Function('window', source)({ __ModuleLoader__: { load(value) { entry = value } } })
  entry.factory(() => react).views.PalaceTab({ onOpenProject: name => opened.push(name) })
  return { elements, opened, nodes }
}

test('connected rooms keep distinct targets and keyboard access', () => {
  const { elements, opened, nodes } = render(12, 680)
  const circles = elements.filter(e => e.type === 'circle')
  assert.equal(circles.length, nodes.length)
  for (const [i, a] of circles.entries()) {
    for (const b of circles.slice(i + 1)) {
      assert.ok(Math.hypot(a.cx - b.cx, a.cy - b.cy) > a.r + b.r)
    }
  }
  elements.find(e => e.type === 'g').onKeyDown({ key: 'Enter', preventDefault() {} })
  assert.deepEqual(opened, [nodes[0].name])
})

test('narrow, crowded and unlinked rooms retain full names, actions and available tunnels', () => {
  for (const args of [[12, 320], [40, 980], [12, 980, false]]) {
    const { elements, opened, nodes } = render(...args)
    const rooms = elements.filter(e => e.className === 'mz-room')
    assert.equal(rooms.length, nodes.length)
    assert.ok(elements.some(e => e.type === 'strong' && e.children.includes(nodes.at(-1).name)))
    rooms.at(-1).onClick()
    assert.deepEqual(opened, [nodes.at(-1).name])
    assert.equal(elements.some(e => e.title === '隧道列表'), args[2] !== false)
  }
})
