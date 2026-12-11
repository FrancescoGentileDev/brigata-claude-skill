# CLAUDE.md — brigata sandbox

Progetto di prova per i run della skill `brigata`: un piccolo dominio "cucina" (menu, ordini, magazzino,
conto) in Java 17 + Maven, con test JUnit 5. Serve a provare il flusso completo della brigata su task
standard sempre uguali, così che `analisi-run.mjs` confronti le versioni della skill.

Il progetto vive nella cartella `sandbox/` del monorepo `brigata-claude-skill`: i worktree della brigata
sono worktree dell'intero monorepo, e il codice sta in `<worktree>/sandbox`.

## Regole del progetto

- Java 17, nessuna dipendenza nuova: la build è offline (`mvn -o`) e il repository locale ha solo JUnit 5.
- Test: JUnit 5 puri, uno per classe di produzione toccata, nella stessa struttura di package sotto `src/test`.
  Dati di prova condivisi in `it.brigata.sandbox.Fixture`.
- Importi in `BigDecimal`, arrotondati al centesimo con `RoundingMode.HALF_UP` solo sul totale finale.
- Stile del codice esistente; nomi di dominio in italiano.
- File riservati alla fase C (integrazione): `sandbox/pom.xml`, `sandbox/src/test/java/it/brigata/sandbox/Fixture.java`.
- Commit convenzionali in italiano, scope = nome della task, senza trailer `Co-Authored-By`.
- I branch `sandbox-*` e i loro gruppi restano locali: **mai push**. Dopo l'analisi del run si cancellano.

## Brigata

| Argomento | Valore |
|---|---|
| `repo` | `C:\Users\f.gentile\Desktop\vscodedev\brigata-claude-skill` |
| `baseBranch` | `main` |
| `taskDir` | `C:\Users\f.gentile\Desktop\vscodedev\brigata-sandbox-runs\<task-name>` (fuori dal repo) |
| `taskWorktree` / `taskBranch` | `C:\Users\f.gentile\Desktop\vscodedev\brigata-worktrees\SB-<task-name>` / `sandbox-<task-name>` |
| `worktreeRoot` / `worktreePrefix` | `C:\Users\f.gentile\Desktop\vscodedev\brigata-worktrees` / `SB-<task-name>` |
| `verifyGroup` | `mvn -q -o -f sandbox/pom.xml test "-Dtest={tests}"` |
| `verifyFull` | `mvn -q -o -f sandbox/pom.xml test` |
| `verifyCompile` | `mvn -q -o -f sandbox/pom.xml test-compile` |
| `reportsDir` | `sandbox/target/surefire-reports` |
| `worktreeSetup` | nessuno |
| `stack` | `java` |
| `knowledge` | `sandbox/CLAUDE.md`, `sandbox/tasks/README.md` |
| `areas` (menu) | `menu`, `ordini`, `magazzino`, `conto` (package sotto `sandbox/src/main/java/it/brigata/sandbox/`) |
| `docLanguage` | italiano |

Dopo ogni servizio: `node analisi-run.mjs <runId> --save` dalla cartella della skill, poi confronta con i run
precedenti della stessa task.
