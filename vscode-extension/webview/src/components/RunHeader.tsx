import type { RunSummary } from '../../../src/core/model'
import { fmtClock, fmtDuration, fmtTokens, RUN_STATUS } from '../format'

export function RunHeader({ run, now }: { run: RunSummary; now: number }) {
  const st = RUN_STATUS[run.status]
  const total = run.agents.length
  const done = run.agents.filter(a => a.state === 'done').length
  const live = run.agents.filter(a => a.state === 'running').length
  const errs = run.agents.filter(a => a.state === 'error').length
  const end = run.status === 'running' ? now : run.endedAt || run.lastActivityAt
  const models = Object.entries(
    run.agents.reduce<Record<string, number>>((m, a) => ((m[a.model || '?'] = (m[a.model || '?'] ?? 0) + 1), m), {}),
  )

  return (
    <header className="run-header">
      <div className="run-title-row">
        <div>
          <h1>{run.name}</h1>
          {run.description && <p className="run-desc">{run.description}</p>}
        </div>
        <span className={`pill tone-${st.tone}`}>
          {run.status === 'running' && <span className="pulse" aria-hidden />}
          {st.label}
        </span>
      </div>

      {run.error && <div className="banner err">{run.error}</div>}

      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Agenti finiti">
        <div className="progress-ok" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        <div className="progress-live" style={{ width: `${total ? (live / total) * 100 : 0}%` }} />
        <div className="progress-err" style={{ width: `${total ? (errs / total) * 100 : 0}%` }} />
      </div>

      <dl className="stats">
        <div>
          <dt>Agenti</dt>
          <dd>
            {done}/{total} finiti{live ? ` · ${live} al lavoro` : ''}
            {errs ? ` · ${errs} in errore` : ''}
          </dd>
        </div>
        <div>
          <dt>Durata</dt>
          <dd className="num">{fmtDuration(end - run.startedAt)}</dd>
        </div>
        <div>
          <dt>Token</dt>
          <dd className="num">{fmtTokens(run.tokens)}</dd>
        </div>
        <div>
          <dt>Azioni</dt>
          <dd className="num">{run.toolCalls}</dd>
        </div>
        <div>
          <dt>Modelli</dt>
          <dd>
            {models.map(([m, n]) => (
              <span key={m} className={`chip model-${m}`}>
                {m} ×{n}
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt>Avvio</dt>
          <dd className="num">{fmtClock(run.startedAt)}</dd>
        </div>
      </dl>
      <div className="run-id faint small">
        {run.project} · {run.runId}
      </div>
    </header>
  )
}
