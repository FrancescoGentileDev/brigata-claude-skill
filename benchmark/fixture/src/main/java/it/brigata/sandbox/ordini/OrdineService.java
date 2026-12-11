package it.brigata.sandbox.ordini;

import it.brigata.sandbox.magazzino.Magazzino;
import it.brigata.sandbox.menu.Menu;
import it.brigata.sandbox.menu.Piatto;
import java.util.HashMap;
import java.util.Map;

/** Apre gli ordini e vi aggiunge piatti, prelevando le porzioni dal magazzino. */
public class OrdineService {

    private final Menu menu;
    private final Magazzino magazzino;
    private final Map<Integer, Ordine> aperti = new HashMap<>();

    public OrdineService(Menu menu, Magazzino magazzino) {
        this.menu = menu;
        this.magazzino = magazzino;
    }

    public Ordine apri(int tavolo, int coperti) {
        if (aperti.containsKey(tavolo)) {
            throw new IllegalStateException("tavolo già aperto: " + tavolo);
        }
        Ordine o = new Ordine(tavolo, coperti);
        aperti.put(tavolo, o);
        return o;
    }

    public Ordine aggiungi(int tavolo, String codicePiatto, int quantita) {
        Ordine o = aperti.get(tavolo);
        if (o == null) {
            throw new IllegalStateException("tavolo non aperto: " + tavolo);
        }
        Piatto p = menu.trova(codicePiatto)
                .orElseThrow(() -> new IllegalArgumentException("piatto sconosciuto: " + codicePiatto));
        magazzino.preleva(p.codice(), quantita);
        o.aggiungi(new RigaOrdine(p, quantita));
        return o;
    }

    /** Chiude l'ordine del tavolo e lo restituisce. */
    public Ordine chiudi(int tavolo) {
        Ordine o = aperti.remove(tavolo);
        if (o == null) {
            throw new IllegalStateException("tavolo non aperto: " + tavolo);
        }
        return o;
    }
}
