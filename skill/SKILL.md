---
name: brigata
description: Task lunghe con più agenti in parallelo organizzati come una brigata di cucina da 13 figure (chef, sous-chef, stazioni, commis, passe, tournant, communard, plongeur, garde manger), con modello ed effort scelti per ruolo. Due workflow: menu (piano e revisione a freddo, poi stop per l'approvazione) e servizio (gruppi paralleli in worktree, test, review, integrazione). Use for /brigata, "fai lavorare la brigata", "parallelizza questa task con più agenti".
---

# brigata

Invocare `/brigata` è l'opt-in dell'utente al tool Workflow: non serve chiedere di nuovo se usare un workflow.
Ruoli, modelli ed effort: `~/.claude/rules/brigata.md`. Tu sei lo chef: orchestri, parli con l'utente,
integri la conoscenza e fai i commit finali; non implementi i gruppi.

Gli script stanno nella cartella di questa skill, la stessa di questo SKILL.md: più sotto la chiamiamo
`<skillDir>`. Ricavane il percorso assoluto prima di lanciare (es. `~/.claude/skills/brigata` risolto):
- `<skillDir>/menu.js`
- `<skillDir>/servizio.js`

Il servizio non può ricavare da solo la propria cartella: passagli sempre `skillDir` negli args.

Strumenti accanto agli script (Node, nessuna dipendenza):
- `verifica-report.mjs`: lo usa il commis del servizio. Riusa i report surefire della stazione se il worktree
  è pulito e i report sono più recenti dell'ultimo commit, altrimenti lancia il comando di verifica; stampa un
  JSON compatto (conteggi, casi falliti, righe d'errore). Exit 0 verde, 1 rosso, 2 uso errato.
  `node verifica-report.mjs --worktree <dir> [--tests A,B | --all] -- <comando di verifica>`
- `analisi-run.mjs`: dopo un run, dove è andato il tempo: fasi, catena di ogni gruppo dal più lento, minuti di
  build, durata media delle build per numero di build in parallelo, token e advisor per agente.
  `node analisi-run.mjs <runId> [--build <regex>] [--json] [--save]`. Con `--save` aggiunge il run allo
  storico; lancialo a fine servizio.
- `calibrazione.mjs`: dallo storico stima, per stazione, costo fisso, minuti per file e attesa di commis e
  passe, e ne ricava quanti file al massimo per gruppo (budget di 12 minuti di lavoro sui file, `--budget`).
  Dalla contesa delle build ricava anche un tetto suggerito agli agenti che lanciano build insieme.
  `node calibrazione.mjs --repo <repo> [--prompt | --max-parallel]`: con `--prompt` stampa la riga per
  `args.calibration` del menu, con `--max-parallel` il valore per `args.maxParallel` del servizio (vuoto:
  nessun tetto); senza opzioni stampa il JSON completo, la cui chiave `maxFiles` va negli args `maxFiles` di
  menu e servizio. Passa sempre `--repo`: conta solo lo storico di quel repo e, per default, solo i run con il
  `flowVersion` più alto. I run salvati prima di `flowVersion` 2 non contano più: misurano un flusso diverso.
- `preflight.mjs`: controlli prima del servizio, senza agenti. Ricontrolla il piano (`checkPlan`), gli args
  obbligatori, `skillDir`, che i file del piano esistano sul branch della task (via git, non sul disco), che
  worktree e branch della task esistano e che quelli dei gruppi non esistano già, che `worktreeRoot` sia
  scrivibile. Stampa `{ errors, warnings }`. Exit 0 senza errori, 1 con errori, 2 uso errato o controllo
  interrotto.
  `node preflight.mjs --args <args.json> [--resume]`: con `--resume` worktree e branch di gruppo già presenti
  diventano avvisi `riuso: ...`.
- `comune.mjs`: funzioni condivise dagli strumenti Node (ricerca del run, normalizzazione del percorso del
  repo); non si lancia da solo.
- `tests/`: suite della skill (`npm test` o `node --test "tests/*.test.mjs"`). Lanciala dopo ogni modifica a
  script e strumenti: deve restare verde.
- Benchmark della skill (`bench-init.mjs`, `bench-score.mjs`, fixture e task con trappole): fuori da questa cartella, vedi `benchmark/README.md` nel repo.

Lanciali con `Workflow({ scriptPath, args })`, passando `args` come oggetto JSON, mai come stringa.
Se il tool rifiuta `scriptPath` perché `~/.claude` non è tra le cartelle di lavoro, leggi lo script
(`cat` del file) e passalo intero in `Workflow({ script, args })`, senza modificarlo. Per riprendere usa lo
`scriptPath` che il tool restituisce al primo lancio.

## Regole del progetto

Le regole del progetto (AGENTS.md / CLAUDE.md) prevalgono su questa skill: formati di task.md e walkthrough.md,
cartella dei documenti di task, convenzioni dei worktree e dei branch, comandi di test, file riservati,
commit e push. Ricavali da lì prima di lanciare. La skill non limita gli agenti paralleli oltre al tetto del
tool; un tetto sulle build si sceglie per run con `maxParallel` (vedi Servizio).

## La brigata

La colonna "Ruolo generico" traduce la figura per chi non conosce la brigata di cucina.

| Figura | Ruolo generico | Dove | Compito | model / effort |
|---|---|---|---|---|
| Chef | orchestratore | sessione principale | parla con l'utente, lancia i workflow, scrive conoscenza e commit | sessione |
| Communard | context builder | menu | legge la conoscenza una volta e scrive `contesto.md` per tutti | sonnet / medium |
| Commis | esploratore, scrivano, test runner | menu, servizio | inventario delle aree; scrivani di task.md e walkthrough.md, in parallelo, dal piano del sous-chef (sonnet / medium); verifica dei test del gruppo (riusa i report della stazione, rilancia solo se mancano o sono vecchi); suite completa dopo il merge | sonnet / low; haiku / low |
| Sous-chef | planner, integratore | menu, servizio | piano e gruppi (decide, non scrive i documenti); integrazione (merge, file riservati, sola compilazione); correzione se la suite è rossa | opus / effort dalla taglia (piccola medium, media high, grande xhigh); opus / high |
| Passe | reviewer | menu, servizio | revisione a freddo a 3 lenti; review del gruppo; passe finale a 4 lenti, in parallelo alla suite. Non lancia mai build né test | opus / high |
| Boucher | implementatore delle fondamenta | servizio | fase A, fondamenta | tier del piano |
| Chef de partie | implementatore | servizio | gruppo di station `partie` | tier del piano |
| Poissonnier | implementatore DB e migrazioni | servizio | gruppo di station `poissonnier`: schema e migrazioni dati | almeno opus / high |
| Saucier | implementatore integrazioni | servizio | gruppo di station `saucier`: eventi, code, workflow, integrazioni | almeno opus / high |
| Pâtissier | implementatore frontend | servizio | gruppo di station `patissier`: frontend | tier del piano |
| Tournant | fixer, root cause | servizio | gruppo rosso o da rivedere: root cause, correzione, ritest e review | opus / xhigh |
| Plongeur | cleanup | servizio | rimuove worktree e branch dei gruppi fusi, più `plongeurExtra` | haiku / low |
| Garde manger | knowledge drafter | servizio | bozze di conoscenza in `conoscenza-bozze.md`, in parallelo alla passe finale | sonnet / medium |

Il sous-chef assegna a ogni gruppo una `station`; il progetto aggiunge regole, comando di verifica e agent per
stazione con `args.stations`, per esempio:
`{ poissonnier: { rules: 'Oracle + Liquibase, EXPLAIN PLAN in UAT' }, patissier: { hint: 'frontend in web/', verifyGroup: 'npm run build' } }`.
`hint` va al menu (assegnazione dei gruppi), `rules`, `verifyGroup` e `agentType` al servizio.
Limite: un servizio lavora su un solo repo. Il pâtissier serve solo se il frontend sta nello stesso repo;
con un repo frontend separato si lancia una brigata a parte su quel repo.

## Lingua

- **Canale interno** (agente ad agente): prompt degli script, `contesto.md`, valori restituiti e campi testo dei
  JSON (findings, dubbi, dettagli dei test, report). Inglese stringato in stile caveman: frammenti ammessi,
  niente riempitivi; negazioni, path, codice, comandi, numeri ed errori restano esatti. Lo stile è scritto
  nei prompt (`INTERNAL`): non serve il plugin caveman.
- **Canale esterno** (letto da persone): task.md, walkthrough.md, campi del piano che lo chef mostra
  all'utente, bozze di conoscenza, messaggi di commit, commenti nel codice. Lingua del progetto, prosa
  completa (`EXTERNAL`). `args.docLanguage` la fissa; default: la lingua di AGENTS.md/CLAUDE.md e dei documenti.
- Lo chef parla con l'utente nella sua lingua e traduce i report interni; log e meta dei workflow restano
  nella lingua dell'utente.

## Agent specializzati (ECC)

Alcuni ruoli girano su un agent del registro del tool Agent (`opts.agentType` del Workflow): l'agent porta
il suo system prompt e i suoi tool, modello ed effort restano quelli della brigata. Default:

| Workflow | Ruolo (`args.agents.<chiave>`) | agentType di default |
|---|---|---|
| menu | `inventario` (commis) | `code-explorer` |
| menu | `revisioneConfini` (passe) | `architect` |
| menu | `revisioneDominio` (passe) | `planner` |
| menu | `revisioneSicurezza` (passe) | `security-reviewer` |
| servizio | `correzioneBuild` (partie, se il commis segnala un errore di compilazione) | resolver dello stack, altrimenti `build-error-resolver` |
| servizio | `reviewGruppo` (passe del gruppo) | reviewer dello stack, altrimenti `code-reviewer` |
| servizio | `passeFinalePiano` | uguale a `reviewGruppo` |
| servizio | `passeFinaleSicurezza` | `security-reviewer` |
| servizio | `passeFinaleTest` | `pr-test-analyzer` |
| servizio | `passeFinaleErrori` | `silent-failure-hunter` |

Sous-chef, stazioni che implementano, tournant, communard, plongeur, garde manger e commis dei test restano sul
subagente di default: servono tutti i tool (worktree, commit, scrittura) e nessun agent ECC ha quel profilo
senza imporre regole proprie (es. soglie di copertura). Una stazione può comunque averne uno con
`args.stations.<stazione>.agentType`.

- **Stack, scelta globale.** Ricava tu lo stack dal repo e passalo in `args.stack`: `pom.xml` → `java`,
  `build.gradle.kts` → `kotlin`, `angular.json` → `angular`, `package.json` con React → `react`, con Vue → `vue`,
  altro `package.json` → `typescript`, poi `python`, `go`, `rust`, `cpp`, `csharp`. Lo script sceglie reviewer
  e resolver dalla sua mappa `STACK_AGENTS` (es. `java` → `java-reviewer` + `java-build-resolver`;
  `angular` → `typescript-reviewer` + `build-error-resolver`). I progetti non dichiarano gli agent.
- `args.agents` solo per un'eccezione di un progetto: le sue chiavi vincono sullo stack.
- `null` su una chiave usa il subagente di default. Se un agent non è installato (ECC assente) o fallisce,
  il passo riparte da solo sul subagente di default e il log lo segnala; passare `null` evita il tentativo.

## 1. Menu: `/brigata <descrizione della task>`

1. Scegli `taskName` in kebab-case e la cartella dei documenti (`taskDir`) secondo le regole del progetto.
2. Esplora tu, inline e in fretta, quanto basta per dividere il repo in aree (package, moduli, layer).
   Ogni area diventa un commis.
3. Scrivi all'utente quanti agenti girano su quale modello, poi lancia:
   ```
   Workflow({ scriptPath: "<skillDir>/menu.js",
     args: { task, repo, taskDir, taskName, areas: [{ name, hint }], agents, knowledge, stations, docLanguage, calibration, size,
             reservedFiles, maxFiles } })
   ```
   `knowledge`: fonti che il communard riassume (default: quelle citate da AGENTS.md/CLAUDE.md);
   `communard: false` lo salta.
   `calibration`: prima del lancio esegui `node calibrazione.mjs --repo <repo> --prompt` dalla cartella della skill; se
   stampa una riga, passala così com'è: sono i limiti di file per gruppo misurati sui run passati e sostituiscono
   il default di circa 6. Riga vuota (storico insufficiente): ometti l'argomento.
   `size`: taglia della task che stimi tu dall'esplorazione: `piccola` (pochi file, un'area, pattern noto),
   `media` (default), `grande` (molte aree, dominio delicato). Fissa l'effort del sous-chef e la lunghezza
   dei documenti. `scribes: false` fa scrivere i documenti al sous-chef come prima (per confronto).
   `reservedFiles`: glob dei file riservati del progetto (AGENTS.md); il controllo del piano segnala come errore
   un file di fondamenta o di gruppo che vi ricade, perché quei file si toccano solo in fase C.
   `maxFiles`: la chiave `maxFiles` del JSON di `node calibrazione.mjs --repo <repo>` (per stazione più
   `default`); un gruppo che la supera è un avviso del controllo del piano. Senza storico: ometti l'argomento.
4. Leggi task.md e walkthrough.md prodotti. Se `clear` è false dopo i giri, riporta i punti aperti
   e fermati: si chiede all'utente.
5. Presenta il piano: gruppi, file di ciascuno, stazione, tier (meccanico/standard/delicato) e quindi modello.
   Prima dell'approvazione guarda e riporta all'utente:
   - `planCheck`: `errors` rimasti dopo le correzioni automatiche (file in due gruppi, file riservati, ecc.)
     e `warnings` (gruppi oltre `maxFiles`); con errori il piano non va approvato così com'è;
   - `guesses`: le ipotesi che le lenti della revisione a freddo hanno dovuto fare per dare il via libera;
     sono punti da confermare con l'utente;
   - `missingLenses`: lenti che nell'ultimo giro non hanno risposto; la revisione a freddo è incompleta.
   **Fermati e attendi il sì dell'utente.** L'utente può cambiare gruppi, stazioni e tier prima del servizio.

## 2. Servizio: dopo il sì dell'utente

1. Crea tu il worktree della task e il suo branch secondo le regole del progetto.
2. Scrivi gli args del servizio in un file JSON ed esegui `node <skillDir>/preflight.mjs --args <args.json>`.
   Con errori non lanciare: correggi args, piano o worktree. Riporta gli avvisi all'utente. Il branch della task
   deve partire da `baseBranch` senza commit propri: l'avviso `taskBranch ha già commit oltre baseBranch` dice
   che il boucher troverà lavoro già fatto e lo confronterà con il piano invece di partire da zero.
3. Lancia, con il piano approvato (eventualmente corretto dall'utente) in `args.plan`:
   ```
   Workflow({ scriptPath: "<skillDir>/servizio.js",
     args: { repo, taskName, taskDir, baseBranch, taskWorktree, taskBranch, skillDir, maxParallel,
             worktreeRoot, worktreePrefix, plan, verifyGroup, verifyFull, verifyCompile, reportsDir, worktreeSetup, stack, agents,
             stations, plongeurExtra, knowledge, docLanguage, contextMd, reservedFiles, maxFiles } })
   ```
   `contextMd`: il `contextMd` restituito dal menu (il contesto del communard), che ogni agente legge per
   primo. `reservedFiles` e `maxFiles`: gli stessi passati al menu; il servizio ricontrolla il piano approvato.
   `verifyGroup` può contenere `{tests}`, sostituito con i test del gruppo separati da `testSeparator`
   (default `,` per Maven `-Dtest`; `' '` per `node --test` o pytest).
   `reportsDir`: cartella dei report XML relativa al worktree, se non è `target/surefire-reports` (es. un progetto
   in una sottocartella del repo).
   `verifyCompile` compila sorgenti e test senza eseguirli: è l'unica build del sous-chef dopo il merge;
   la suite completa (`verifyFull`) la lancia un commis in parallelo a passe finale e garde manger.
   `skillDir`: percorso assoluto della cartella di questa skill, obbligatorio (il commis vi trova
   `verifica-report.mjs`).
   `maxParallel` (facoltativo, default nessun tetto): quanti agenti che lanciano build (stazioni, commis dei
   test, tournant) girano insieme; le passe non contano. Le build sulla stessa macchina si contendono la CPU
   (e `~/.m2` o la cache condivisa se qualcuno fa install). Prima del servizio esegui
   `node calibrazione.mjs --repo <repo> --max-parallel` dalla cartella della skill e riporta all'utente il numero stampato
   come "build contemporanee oltre le quali lo storico le vede rallentare". Il tetto conta agenti, non build:
   una stazione tiene il posto anche mentre scrive codice, quindi lo stesso numero applicato agli agenti è più
   stretto di quanto i dati dicano. Passa `maxParallel` solo se l'utente lo chiede.
   `worktreeSetup` è il comando da lanciare in ogni worktree nuovo (es. installazione delle dipendenze).
   `plongeurExtra` è la pulizia aggiuntiva del progetto dopo l'integrazione (es. cartelle generate).
   I valori di ogni progetto stanno nella sezione "Brigata" del suo AGENTS.md.
   Il tool Workflow inoltra a **ogni** agente il messaggio dell'utente che ha avviato il run, con precedenza sul
   prompt. Percorsi e branch scritti dall'utente (es. "usa taskWorktree X") li metti negli args; i prompt dei
   gruppi spiegano che il worktree della task è la base e non il loro, e `verifica-report --branch` ferma un
   commis che punta al worktree sbagliato.
4. Al ritorno:
   - esegui `node analisi-run.mjs <runId> --save` dalla cartella della skill: mostra dove è andato il tempo e
     aggiunge il run allo storico (`~/.claude/brigata-storico/runs.jsonl`, fuori dal repo della skill) da cui
     `calibrazione.mjs` ricava i limiti dei prossimi menu; riporta all'utente le fasi e il gruppo più lento;
   - `groups[].outOfGroup`: finding della review di gruppo su file fuori dal gruppo; non li corregge la
     stazione ma vanno al sous-chef di integrazione come richieste sui file riservati. `groups[].reviews`:
     tutte le review del gruppo, non solo l'ultima;
   - `preexistingIssues`: finding seri della passe finale già presenti sul branch base, che il diff non
     introduce né peggiora; riportali all'utente a parte, non sono lavoro di questa task;
   - test con `cause: 'infra'` (rete, disco, processo interrotto: un problema di ambiente, non di codice):
     nessun retry e nessun tournant, il gruppo resta rosso (o la suite resta non verde). Sistema l'ambiente e
     rilancia il servizio;
   - `integration.reservedOutcomes` (esito di ogni richiesta sui file riservati: applicata, modificata,
     rifiutata o rinviata) e `integration.deviations` (ogni scostamento dal piano): riporta all'utente le
     richieste rifiutate o rinviate e gli scostamenti. `unhandledRequests`: richieste a cui il sous-chef non
     ha dato nessun esito (log `richieste senza esito: <n>`); sono finding seri rimasti senza risposta,
     riportali e decidi tu;
   - gruppi non servibili (`notIntegrated`, stato `bloccato`/`rosso`/`da-rivedere`, anche dopo il tournant):
     riportali all'utente con i dubbi, i fallimenti e il report del tournant, non correggerli in silenzio;
   - `integration.compilePassed` falso o `suite.passed` falso: riportalo all'utente con i fallimenti;
   - `suiteFix` presente: il sous-chef ha corretto la suite dopo la passe finale, che quel commit non l'ha
     visto; fallo rivedere (`java-reviewer` o il reviewer dello stack) prima del commit finale;
   - `integration.deferredChecks`: controlli di fase C che richiedono un'altra build o l'app avviata
     (package, prova locale): eseguili tu o riportali all'utente;
   - `finalIssues` (findings bloccanti o importanti della passe finale): correggili tu o con una partie, poi
     rilancia i test;
   - `minors`: la brigata non corregge i minori; il risultato li dà in una lista unica, senza doppioni, con chi
     li ha trovati (`from`). Alla fine, dopo tutto il resto, presentali all'utente raggruppati per file e
     **proponi la rifinitura**: un agente sonnet/medium nel worktree della task che corregge i minori scelti
     dall'utente in un solo giro, fa commit e lancia `verifica-report --all` con `verifyFull`. Parte solo
     con il sì dell'utente, che può anche tenerli come punti aperti o lasciarli;
   - leggi `conoscenza-bozze.md` del garde manger: verifica ogni bozza sul codice, poi scrivi la conoscenza
     secondo le regole del progetto (le bozze non sono verità). Dopo una ripresa le bozze del run precedente
     stanno in `conoscenza-bozze.prev.md`: confrontale con le nuove prima di scartarle;
   - spunta task.md, accorpa i commit intermedi e fai commit e push secondo le regole del progetto;
   - controlla `cleanup` del plongeur: worktree e branch che ha lasciato sono dei gruppi non integrati
     o hanno modifiche non committate. Rimuovili tu solo dopo averli riportati all'utente.

## Tempi

Il collo di bottiglia è la build. Per questo:
- ogni gruppo esegue i test una sola volta: la stazione li lancia come ultimo comando, dopo il commit, e il
  commis ne riusa i report XML;
- in ogni gruppo il commis verifica i test e la passe rivede il diff in parallelo; se i test sono rossi, dopo
  ogni correzione girano solo i test e la review si rifà una volta sola, quando tornano verdi: un gruppo
  sfortunato non paga una review opus a ogni tentativo;
- `maxParallel` limita le build contemporanee quando la contesa le rallenta più di quanto il parallelismo
  faccia guadagnare;
- passe di gruppo e passe finale non lanciano build né test;
- dopo il merge il sous-chef compila soltanto; suite, passe finale e garde manger girano insieme, il plongeur
  dopo la suite; i controlli di fase C che chiedono un'altra build tornano allo chef (`deferredChecks`);
- l'advisor rimanda l'intero transcript a ogni chiamata: lo usano solo il sous-chef del piano (task media
  o grande) e il tournant, una volta ciascuno, prima di decidere; nessun altro agente lo chiama. L'effort del
  sous-chef segue la taglia e i documenti sono proporzionati alla task; il sous-chef decide e restituisce il
  piano strutturato, due commis scrivono task.md e walkthrough.md in parallelo;
- il menu tiene i gruppi piccoli (circa 6 file) e decide il tier gruppo per gruppo: il gruppo più lento
  detta la durata della Linea.

## Ripresa

Se un workflow si interrompe, rilancialo con `Workflow({ scriptPath, resumeFromRunId })`: gli agenti già
conclusi tornano dalla cache.

La ripresa vale solo con lo stesso `FLOW_VERSION` (lo restituiscono menu e servizio come `flowVersion`) e con
lo script invariato: se lo script è cambiato nel frattempo, lancia un run nuovo. Una ripresa del servizio
rilancia la fase A: il boucher confronta con il piano ciò che è già sul branch della task (firme, skeleton,
file nuovi) e completa solo ciò che manca; se c'è tutto restituisce il commit presente senza rifare nulla.
Prima di una ripresa del servizio esegui `node <skillDir>/preflight.mjs --args <args.json> --resume`.
