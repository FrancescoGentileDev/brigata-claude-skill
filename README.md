# brigata

Skill di [Claude Code](https://code.claude.com) per le task lunghe: una brigata di agenti organizzata come
una cucina (chef, sous-chef, stazioni, commis, passe, tournant, communard, plongeur, garde manger) lavora in
parallelo, ognuno con il modello e l'effort adatti al suo ruolo.

Due workflow, lanciati dal tool Workflow di Claude Code:

- **menu** (`menu.js`): contesto, inventario, piano diviso in gruppi indipendenti e revisione a freddo a tre
  lenti. Si ferma prima del codice: il piano lo approva una persona.
- **servizio** (`servizio.js`): ogni gruppo lavora nel proprio git worktree; per gruppo il commis verifica i
  test mentre la passe rivede il diff; il tournant recupera i gruppi rossi; il sous-chef fonde e compila;
  suite completa, passe finale a quattro lenti e bozze di conoscenza girano in parallelo.

Istruzioni complete per l'agente: [SKILL.md](SKILL.md).

## Strumenti

| File | Uso |
|---|---|
| `verifica-report.mjs` | il commis lo lancia al posto della build: riusa i report JUnit XML della stazione se il worktree è pulito e i report sono più recenti dell'ultimo commit, altrimenti esegue il comando di verifica. Stampa un JSON compatto |
| `analisi-run.mjs` | dopo un run: fasi, catena di ogni gruppo, minuti di build e contesa tra build, token per agente. Con `--save` aggiunge il run allo storico (`~/.claude/brigata-storico/runs.jsonl`, fuori dal repo) |
| `calibrazione.mjs` | dallo storico ricava quanti file al massimo per gruppo, per stazione, così che i gruppi finiscano insieme; la riga va al menu come `calibration` |

## Installazione

```
git clone https://github.com/FrancescoGentileDev/brigata-claude-skill.git ~/.claude/skills/brigata
```

Requisiti: Claude Code con il tool Workflow, git, Node.js 22 o superiore.

I path in `SKILL.md` e il default di `skillDir` in `servizio.js` puntano a `C:\Users\f.gentile\.claude\skills\brigata`:
su un'altra macchina vanno adattati, oppure si passa `skillDir` negli argomenti del servizio.

Ruoli, modelli ed effort sono pensati per stare in una regola globale (`~/.claude/rules/brigata.md`);
le regole di ogni progetto (comandi di verifica, file riservati, convenzioni) stanno nel suo `AGENTS.md`.

## Test

```
npm test
```

Nessuna dipendenza: `node:test`. I workflow girano con agenti finti che rispettano il contratto del tool
(parallel che non rifiuta mai, stage di pipeline che fallisce → null, `Date.now()` vietato); gli strumenti
girano su repo git e report creati in una cartella temporanea.
