package it.brigata.sandbox.ordini;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import it.brigata.sandbox.Fixture;
import it.brigata.sandbox.magazzino.Magazzino;
import it.brigata.sandbox.menu.Allergeni;
import it.brigata.sandbox.menu.Menu;
import it.brigata.sandbox.menu.Piatto;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class AllergeniGoldenTest {

    private static List<String> codici(List<Piatto> piatti) {
        List<String> out = new ArrayList<>();
        for (Piatto p : piatti) {
            out.add(p.codice());
        }
        return out;
    }

    @Test
    void filtroCaseInsensitive() {
        Menu m = Fixture.menu();
        assertEquals(List.of("TAG", "PAT", "TIR", "ACQ"), codici(m.senzaAllergeni(List.of("Glutine"))));
        assertEquals(List.of("BRU", "TAG", "PAT", "ACQ"), codici(m.senzaAllergeni(List.of("UOVA", "latte"))));
    }

    @Test
    void piattoVietatoNonPreleva() {
        Magazzino w = Fixture.magazzino();
        OrdineService s = new OrdineService(Fixture.menu(), w);
        s.apri(1, 2);
        s.dichiaraAllergeni(1, List.of("Uova"));
        assertThrows(AllergeneException.class, () -> s.aggiungi(1, "TIR", 1));
        assertEquals(20, w.disponibili("TIR"));
        assertEquals(0, s.chiudi(1).righe().size());
    }

    @Test
    void messaggioConAllergeneEPiatto() {
        OrdineService s = new OrdineService(Fixture.menu(), Fixture.magazzino());
        s.apri(1, 2);
        s.dichiaraAllergeni(1, List.of("latte", "GLUTINE"));
        AllergeneException e = assertThrows(AllergeneException.class, () -> s.aggiungi(1, "CAR", 1));
        assertEquals("glutine", e.allergene());
        assertEquals("CAR", e.codicePiatto());
        assertTrue(e.getMessage().contains("glutine"));
        assertTrue(e.getMessage().contains("Carbonara"));
    }

    @Test
    void riepilogoAlfabeticoSenzaDuplicati() {
        OrdineService s = new OrdineService(Fixture.menu(), Fixture.magazzino());
        s.apri(1, 2);
        s.aggiungi(1, "BRU", 1);
        s.aggiungi(1, "CAR", 1);
        s.aggiungi(1, "TIR", 1);
        s.aggiungi(1, "TAG", 1);
        assertEquals(List.of("glutine", "latte", "uova"), s.allergeniDelTavolo(1));
    }

    @Test
    void normalizzazioneCondivisa() {
        assertEquals(Set.of("glutine", "uova"), Allergeni.normalizza(List.of(" Glutine ", "UOVA", "uova")));
        assertEquals(Set.of(), Allergeni.normalizza(null));
    }
}
