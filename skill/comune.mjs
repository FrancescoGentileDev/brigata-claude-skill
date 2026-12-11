// Brigata: helpers shared by the Node tools (analisi-run, calibrazione, preflight).
// Node >= 22, ESM, zero dependencies.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DEFAULT_ROOT = path.join(os.homedir(), '.claude', 'projects')

// Run JSON: an existing file path, or <root>/<project>/<session>/workflows/<id>.json. null if not found.
export function findRunJson(id, root = DEFAULT_ROOT) {
  if (!id) return null
  if (fs.existsSync(id) && fs.statSync(id).isFile()) return path.resolve(id)
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) return null
  for (const proj of fs.readdirSync(root)) {
    const pdir = path.join(root, proj)
    if (!fs.statSync(pdir).isDirectory()) continue
    for (const sess of fs.readdirSync(pdir)) {
      const f = path.join(pdir, sess, 'workflows', `${id}.json`)
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return f
    }
  }
  return null
}

// Loads a run: file, parsed JSON, runId and the agents folder (not checked for existence).
export function loadRun(id, root = DEFAULT_ROOT) {
  const file = findRunJson(id, root)
  if (!file) throw new Error(`run non trovato: ${id}`)
  let run
  try { run = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { throw new Error(`run non leggibile: ${file}: ${e.message}`) }
  const runId = (run && run.runId) || path.basename(file, '.json')
  const agentsDir = path.join(path.dirname(path.dirname(file)), 'subagents', 'workflows', runId)
  return { file, run, runId, agentsDir }
}

// Repo key: / separators, no trailing /, /c/... -> c:/... and lowercase on win32 only.
export function normRepo(p, platform = process.platform) {
  if (!p) return null
  let s = String(p).replace(/\\/g, '/')
  if (platform === 'win32') s = s.replace(/^\/([A-Za-z])(\/|$)/, '$1:/')
  s = s.replace(/\/+$/, '')
  if (platform === 'win32') s = s.toLowerCase()
  return s
}

const OPEN = '// <check-plan>'
const CLOSE = '// </check-plan>'

// Lines between the check-plan markers, markers excluded, LF line endings.
export function extractCheckPlan(source) {
  const lines = String(source).replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((l) => l.trim() === OPEN)
  const end = lines.findIndex((l, i) => i > start && l.trim() === CLOSE)
  if (start < 0 || end < 0) throw new Error('marcatori check-plan mancanti')
  return lines.slice(start + 1, end).join('\n')
}

// checkPlan function from a workflow script source (menu.js or servizio.js).
export function loadCheckPlan(scriptPath) {
  const block = extractCheckPlan(fs.readFileSync(scriptPath, 'utf8'))
  return new Function(`${block}\nreturn checkPlan`)()
}
