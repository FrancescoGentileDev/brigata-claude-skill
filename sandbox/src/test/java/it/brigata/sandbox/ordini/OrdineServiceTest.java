package it.brigata.sandbox.ordini;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import it.brigata.sandbox.Fixture;
import it.brigata.sandbox.magazzino.EsauritoException;
import it.brigata.sandbox.magazzino.Magazzino;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class OrdineServiceTest {

    @Test
    void ordineConPiuRighe() {
        Magazzino w = Fixture.magazzino();
        OrdineService s = new OrdineService(Fixture.menu(), w);
        s.apri(4, 2);
        s.aggiungi(4, "CAR", 2);
        Ordine o = s.aggiungi(4, "TIR", 1);
        assertEquals(new BigDecimal("31.50"), o.subtotale());
        assertEquals(18, w.disponibili("CAR"));
    }

    @Test
    void tavoloNonApertoOPiattoSconosciuto() {
        OrdineService s = new OrdineService(Fixture.menu(), Fixture.magazzino());
        assertThrows(IllegalStateException.class, () -> s.aggiungi(9, "CAR", 1));
        s.apri(9, 1);
        assertThrows(IllegalArgumentException.class, () -> s.aggiungi(9, "XXX", 1));
        assertThrows(IllegalStateException.class, () -> s.apri(9, 1));
    }

    @Test
    void porzioniEsauriteNonEntranoNellOrdine() {
        OrdineService s = new OrdineService(Fixture.menu(), Fixture.magazzino());
        s.apri(1, 1);
        assertThrows(EsauritoException.class, () -> s.aggiungi(1, "TAG", 21));
        assertEquals(0, s.chiudi(1).righe().size());
    }
}
