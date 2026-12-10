import type { AgentState, RunStatus } from '../../src/core/model'

export const fmtDuration = (ms: number) => {
  if (!ms || ms < 0) return '0s'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

export const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

export const fmtClock = (t: number) => (t ? new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '')

export const fmtAgo = (t: number, now: number) => {
  const s = Math.round((now - t) / 1000)
  if (s < 60) return 'adesso'
  if (s < 3600) return `${Math.floor(s / 60)} min fa`
  if (s < 86400) return `${Math.floor(s / 3600)} h fa`
  return `${Math.floor(s / 86400)} g fa`
}

export const RUN_STATUS: Record<RunStatus, { label: string; tone: string }> = {
  running: { label: 'In corso', tone: 'live' },
  completed: { label: 'Completato', tone: 'ok' },
  killed: { label: 'Fermato', tone: 'muted' },
  failed: { label: 'Fallito', tone: 'err' },
  stale: { label: 'Interrotto', tone: 'warn' },
}

export const AGENT_STATE: Record<AgentState, { label: string; tone: string }> = {
  queued: { label: 'In coda', tone: 'muted' },
  running: { label: 'Al lavoro', tone: 'live' },
  done: { label: 'Finito', tone: 'ok' },
  error: { label: 'Errore', tone: 'err' },
  interrupted: { label: 'Interrotto', tone: 'warn' },
}
