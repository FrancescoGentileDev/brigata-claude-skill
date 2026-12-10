/** Un run di workflow visto dalla chiamata al tool Workflow. */
export type BandRun = {
  runId: string
  name: string
  phases: string[]
  transcriptDir: string
  startedAt: number
  lastAt: number
}

/** Un agente di workflow: fase letta dal suo meta.json, stato dagli eventi. */
export type BandAgent = {
  agentId: string
  runId: string
  phase: string
  running: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'brigata-live': {
      bandRuns: Shaped<BandRun[]>
      bandAgents: Shaped<BandAgent[]>
      tick: number
    }
  }
}
