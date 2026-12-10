import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BandAgent, BandRun } from '../types'

// Una riga sopra il prompt con lo stato dei workflow (brigata) di questa sessione.
// La vista completa è l'estensione VS Code "Brigata Monitor".

const runs = atom({ plugin: 'brigata-live', key: 'bandRuns' } as const, [], { shape: 'band-runs-1' })
const agents = atom({ plugin: 'brigata-live', key: 'bandAgents' } as const, [], { shape: 'band-agents-1' })
const tick = atom({ plugin: 'brigata-live', key: 'tick' } as const, 0)

/** Dopo l'ultimo agente la riga resta visibile ancora per questo tempo. */
const LINGER_MS = 15000
const MAX_AGENTS = 300

/** Titoli delle fasi dal letterale meta dello script, senza eseguirlo. */
function phaseTitles(script: string): string[] {
  const start = script.indexOf('phases')
  if (start < 0) return []
  const end = script.indexOf(']', start)
  const block = script.slice(start, end < 0 ? undefined : end)
  const out: string[] = []
  let i = block.indexOf('title')
  while (i >= 0) {
    const colon = block.indexOf(':', i)
    let q = colon + 1
    while (q < block.length && block[q] === ' ') q++
    const quote = block[q]
    if (quote === "'" || quote === '"' || quote === '`') {
      const close = block.indexOf(quote, q + 1)
      if (close > q) out.push(block.slice(q + 1, close))
    }
    i = block.indexOf('title', colon)
  }
  return out
}

function metaName(script: string): string {
  const i = script.indexOf('name')
  if (i < 0) return ''
  const colon = script.indexOf(':', i)
  let q = colon + 1
  while (q < script.length && script[q] === ' ') q++
  const quote = script[q]
  if (quote !== "'" && quote !== '"' && quote !== '`') return ''
  const close = script.indexOf(quote, q + 1)
  return close > q ? script.slice(q + 1, close) : ''
}

const fmt = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

let timer: { cancel(): void } | null = null

/** Avvia il tic di un secondo che aggiorna la durata; si ferma da solo quando non lavora nessuno. */
function ensureTimer($: EngineInterface) {
  if (timer) return
  timer = $.clock.every(1000, async () => {
    const now = await $.clock.now()
    await update($, tick, () => now)
    const list = await read($, agents)
    const rs = await read($, runs)
    const busy = list.some(a => a.running) || rs.some(r => now - r.lastAt < LINGER_MS)
    if (!busy && timer) {
      timer.cancel()
      timer = null
    }
  })
}

export const register: Register = on => {
  on('tool.call', async ($, e, next) => {
    if (e.tool !== 'Workflow' || e.agentId) return next(e)
    const ran = await next(e)
    try {
      const input = (e as { input?: { script?: string; name?: string } }).input ?? {}
      const r = ran as { result?: { runId?: string; workflowName?: string; transcriptDir?: string; scriptPath?: string } }
      const res = r && 'result' in r ? r.result : undefined
      if (res?.runId) {
        let script = input.script ?? ''
        if (!script && res.scriptPath) script = await $.fs.read(res.scriptPath).catch(() => '')
        const now = await $.clock.now()
        const run: BandRun = {
          runId: res.runId,
          name: res.workflowName || metaName(script) || input.name || 'workflow',
          phases: phaseTitles(script),
          transcriptDir: (res.transcriptDir ?? '').split(String.fromCharCode(92)).join('/'),
          startedAt: now,
          lastAt: now,
        }
        await update($, runs, l => [...l.filter(x => x.runId !== run.runId), run].slice(-5))
      }
    } catch {
      // la riga è solo informativa: un errore qui non deve toccare il tool
    }
    return ran
  })

  on('agent.spawn', async ($, e, next) => {
    if (!e.workflow) return next(e)
    const runId = e.workflow.runId
    const res = await next(e)
    const agentId = (res as { agentId?: string }).agentId
    if (!agentId) return res
    try {
      const now = await $.clock.now()
      await update($, agents, l => [...l.filter(a => a.agentId !== agentId), { agentId, runId, phase: '', running: true }].slice(-MAX_AGENTS))
      await update($, runs, l => l.map(r => (r.runId === runId ? { ...r, lastAt: now } : r)))
      ensureTimer($)
      // la fase la scrive Claude Code nel meta.json dell'agente
      const run = (await read($, runs)).find(r => r.runId === runId)
      if (run?.transcriptDir) {
        const text = await $.fs.read(`${run.transcriptDir}/agent-${agentId}.meta.json`).catch(() => '')
        const phase = text ? String((JSON.parse(text) as { workflowPhase?: string }).workflowPhase ?? '') : ''
        if (phase) await update($, agents, l => l.map(a => (a.agentId === agentId ? { ...a, phase } : a)))
      }
    } catch {
      // informativa: ignora
    }
    return res
  })

  on('turn.complete', async ($, e, next) => {
    const id = e.agentId
    if (id) {
      const list = await read($, agents)
      const a = list.find(x => x.agentId === id && x.running)
      if (a) {
        const now = await $.clock.now()
        await update($, agents, l => l.map(x => (x.agentId === id ? { ...x, running: false } : x)))
        await update($, runs, l => l.map(r => (r.runId === a.runId ? { ...r, lastAt: now } : r)))
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const now = (await read($, tick)) || (await $.clock.now())
    const list = await read($, agents)
    const shown = (await read($, runs)).filter(r => {
      const mine = list.filter(a => a.runId === r.runId)
      return mine.some(a => a.running) || now - r.lastAt < LINGER_MS
    })
    if (!shown.length) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {shown.slice(-2).map(r => {
          const mine = list.filter(a => a.runId === r.runId)
          const live = mine.filter(a => a.running)
          const done = mine.length - live.length
          const current = (live.length ? live[live.length - 1] : mine[mine.length - 1])?.phase ?? ''
          const k = current ? r.phases.indexOf(current) + 1 : 0
          const phaseText = current ? (k > 0 ? `fase ${k}/${r.phases.length} ${current}` : current) : r.phases.length ? `${r.phases.length} fasi` : ''
          return (
            <Box key={r.runId} flexDirection="row" gap={1}>
              <Text color={live.length ? 'warning' : 'success'}>{live.length ? '●' : '✓'}</Text>
              <Text weight="semibold">Brigata</Text>
              <Text dimColor>·</Text>
              <Text>{r.name}</Text>
              {phaseText ? <Text dimColor>· {phaseText}</Text> : null}
              <Text dimColor>
                · {live.length ? `${live.length} al lavoro · ` : 'concluso · '}
                {done}/{mine.length} finiti · {fmt((live.length ? now : r.lastAt) - r.startedAt)}
              </Text>
            </Box>
          )
        })}
      </Box>
    )
  })
}
