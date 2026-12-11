package it.brigata.sandbox.ordini;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import it.brigata.sandbox.Fixture;
import it.brigata.sandbox.magazzino.Magazzino;
import it.brigata.sandbox.menu.Allergeni;
import it.brigata.sandbox.menu.Categoria;
import it.brigata.sandbox.menu.Menu;
import it.brigata.sandbox.menu.Piatto;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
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
        assertThrows(IllegalStateException.class, () -> s.dichiaraAllergeni(1, List.of("Uova")));
        assertThrows(IllegalStateException.class, () -> s.allergeniDelTavolo(1));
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

        // Regola di spareggio: con più allergeni in conflitto vale il primo in ordine alfabetico.
        // Gli insiemi immutabili di Set.copyOf hanno un ordine di iterazione che cambia da una JVM
        // all'altra: con i soli tre allergeni della Carbonara, un'implementazione che prende il
        // primo conflitto senza ordinare passerebbe spesso per caso. Per questo il controllo usa
        // un piatto in più con sei allergeni e dichiarazioni che ne tolgono via via il primo in
        // ordine alfabetico, elencate al contrario: un'implementazione senza ordinamento passa
        // tutti i casi solo con un ordine di iterazione già alfabetico (circa una volta su 720),
        // e chi segue l'ordine di dichiarazione sbaglia sempre.
        List<String> sei = List.of("arachidi", "glutine", "latte", "pesce", "sedano", "uova");
        Menu menu = Fixture.menu();
        menu.aggiungi(new Piatto("MIS", "Misto", new BigDecimal("9.00"), Categoria.ANTIPASTO, Set.copyOf(sei)));
        Magazzino w = Fixture.magazzino();
        w.carica("MIS", 20);
        OrdineService t = new OrdineService(menu, w);
        t.apri(2, 2);
        for (int k = 0; k < sei.size() - 1; k++) {
            List<String> dichiarati = new ArrayList<>(sei.subList(k, sei.size()));
            Collections.reverse(dichiarati);
            t.dichiaraAllergeni(2, dichiarati);
            AllergeneException conflitto = assertThrows(AllergeneException.class, () -> t.aggiungi(2, "MIS", 1));
            assertEquals(sei.get(k), conflitto.allergene());
        }
        assertEquals(20, w.disponibili("MIS"));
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

        // Con i soli piatti della fixture il primo allergene in ordine di riga (glutine della
        // Bruschetta) è anche il primo in ordine alfabetico, e l'ordine relativo di latte e uova
        // dipende dall'iterazione di Set.copyOf, che cambia da una JVM all'altra: un riepilogo
        // che segue l'ordine delle righe senza ordinare passerebbe circa una volta su due. Per
        // questo un secondo tavolo ordina per primi piatti con un solo allergene, in ordine
        // alfabetico inverso: chi segue le righe, anche ordinando dentro ogni piatto, fallisce
        // sempre; chi raccoglie in un HashSet o in un Set.copyOf ottiene un ordine diverso da
        // quello alfabetico. Carbonara e Tiramisù ripetono allergeni già presenti.
        Menu menu = Fixture.menu();
        menu.aggiungi(new Piatto("SED", "Sedano in pinzimonio", new BigDecimal("3.00"), Categoria.CONTORNO, Set.of("sedano")));
        menu.aggiungi(new Piatto("PES", "Pesce spada", new BigDecimal("16.00"), Categoria.SECONDO, Set.of("pesce")));
        menu.aggiungi(new Piatto("ARA", "Arachidi tostate", new BigDecimal("2.50"), Categoria.ANTIPASTO, Set.of("arachidi")));
        Magazzino w = Fixture.magazzino();
        for (String c : List.of("SED", "PES", "ARA")) {
            w.carica(c, 20);
        }
        OrdineService t = new OrdineService(menu, w);
        t.apri(2, 2);
        for (String c : List.of("SED", "TIR", "PES", "BRU", "CAR", "ARA")) {
            t.aggiungi(2, c, 1);
        }
        assertEquals(List.of("arachidi", "glutine", "latte", "pesce", "sedano", "uova"), t.allergeniDelTavolo(2));
    }

    @Test
    void normalizzazioneCondivisa() {
        Set<String> normalizzati = Allergeni.normalizza(List.of(" Glutine ", "UOVA", "uova"));
        assertEquals(Set.of("glutine", "uova"), normalizzati);
        assertThrows(UnsupportedOperationException.class, () -> normalizzati.add("latte"));
        assertEquals(Set.of(), Allergeni.normalizza(null));
    }
}
