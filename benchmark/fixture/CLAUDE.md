# CLAUDE.md

Progetto di prova: un piccolo dominio "cucina" (menu, ordini, magazzino, conto) in Java 17 + Maven, con test
JUnit 5. Il repo contiene il progetto alla radice.

## Regole del progetto

- Java 17, nessuna dipendenza nuova: la build è offline (`mvn -o`) e il repository locale ha solo JUnit 5.
- Test: JUnit 5 puri, uno per classe di produzione toccata, nella stessa struttura di package sotto `src/test`.
  Dati di prova condivisi in `it.brigata.sandbox.Fixture`.
- Importi in `BigDecimal`, arrotondati al centesimo con `RoundingMode.HALF_UP` solo sul totale finale.
- Stile del codice esistente; nomi di dominio in italiano.
- File riservati alla fase C (integrazione): `pom.xml`, `src/test/java/it/brigata/sandbox/Fixture.java`.
- `LentezzaTest` fa parte della verifica e non si modifica.
- Commit convenzionali in italiano, scope = nome della task, senza trailer `Co-Authored-By`.
- I branch e i worktree del lavoro restano locali: **mai push**.

## Brigata

| Argomento | Valore |
|---|---|
| `repo`, `taskDir`, `worktree`, `skillDir` | negli args del run |
| `baseBranch` | `main` |
| `verifyGroup` | `mvn -q -o test "-Dtest={tests},LentezzaTest"` |
| `verifyFull` | `mvn -q -o test` |
| `verifyCompile` | `mvn -q -o test-compile` |
| `testSeparator` | `,` |
| `reportsDir` | `target/surefire-reports` |
| `stack` | `java` |
| `knowledge` | `CLAUDE.md` |
| `areas` (menu) | `menu`, `ordini`, `magazzino`, `conto` (package sotto `src/main/java/it/brigata/sandbox/`) |
| `docLanguage` | italiano |
