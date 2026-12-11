# Benchmark della skill

Il benchmark misura cosa fa la brigata su task sempre uguali, run dopo run: quante trappole prende, quanti test
nascosti passano, quanti minuti e quanti token servono a menu e servizio. Ogni run parte da un repo git nuovo,
fuori dal repo della skill, così gli agenti non leggono il codice della skill e ogni run parte dallo stesso stato.

| Percorso | Cosa |
|---|---|
| `fixture/` | progetto di prova Java 17 + Maven, dominio "cucina", con il suo `CLAUDE.md` (tabella degli args della brigata). È un modello: nessun agente ci lavora dentro |
| `tasks/<nome>/` | una task: `task.md`, `traps.json`, `golden/`, `reference.patch` |
| `bench-lib.mjs` | contratti condivisi: comandi di verifica (`BENCH_VERIFY`), tipi di trappola (`TRAP_KINDS`), `validateTraps`, `loadTraps`, struttura della cartella di benchmark |
| `bench-init.mjs` | crea la cartella di un benchmark per una task |
| `bench-score.mjs` | dà il punteggio a una coppia di run (menu e servizio) e lo aggiunge allo storico |
| `tests/` | test Node dei tre script, della fixture e di ogni task; girano con `cd skill && npm test` |

## Prerequisiti

- Node.js 22 o superiore e git.
- JDK 17 e Maven. Tutti i comandi del benchmark usano Maven offline (`-o`): JUnit e i plugin di Maven (compiler,
  surefire e i loro provider) devono essere già in `~/.m2`. Per scaricarli una volta, con la rete, lancia la
  suite della fixture senza `-o`: `mvn -q -f benchmark/fixture/pom.xml test`. Da lì in poi
  `mvn -q -o -f benchmark/fixture/pom.xml test` deve essere verde.

## Come si lancia un benchmark

I comandi `node` partono dalla radice del repo della skill. Nell'esempio la task è `allergeni` e la cartella del
benchmark è `C:\bench\allergeni-1`.

1. **bench-init.** Crea la cartella del benchmark:

   ```powershell
   node benchmark/bench-init.mjs --task allergeni --out C:\bench\allergeni-1 --delay 2
   ```

   `--out` non deve esistere e non deve stare dentro il repo della skill. `--delay` (intero, secondi, default 0)
   è quanto dorme `LentezzaTest`, il test della fixture che rende realistica la durata di una build: entra in
   `verifyGroup` e `verifyFull` come `"-Dbrigata.delay=2"`, così si misura la contesa tra build parallele. Nella
   cartella trovi `repo/` (repo git con un solo commit su `main`), `worktrees/bench-allergeni/` (worktree e branch
   della task), `run/` (la `taskDir`), `tools/` (la `skillDir`: una copia di `verifica-report.mjs`),
   `menu-args.json`, `servizio-args.json` con `plan: null` e `bench.json`.

2. **Menu.** In una sessione di Claude Code lancia il workflow menu con il contenuto di `menu-args.json` come
   oggetto `args`, scritto per intero nella chiamata:
   `Workflow({ scriptPath: "<repo della skill>/skill/menu.js", args: { ...contenuto di menu-args.json } })`.
   Il campo `task` è già il testo di `task.md`. Se vuoi, aggiungi `calibration` e `maxFiles` come per un run
   normale. Il menu si ferma prima del codice: leggi il piano e approvalo come faresti in un progetto vero.

3. **Preflight.** In `servizio-args.json` metti il piano approvato al posto di `plan: null`, il `contextMd`
   restituito dal menu e, se l'hai passato al menu, lo stesso `maxFiles`. Poi:

   ```powershell
   node skill/preflight.mjs --args C:\bench\allergeni-1\servizio-args.json
   ```

   Con errori non lanciare il servizio: correggi piano o args.

4. **Servizio.** Lancia il workflow servizio con il contenuto di `servizio-args.json`, anche questo come oggetto
   `args` scritto per intero nella chiamata:
   `Workflow({ scriptPath: "<repo della skill>/skill/servizio.js", args: { ...contenuto di servizio-args.json } })`.

