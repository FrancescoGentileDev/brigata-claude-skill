# brigata

Una brigata di agenti per [Claude Code](https://code.claude.com), organizzata come una cucina (chef,
sous-chef, stazioni, commis, passe, tournant, communard, plongeur, garde manger): le task lunghe si dividono in
gruppi che lavorano in parallelo, ognuno con il modello e l'effort adatti al suo ruolo.

Il repo contiene tre parti:

| Cartella | Cosa | Dove la legge Claude Code / VS Code |
|---|---|---|
| [`skill/`](skill/) | la skill: workflow `menu.js` e `servizio.js`, strumenti, test | `~/.claude/skills/brigata` |
| [`claude-code-plugin/`](claude-code-plugin/) | marketplace locale con il plugin `brigata-live`: una riga sopra il prompt con fase, agenti al lavoro e durata dei workflow | `~/.claude/local-mods` |
| [`vscode-extension/`](vscode-extension/) | estensione `brigata-monitor`: segue dal vivo fasi, agenti, compiti, passi e risposte | VSIX installato in VS Code |
| [`sandbox/`](sandbox/) | progetto di prova (Java 17 + Maven, dominio "cucina") con task standard per misurare la skill run dopo run | sessione Claude Code aperta in `sandbox/` |

## La skill

Due workflow, lanciati dal tool Workflow di Claude Code:

- **menu** (`skill/menu.js`): contesto, inventario, piano diviso in gruppi indipendenti e revisione a freddo
  a tre lenti. Si ferma prima del codice: il piano lo approva una persona.
- **servizio** (`skill/servizio.js`): ogni gruppo lavora nel proprio git worktree; per gruppo il commis
  verifica i test mentre la passe rivede il diff; il tournant recupera i gruppi rossi; il sous-chef fonde e
  compila; suite completa, passe finale a quattro lenti e bozze di conoscenza girano in parallelo.

Istruzioni complete per l'agente: [skill/SKILL.md](skill/SKILL.md).

| Strumento | Uso |
|---|---|
| `verifica-report.mjs` | il commis lo lancia al posto della build: riusa i report JUnit XML della stazione se il worktree è pulito e i report sono più recenti dell'ultimo commit, altrimenti esegue il comando di verifica. Stampa un JSON compatto |
| `preflight.mjs` | prima del servizio e di una ripresa, senza agenti: ricontrolla piano, args, file sul branch della task, worktree e branch. Exit 0 ok, 1 errori, 2 uso errato |
| `analisi-run.mjs` | dopo un run: fasi, catena di ogni gruppo, minuti di build e contesa tra build, token per agente. Con `--save` aggiunge il run allo storico (`~/.claude/brigata-storico/runs.jsonl`, fuori dal repo) |
| `calibrazione.mjs` | dallo storico ricava quanti file al massimo per gruppo, per stazione, così che i gruppi finiscano insieme; la riga va al menu come `calibration` |

Test (nessuna dipendenza, `node:test`): `cd skill && npm test`. I workflow girano con agenti finti che
rispettano il contratto del tool; gli strumenti su repo git e report creati in una cartella temporanea.

## Installazione (Windows)

Requisiti: Claude Code con il tool Workflow, git, Node.js 22 o superiore.

```powershell
git clone https://github.com/FrancescoGentileDev/brigata-claude-skill.git C:\percorso\brigata-claude-skill
New-Item -ItemType Junction -Path "$HOME\.claude\skills\brigata" -Target "C:\percorso\brigata-claude-skill\skill"
New-Item -ItemType Junction -Path "$HOME\.claude\local-mods" -Target "C:\percorso\brigata-claude-skill\claude-code-plugin"
```

Plugin `brigata-live`: in `~/.claude/settings.json` registra il marketplace e abilita il plugin.

```json
"extraKnownMarketplaces": {
  "local-mods": { "source": { "source": "directory", "path": "C:\\Users\\<utente>\\.claude\\local-mods" } }
},
"enabledPlugins": { "brigata-live@local-mods": true }
```

Estensione VS Code:

```powershell
cd vscode-extension
npm install
npm run package          # crea brigata-monitor-<versione>.vsix
code --install-extension brigata-monitor-0.1.1.vsix
```

`npm run dev` apre la webview in una sandbox Vite per svilupparla fuori da VS Code.

La skill non contiene percorsi assoluti: lo chef ricava la cartella della skill (quella di `SKILL.md`) e la
passa al servizio come `skillDir`, che è obbligatorio.

Ruoli, modelli ed effort sono pensati per stare in una regola globale (`~/.claude/rules/brigata.md`);
le regole di ogni progetto (comandi di verifica, file riservati, convenzioni) stanno nel suo `AGENTS.md`.
