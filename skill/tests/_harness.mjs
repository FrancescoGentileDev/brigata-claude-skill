// Runs a workflow script (menu.js, servizio.js) outside the Workflow tool, with fake agents.
// Mirrors the tool's contract: parallel() never rejects (failed thunks → null), a pipeline stage that
// throws drops the item to null, and Date.now() / Math.random() / new Date() throw as in the real runtime.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const readMeta = (file) => {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')
  const start = src.indexOf('export const meta = ')
  const end = src.indexOf('\n}\n', start)
  return new Function(`return ${src.slice(start + 'export const meta = '.length, end + 2)}`)()
}

export async function runWorkflow(file, args, responder) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/^export const meta/m, 'const meta')
  const calls = []
  const logs = []
  const phases = []
  let tick = 0
  const agent = async (prompt, opts = {}) => {
    const call = { label: opts.label, prompt, opts, start: tick++, end: null }
    calls.push(call)
    // Yield so that siblings started by parallel() are all in flight before any of them ends.
    await new Promise((r) => setTimeout(r, 2))
    try {
      const r = await responder(opts.label, prompt, opts, calls)
      return r === undefined ? null : r
    } finally {
      call.end = tick++
    }
  }
  const parallel = (thunks) => Promise.all(thunks.map((t) => Promise.resolve().then(t).catch(() => null)))
  const pipeline = (items, ...stages) => Promise.all(items.map(async (item, i) => {
    let r = item
    for (const stage of stages) {
      try { r = await stage(r, item, i) } catch { return null }
    }
    return r
  }))
  const FakeDate = function (...a) {
    if (!a.length) throw new Error('new Date() is not allowed in workflow scripts')
    return new Date(...a)
  }
  FakeDate.now = () => { throw new Error('Date.now() is not allowed in workflow scripts') }
  const FakeMath = Object.create(Math)
  FakeMath.random = () => { throw new Error('Math.random() is not allowed in workflow scripts') }
  const fn = new Function('args', 'agent', 'parallel', 'pipeline', 'phase', 'log', 'Date', 'Math',
    `return (async () => {${src}\n})()`)
  const result = await fn(args, agent, parallel, pipeline, (p) => phases.push(p), (m) => logs.push(m), FakeDate, FakeMath)
  return { result, calls, logs, phases, labels: calls.map((c) => c.label), byLabel: (l) => calls.filter((c) => c.label === l) }
}

// Two calls overlapped in time: both started before either ended.
export const overlapped = (a, b) => a.start < b.end && b.start < a.end
