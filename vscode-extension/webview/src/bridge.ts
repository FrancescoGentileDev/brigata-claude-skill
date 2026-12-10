// Ponte dati: dentro VS Code parla con l'estensione via postMessage, nel browser (sandbox) via fetch.
import type { AgentDetail, Snapshot } from '../../src/core/model'

type VsApi = { postMessage(msg: unknown): void }
declare global {
  interface Window {
    acquireVsCodeApi?: () => VsApi
  }
}

const vscode = typeof window.acquireVsCodeApi === 'function' ? window.acquireVsCodeApi() : null
export const inVsCode = vscode !== null

let seq = 0
const waiting = new Map<number, (v: unknown) => void>()

if (vscode) {
  window.addEventListener('message', ev => {
    const msg = ev.data as { reqId?: number; data?: unknown }
    if (msg?.reqId && waiting.has(msg.reqId)) {
      waiting.get(msg.reqId)!(msg.data)
      waiting.delete(msg.reqId)
    }
  })
}

function ask<T>(type: string, payload: Record<string, string> = {}): Promise<T> {
  if (!vscode) {
    const url = type === 'snapshot' ? '/api/snapshot' : `/api/agent?run=${encodeURIComponent(payload.run)}&agent=${encodeURIComponent(payload.agent)}`
    return fetch(url).then(r => r.json() as Promise<T>)
  }
  const reqId = ++seq
  return new Promise<T>(resolve => {
    waiting.set(reqId, v => resolve(v as T))
    vscode.postMessage({ type, reqId, ...payload })
  })
}

export const fetchSnapshot = () => ask<Snapshot>('snapshot')
export const fetchAgent = (run: string, agent: string) => ask<AgentDetail | null>('agent', { run, agent })
