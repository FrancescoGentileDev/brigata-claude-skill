Gestione degli allergeni.

- `Menu`: piatti senza un insieme di allergeni dato (filtro case-insensitive).
- `OrdineService`: un ordine può dichiarare gli allergeni del tavolo; aggiungere un piatto che ne contiene uno
  fallisce con un'eccezione dedicata che nomina allergene e piatto, senza prelevare dal magazzino.
- Riepilogo per tavolo: allergeni presenti nei piatti ordinati, ordinati alfabeticamente.

## API pubblica

- `public final class Allergeni` in `it.brigata.sandbox.menu`, con `public static Set<String> normalizza(Collection<String> allergeni)`:
  toglie gli spazi ai bordi e porta in minuscolo (`Locale.ROOT`); restituisce un insieme immutabile; `null` dà un
  insieme vuoto.
- `Menu.senzaAllergeni(Collection<String> allergeni)` restituisce `List<Piatto>`: i piatti che non contengono
  nessuno degli allergeni dati, nell'ordine del menu e senza distinzione di maiuscole.
- `OrdineService.dichiaraAllergeni(int tavolo, Collection<String> allergeni)`: con tavolo non aperto lancia
  `IllegalStateException`; la nuova dichiarazione sostituisce quella precedente.
- `AllergeneException extends RuntimeException` in `it.brigata.sandbox.ordini`, con `allergene()` (normalizzato) e
  `codicePiatto()`.
  - Il messaggio contiene l'allergene e il nome del piatto.
  - Se più allergeni coincidono, vale il primo in ordine alfabetico.
- `OrdineService.aggiungi` lancia l'eccezione prima di prelevare dal magazzino: scorte e ordine restano invariati.
- `OrdineService.allergeniDelTavolo(int tavolo)` restituisce `List<String>`: gli allergeni dei piatti ordinati, in
  ordine alfabetico e senza duplicati; con tavolo non aperto lancia `IllegalStateException`.
