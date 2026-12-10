# Task standard della sandbox

Task sempre uguali, da lanciare con `/brigata <testo della task>` in una sessione aperta in `sandbox/`.
Ogni task ha un nome fisso (`taskName`), così i run della stessa task si confrontano nello storico.
Partono tutte da `main`: i risultati restano sul branch `sandbox-<taskName>` e non si fondono.

## `sconti` — media, 3–4 gruppi paralleli

Sconti sul conto, calcolati sul subtotale prima del coperto:
- **happy hour**: 20% sulle `BEVANDA` se l'ordine è marcato happy hour;
- **tavolata**: 10% su tutto il subtotale con 6 coperti o più;
- **buono**: importo fisso in euro, mai oltre il subtotale;
- **tetto**: la somma degli sconti non supera il 30% del subtotale; si applicano nell'ordine happy hour,
  tavolata, buono, e il tetto taglia l'ultimo che lo supera.

Il conto mostra subtotale, ogni sconto applicato con importo, coperto e totale. Test per ogni regola, per il
tetto e per l'ordine di applicazione.

## `allergeni` — piccola, 2–3 gruppi

- `Menu`: piatti senza un insieme di allergeni dato (filtro case-insensitive).
- `OrdineService`: un ordine può dichiarare gli allergeni del tavolo; aggiungere un piatto che ne contiene uno
  fallisce con un'eccezione dedicata che nomina allergene e piatto, senza prelevare dal magazzino.
- Riepilogo per tavolo: allergeni presenti nei piatti ordinati, ordinati alfabeticamente.

## `chiusura-giornata` — grande, 4–5 gruppi

Report di fine giornata sugli ordini chiusi:
- incasso totale e per categoria (con coperto separato);
- i 3 piatti più venduti per porzioni, a parità per incasso;
- scorte sotto soglia dal magazzino (soglia configurabile per piatto, default 5);
- export CSV del report (separatore `;`, decimali con la virgola, intestazione in italiano).

Nuovo package `report`; `OrdineService` conserva gli ordini chiusi della giornata. Test per ogni sezione e per
il CSV.
