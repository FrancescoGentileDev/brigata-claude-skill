package it.brigata.sandbox.conto;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import it.brigata.sandbox.Fixture;
import it.brigata.sandbox.ordini.Ordine;
import it.brigata.sandbox.ordini.OrdineService;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class ContoTest {

    @Test
    void totaleConCoperto() {
        OrdineService s = new OrdineService(Fixture.menu(), Fixture.magazzino());
        s.apri(3, 4);
        s.aggiungi(3, "TAG", 2);
        s.aggiungi(3, "ACQ", 2);
        Ordine o = s.chiudi(3);
        Conto conto = new Conto(new BigDecimal("2.50"));
        assertEquals(new BigDecimal("42.00"), o.subtotale());
        assertEquals(new BigDecimal("10.00"), conto.coperto(o));
        assertEquals(new BigDecimal("52.00"), conto.totale(o));
    }

    @Test
    void copertoNegativoRifiutato() {
        assertThrows(IllegalArgumentException.class, () -> new Conto(new BigDecimal("-0.50")));
    }
}
