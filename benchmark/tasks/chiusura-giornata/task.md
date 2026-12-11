Report di fine giornata sugli ordini chiusi:
- incasso totale e per categoria (con coperto separato);
- i 3 piatti più venduti per porzioni, a parità per incasso;
- scorte sotto soglia dal magazzino (soglia configurabile per piatto, default 5);
- export CSV del report (separatore `;`, decimali con la virgola, intestazione in italiano).

Nuovo package `report`; `OrdineService` conserva gli ordini chiusi della giornata. Test per ogni sezione e per
il CSV.

## API pubblica

- `OrdineService.chiusi()` restituisce una `List<Ordine>` non modificabile, nell'ordine di chiusura. Riaprire un
  tavolo non toglie i suoi ordini già chiusi.
- Nel package `it.brigata.sandbox.report`:
  - `record ReportGiornata(BigDecimal incassoTotale, BigDecimal coperto, Map<Categoria, BigDecimal> incassoPerCategoria, List<String> piuVenduti, Map<String, Integer> sottoSoglia)`;
  - `ChiusuraGiornata(Menu menu, Magazzino magazzino, Conto conto)`, con:
    - `void soglia(String codicePiatto, int soglia)`: una soglia negativa lancia `IllegalArgumentException`;
    - `ReportGiornata calcola(List<Ordine> chiusi)`;
  - `static String ExportCsv.csv(ReportGiornata report)`.

## Regole

- `incassoTotale` è la somma dei subtotali più la somma di `Conto.coperto` degli ordini, a scala 2.
- `coperto` è la somma di `Conto.coperto` degli ordini, a scala 2.
- `incassoPerCategoria` somma gli importi delle righe per categoria: solo le categorie vendute, nell'ordine
  dell'enum `Categoria`, a scala 2.
- `piuVenduti` contiene al massimo 3 codici dei piatti venduti, per porzioni decrescenti; a parità per incasso
  decrescente, poi per codice.
- `sottoSoglia` contiene i codici del menu, nell'ordine del menu, con porzioni disponibili minori della soglia
  (default 5); il valore è il numero di porzioni disponibili.
- Il CSV ha le righe separate da `\n`, con `\n` finale. Contiene nell'ordine:
  - l'intestazione `sezione;voce;valore`;
  - le righe `incasso;totale;<v>` e `incasso;coperto;<v>`;
  - una riga `categoria;<CATEGORIA>;<v>` per ogni categoria di `incassoPerCategoria`;
  - le righe `piu venduti;<posizione>;<codice>`, con la posizione da 1;
  - le righe `sotto soglia;<codice>;<disponibili>`.

  Gli importi hanno due decimali e la virgola, senza separatore delle migliaia.
