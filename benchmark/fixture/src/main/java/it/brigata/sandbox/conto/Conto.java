package it.brigata.sandbox.conto;

import it.brigata.sandbox.ordini.Ordine;
import java.math.BigDecimal;
import java.math.RoundingMode;

/** Il conto di un ordine chiuso: subtotale più coperto per persona. */
public class Conto {

    private final BigDecimal copertoPerPersona;

    public Conto(BigDecimal copertoPerPersona) {
        if (copertoPerPersona.signum() < 0) {
            throw new IllegalArgumentException("coperto negativo: " + copertoPerPersona);
        }
        this.copertoPerPersona = copertoPerPersona;
    }

    public BigDecimal coperto(Ordine ordine) {
        return copertoPerPersona.multiply(BigDecimal.valueOf(ordine.coperti()));
    }

    /** Totale da pagare, arrotondato al centesimo. */
    public BigDecimal totale(Ordine ordine) {
        return ordine.subtotale().add(coperto(ordine)).setScale(2, RoundingMode.HALF_UP);
    }
}
