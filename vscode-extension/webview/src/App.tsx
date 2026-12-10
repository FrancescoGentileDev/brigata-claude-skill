import { useEffect, useMemo, useState } from 'react'

import type { Snapshot } from '../../src/core/model'
import { fetchSnapshot, inVsCode } from './bridge'
import { AgentDrawer } from './components/AgentDrawer'
import { PhaseBoard } from './components/PhaseBoard'
import { RunHeader } from './components/RunHeader'
import { RunList } from './components/RunList'
import { Timeline } from './components/Timeline'

const POLL_MS = 1000

export function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [runKey, setRunKey] = useState<string>('')
  const [agentId, setAgentId] = useState<string>('')
  const [now, setNow] = useState(Date.now())
  const [view, setView] = useState<'fasi' | 'cronologia'>('fasi')

  useEffect(() => {
    let alive = true
    const tick = async () => {
      try {
        const s = await fetchSnapshot()
        if (!alive) return
        setSnap(s)
        setError('')
      } catch (e) {
        if (alive) setError(String(e))
      }
      if (alive) setNow(Date.now())
    }
    void tick()
    const t = setInterval(tick, POLL_MS)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  const runs = snap?.runs ?? []
  // segue il run in corso più recente finché l'utente non ne sceglie uno
  const run = useMemo(() => runs.find(r => r.key === runKey) ?? runs[0], [runs, runKey])
  const agent = run?.agents.find(a => a.id === agentId)

  if (!snap) {
    return <div className="empty-screen">{error ? `Errore: ${error}` : 'Leggo i workflow…'}</div>
  }

  return (
    <div className={`app ${agent ? 'with-drawer' : ''}`}>
      <RunList runs={runs} selected={run?.key ?? ''} now={now} onSelect={k => { setRunKey(k); setAgentId('') }} />

      <main className="main">
        {!run ? (
          <div className="empty-screen">
            <h2>Nessun workflow negli ultimi 7 giorni</h2>
            <p>Lancia /brigata o un Workflow in una sessione di Claude Code: compare qui appena parte, da qualunque sessione o progetto.</p>
          </div>
        ) : (
          <>
            <RunHeader run={run} now={now} />
            <div className="view-switch" role="tablist">
              <button role="tab" aria-selected={view === 'fasi'} className={view === 'fasi' ? 'on' : ''} onClick={() => setView('fasi')}>
                Fasi e agenti
              </button>
              <button role="tab" aria-selected={view === 'cronologia'} className={view === 'cronologia' ? 'on' : ''} onClick={() => setView('cronologia')}>
                Cronologia
              </button>
            </div>
            {view === 'fasi' ? (
              <PhaseBoard run={run} now={now} selected={agentId} onSelect={setAgentId} />
            ) : (
              <Timeline run={run} now={now} selected={agentId} onSelect={setAgentId} />
            )}
            {run.logs.length > 0 && (
              <section className="logs">
                <h3>Diario del workflow</h3>
                <ol>
                  {run.logs.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ol>
              </section>
            )}
          </>
        )}
        <footer className="foot">
          {inVsCode ? 'VS Code' : 'Sandbox'} · aggiornato ogni secondo · {snap.root}
        </footer>
      </main>

      {run && agent && <AgentDrawer run={run} agent={agent} now={now} onClose={() => setAgentId('')} />}
    </div>
  )
}