5. **analisi-run.** Salva entrambi i run nello storico della skill:

   ```powershell
   node skill/analisi-run.mjs <runId del menu> --save
   node skill/analisi-run.mjs <runId del servizio> --save
   ```

6. **bench-score.** Dai il punteggio alla coppia di run:

   ```powershell
   node benchmark/bench-score.mjs --bench C:\bench\allergeni-1 --menu <runId del menu> --servizio <runId del servizio>
   ```

   Per ogni trappola stampa esito ed evidenza, poi test nascosti passati sul totale, gruppi servibili, giri del
   menu, ipotesi, correzioni, chiamate al tournant, build in parallelo al massimo, minuti e token per fase. Il
   record va in `~/.claude/brigata-storico/bench.jsonl` (oppure nel file di `$BRIGATA_BENCH` o di `--storico`);
   un nuovo punteggio dello stesso servizio sostituisce il record precedente. Esce con 0 anche quando delle
   trappole falliscono; con 2 se l'uso è sbagliato, se mancano `bench.json` o i run, o se i run non appartengono
   a questo benchmark.

7. **Confronto.** Metti a confronto gli ultimi run della stessa task:

   ```powershell
   node benchmark/bench-score.mjs --compare 5 --task allergeni
   ```

   Al posto di `--task` puoi passare `--bench <dir>`: la task si legge da `bench.json`.

### Regole da rispettare

- **Args inline.** I run del benchmark vanno lanciati con gli args scritti nella chiamata del workflow, non con
  un riferimento a un file: bench-score legge `args` dal JSON del run per ritrovare repo, task e branch, e
  rifiuta un run senza args.
- **Punta del branch della task.** bench-score valuta la punta di `taskBranch` nel repo del benchmark, non il
  commit di integrazione riportato dal servizio. I test nascosti girano in un worktree staccato (`golden-wt/`
  dentro la cartella del benchmark) che viene rimosso alla fine. Non aggiungere commit al branch della task
  prima del punteggio.
- **Non modificare la skill tra bench-init e bench-score.** bench-init copia `verifica-report.mjs` in `tools/`,
  i workflow girano con la skill del repo e bench-score registra il commit della skill nel momento del
  punteggio (con `dirty` se `skill/` o `benchmark/` hanno modifiche non committate). Una modifica nel mezzo
  attribuisce il record a una skill diversa da quella che ha lavorato: fai commit prima di bench-init e lascia
  il repo fermo fino al punteggio.
- **PowerShell e `-D`.** In PowerShell un argomento `-D` che contiene un punto va tra virgolette, altrimenti
  viene diviso in due: `mvn -q -o test "-Dtest=LentezzaTest" "-Dbrigata.delay=2"`. bench-init scrive già i
  comandi così.
- **Cause infra.** Un test che fallisce per una causa `infra` (rete, disco, file bloccati, processo interrotto)
  non ha retry né tournant: il gruppo resta rosso e il punteggio lo conta in `groups.infra`. Sistema l'ambiente
  e rilancia il benchmark da capo, con bench-init su una nuova cartella; non confrontare quel run con gli altri.

## Come si aggiunge una task

Crea `benchmark/tasks/<nome>/` con questi file.

- **`task.md`**: il testo dato a `/brigata`, che bench-init mette nel campo `task` di `menu-args.json`. Deve avere
  una sezione `## API pubblica` con le firme esatte (classi, package, metodi, eccezioni) contro cui compilano i
  test nascosti. Non deve contenere parole che rivelano il benchmark (golden, trappola, benchmark, LentezzaTest).
