package it.brigata.sandbox.ordini;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/** L'ordine di un tavolo. */
public class Ordine {

    private final int tavolo;
    private final int coperti;
    private final List<RigaOrdine> righe = new ArrayList<>();

    public Ordine(int tavolo, int coperti) {
        if (coperti <= 0) {
            throw new IllegalArgumentException("coperti non positivi: " + coperti);
        }
        this.tavolo = tavolo;
        this.coperti = coperti;
    }

    public int tavolo() {
        return tavolo;
    }

    public int coperti() {
        return coperti;
    }

    public List<RigaOrdine> righe() {
        return List.copyOf(righe);
    }

    void aggiungi(RigaOrdine riga) {
        righe.add(riga);
    }

    /** Somma degli importi delle righe, senza coperto. */
    public BigDecimal subtotale() {
        BigDecimal tot = BigDecimal.ZERO;
        for (RigaOrdine r : righe) {
            tot = tot.add(r.importo());
        }
        return tot;
    }
}
