package it.brigata.sandbox.ordini;

import it.brigata.sandbox.menu.Piatto;
import java.math.BigDecimal;
import java.util.Objects;

/** Una riga dell'ordine: un piatto e quante porzioni. */
public record RigaOrdine(Piatto piatto, int quantita) {

    public RigaOrdine {
        Objects.requireNonNull(piatto, "piatto");
        if (quantita <= 0) {
            throw new IllegalArgumentException("quantità non positiva: " + quantita);
        }
    }

    public BigDecimal importo() {
        return piatto.prezzo().multiply(BigDecimal.valueOf(quantita));
    }
}
