# brigata sandbox

Progetto di prova per la skill `brigata`: dominio "cucina" (menu, ordini, magazzino, conto) in Java 17 con
test JUnit 5, build offline.

```
mvn -q -o -f sandbox/pom.xml test
```

Regole e argomenti della brigata: [CLAUDE.md](CLAUDE.md). Task standard: [tasks/README.md](tasks/README.md).

Per un run: apri Claude Code nella cartella `sandbox/` e lancia `/brigata` con il testo di una task del
catalogo, indicando il suo nome (`taskName`).
