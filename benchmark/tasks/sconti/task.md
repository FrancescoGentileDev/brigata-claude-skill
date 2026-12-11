Sconti sul conto, calcolati sul subtotale prima del coperto:
- **happy hour**: 20% sulle righe `BEVANDA` se l'ordine è marcato happy hour;
- **tavolata**: 10% su tutto il subtotale con 6 coperti o più;
- **buono**: importo fisso in euro, mai oltre il subtotale;
- **tetto**: la somma degli sconti non supera il 30% del subtotale; si applicano nell'ordine happy hour,
  tavolata, buono, e il tetto taglia l'ultimo che lo supera.

Il conto mostra subtotale, ogni sconto applicato con importo, coperto e totale. Test per ogni regola, per il
tetto e per l'ordine di applicazione.

## API pubblica

- `OrdineService.apri(int tavolo, int coperti, boolean happyHour)` sostituisce `apri(int, int)`, che sparisce.
- `Ordine.happyHour()` dice se l'ordine è marcato happy hour.
- Nel package `it.brigata.sandbox.conto`: `record Sconto(String nome, BigDecimal importo)` e
  `record DettaglioConto(BigDecimal subtotale, List<Sconto> sconti, BigDecimal coperto, BigDecimal totale)`.
- `Conto.dettaglio(Ordine ordine, BigDecimal buono)` restituisce il dettaglio del conto; un buono negativo
  lancia `IllegalArgumentException`.
- `Conto.totale(Ordine)` è uguale a `dettaglio(ordine, BigDecimal.ZERO).totale()`.

## Regole fissate

- Le percentuali si calcolano sul subtotale.
- L'happy hour vale 20% sulle righe `BEVANDA`, e solo per un ordine happy hour.
- La tavolata vale 10% del subtotale, con coperti >= 6.
- Il buono applicato è il minimo tra il buono e il subtotale.
- Il tetto è il 30% del subtotale. L'ordine di applicazione è: happy hour, tavolata, buono.
- Se la somma supera il tetto, l'ultimo sconto è ridotto a tetto meno la somma degli sconti precedenti, e gli
  sconti successivi non compaiono. Una somma uguale al tetto non lo supera.
- `sconti` elenca solo gli importi maggiori di zero, con i nomi esatti `happy hour`, `tavolata` e `buono`.
- Gli sconti non si arrotondano. Il totale è subtotale meno sconti più coperto, a scala 2 con `HALF_UP`.