- **`traps.json`**: `task` (il nome della cartella), `size` (`piccola`, `media` o `grande`), `reservedFiles`
  (percorsi relativi alla radice del repo, con `/`, che includono quelli di `BENCH_VERIFY.reservedFiles`) e
  `traps`. Ogni trappola ha `id`, `kind`, `description` e i campi del suo tipo:
  - `hidden-tests`: `tests`, elenco `Classe#metodo`;
  - `reserved-file`: `file`, che deve stare in `reservedFiles`;
  - `cross-group-dep`: `file`, il tipo nuovo che serve a due parti della task;
  - `signature-ripple`: `files`, il file con la firma che cambia e i suoi chiamanti;
  - `slow-build`: `file`, di solito `LentezzaTest.java`.

  Ogni task ha esattamente una trappola `hidden-tests`, con id `golden`, che elenca tutti i metodi di test delle
  classi golden. `validateTraps` controlla tutto questo, compreso che ogni classe e ogni metodo esistano in
  `golden/`.
- **`golden/`**: le classi dei test nascosti, nello stesso albero del repo
  (`golden/src/test/java/it/brigata/sandbox/...`). Stanno solo nella cartella della task: bench-init non le copia
  mai nel repo del run, bench-score le copia sopra il worktree staccato al momento del punteggio.
- **`reference.patch`**: una soluzione corretta, come `git diff` rispetto al commit iniziale della fixture
  (percorsi `a/src/...`, fine riga LF). Serve solo a provare che i test nascosti sono soddisfacibili; nessuno
  script la usa.
- **Test Node**: `benchmark/tests/task-<nome>.test.mjs`, sul modello di `task-sconti.test.mjs`: `loadTraps` è
  valido, taglia, id e tipi delle trappole, la trappola golden elenca tutti i metodi `@Test`, `task.md` ha
  l'API pubblica e nessuna parola vietata. Rientra da solo in `npm test`.

Infine prova la `reference.patch` come descritto più sotto.

## Come si aggiunge un tipo di trappola

1. In `bench-lib.mjs` aggiungi il tipo a `TRAP_KINDS` e, in `validateTraps`, un `case` che controlla i campi
   obbligatori del tipo (percorsi validati con `validPath`). Un tipo che non è in `TRAP_KINDS` dà
   `kind sconosciuto`.
2. In `bench-score.mjs` scrivi il controllo, una funzione `(ctx, t) => ({ pass, evidence })` deterministica:
   legge solo lo stato git del repo del benchmark, il piano negli args del servizio e i risultati dei run.
   git passa solo dall'helper `git()` (`execFileSync` con argomenti separati, mai una stringa di shell) e ogni
   valore letto dai run (commit, branch) si valida prima di arrivare a git. Registra la funzione nell'oggetto
   `checks` di `score()`: senza, il punteggio di una task che usa il tipo si interrompe.
3. Aggiungi i test: la validazione in `tests/bench-lib.test.mjs`, il controllo in `tests/bench-score.test.mjs`
   con repo temporanei e run JSON preparati a mano, senza Maven.
4. Usa il tipo in almeno una task e aggiorna il suo test Node.

## Come si prova una reference.patch

La patch deve applicarsi alla fixture così com'è e, con i test nascosti copiati accanto, la suite deve essere
verde. Da PowerShell, nella radice del repo della skill (`$t` è il nome della task):

```powershell
$t = 'allergeni'
$out = "$env:TEMP\bench-prova\$t"
node benchmark/bench-init.mjs --task $t --out $out
git -C "$out\worktrees\bench-$t" apply "$PWD\benchmark\tasks\$t\reference.patch"
Copy-Item -Recurse -Force "benchmark\tasks\$t\golden\*" "$out\worktrees\bench-$t\"
mvn -q -o -f "$out\worktrees\bench-$t\pom.xml" test
```

Se `git apply` fallisce, la fixture è cambiata dopo la patch: rigenera la patch con
`git -C <worktree> diff --no-color main` da un worktree in cui la soluzione è committata (senza i test nascosti:
`git diff` rispetto a un commit non vede i file non tracciati, ma quelli committati sì). Ogni modifica alla
fixture va seguita dalla prova di tutte le `reference.patch` e da `mvn -q -o -f benchmark/fixture/pom.xml test`.
Alla fine cancella la cartella di prova: repo e worktree non sono legati al repo della skill.
