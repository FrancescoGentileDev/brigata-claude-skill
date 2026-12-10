import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'

import type { AgentDetail, AgentSummary, RunSummary, TimelineStep } from '../../../src/core/model'
import { fetchAgent } from '../bridge'
import { AGENT_STATE, fmtClock, fmtDuration, fmtTokens } from '../format'
import { roleOf } from '../roles'

type Props = { run: RunSummary; agent: AgentSummary; now: number; onClose: () => void }
type Tab = 'lavoro' | 'compito' | 'risposta'

export function AgentDrawer({ run, agent, now, onClose }: Props) {
  const [detail, setDetail] = useState<AgentDetail | null>(null)
  const [tab, setTab] = useState<Tab>('lavoro')
  const live = agent.state === 'running'

  useEffect(() => {
    let alive = true
    setDetail(null)
    const load = () => fetchAgent(run.key, agent.id).then(d => alive && setDetail(d))
    void load()
    const t = live ? setInterval(load, 1500) : undefined
    return () => {
      alive = false
      if (t) clearInterval(t)
    }
  }, [run.key, agent.id, live])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const { role, subject } = roleOf(agent.label)
  const st = AGENT_STATE[agent.state]
  const end = live ? now : agent.endedAt || agent.lastActivityAt

  return (
    <aside className="drawer" style={{ ['--role-hue' as string]: role.hue }} aria-label={`Dettaglio ${role.name}`}>
      <header className="drawer-head">
        <span className="avatar big" aria-hidden>{role.initials}</span>
        <div className="drawer-names">
          <div className="drawer-role">
            {role.name} {subject && <span className="muted">· {subject}</span>}
          </div>
          <div className="small muted">{role.job}</div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Chiudi dettaglio">
          ✕
        </button>
      </header>
      <div className="drawer-meta">
        <span className={`state tone-${st.tone}`}>
          {live && <span className="pulse" aria-hidden />}
          {st.label}
        </span>
        <span className={`chip model-${agent.model}`}>{agent.model}</span>
        {agent.agentType && <span className="chip">{agent.agentType}</span>}
        <span className="num">{fmtDuration(end - agent.startedAt)}</span>
        <span className="num">{agent.toolCalls} azioni</span>
        <span className="num">{fmtTokens(agent.tokens)} tok</span>
        <span className="faint small">fase {agent.phase || '—'}</span>
      </div>

      <div className="tabs" role="tablist">
        {(['lavoro', 'compito', 'risposta'] as Tab[]).map(t => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'lavoro' ? `Come lavora${detail ? ` · ${detail.steps.length}` : ''}` : t === 'compito' ? 'Compito ricevuto' : 'Risposta consegnata'}
          </button>
        ))}
      </div>

      <div className="drawer-body">
        {!detail ? (
          <div className="muted pad">Leggo il transcript dell'agente…</div>
        ) : tab === 'compito' ? (
          <div className="md">{detail.prompt ? <Markdown>{detail.prompt}</Markdown> : <p className="muted">Compito non disponibile.</p>}</div>
        ) : tab === 'risposta' ? (
          <Answer text={detail.result} live={live} />
        ) : (
          <Steps steps={detail.steps} live={live} />
        )}
      </div>
    </aside>
  )
}

function Answer({ text, live }: { text: string; live: boolean }) {
  if (!text) return <p className="muted pad">{live ? 'Sta ancora lavorando: la risposta arriva alla consegna.' : 'Nessuna risposta registrata.'}</p>
  const t = text.trim()
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      return <pre className="code">{JSON.stringify(JSON.parse(t), null, 2)}</pre>
    } catch {
      /* non è JSON: lo mostro come testo */
    }
  }
  return (
    <div className="md">
      <Markdown>{t}</Markdown>
    </div>
  )
}

const KIND_LABEL: Record<TimelineStep['kind'], string> = {
  prompt: 'Compito',
  thinking: 'Ragiona',
  text: 'Scrive',
  tool: 'Usa',
  handback: 'Consegna',
}

function Steps({ steps, live }: { steps: TimelineStep[]; live: boolean }) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  const toggle = (i: number) => setOpen(o => {
    const n = new Set(o)
    if (n.has(i)) n.delete(i)
    else n.add(i)
    return n
  })
  if (!steps.length) return <p className="muted pad">Nessun passo ancora.</p>
  const t0 = steps[0].at
  return (
    <ol className="steps">
      {steps.map((s, i) => {
        const last = i === steps.length - 1
        const running = live && last && s.kind === 'tool' && s.result === undefined
        return (
          <li key={i} className={`stp stp-${s.kind} ${s.isError ? 'stp-err' : ''} ${running ? 'stp-live' : ''}`}>
            <button className="stp-head" onClick={() => toggle(i)} aria-expanded={open.has(i)}>
              <span className="stp-kind">{KIND_LABEL[s.kind]}</span>
              <span className="stp-title">{s.kind === 'tool' || s.kind === 'handback' ? s.title : s.title}</span>
              <span className="stp-time num faint">
                +{fmtDuration(s.at - t0)}
                {s.durationMs ? ` · ${fmtDuration(s.durationMs)}` : ''}
              </span>
            </button>
            {open.has(i) && (
              <div className="stp-body">
                {s.kind === 'thinking' || s.kind === 'text' ? (
                  <div className="md">
                    <Markdown>{s.body ?? ''}</Markdown>
                  </div>
                ) : (
                  <>
                    <div className="stp-label">Input</div>
                    <pre className="code">{s.body}</pre>
                    <div className="stp-label">{s.isError ? 'Errore' : 'Risultato'}</div>
                    <pre className={`code ${s.isError ? 'code-err' : ''}`}>{s.result ?? (running ? 'in esecuzione…' : '—')}</pre>
                  </>
                )}
              </div>
            )}
            {!open.has(i) && s.kind === 'tool' && s.result && <div className="stp-peek faint">{s.result.split('\n')[0].slice(0, 160)}</div>}
          </li>
        )
      })}
      <li className="faint small pad">Inizio {fmtClock(t0)}</li>
    </ol>
  )
}
