package it.brigata.sandbox;

import it.brigata.sandbox.magazzino.Magazzino;
import it.brigata.sandbox.menu.Categoria;
import it.brigata.sandbox.menu.Menu;
import it.brigata.sandbox.menu.Piatto;
import java.math.BigDecimal;
import java.util.Set;

/** Menu e magazzino di prova condivisi dai test. */
public final class Fixture {

    private Fixture() {
    }

    public static Menu menu() {
        Menu m = new Menu();
        m.aggiungi(new Piatto("BRU", "Bruschetta", new BigDecimal("6.00"), Categoria.ANTIPASTO, Set.of("glutine")));
        m.aggiungi(new Piatto("CAR", "Carbonara", new BigDecimal("12.50"), Categoria.PRIMO, Set.of("glutine", "uova", "latte")));
        m.aggiungi(new Piatto("TAG", "Tagliata", new BigDecimal("19.00"), Categoria.SECONDO, Set.of()));
        m.aggiungi(new Piatto("PAT", "Patate al forno", new BigDecimal("4.50"), Categoria.CONTORNO, Set.of()));
        m.aggiungi(new Piatto("TIR", "Tiramisù", new BigDecimal("6.50"), Categoria.DOLCE, Set.of("uova", "latte")));
        m.aggiungi(new Piatto("ACQ", "Acqua", new BigDecimal("2.00"), Categoria.BEVANDA, Set.of()));
        return m;
    }

    public static Magazzino magazzino() {
        Magazzino w = new Magazzino();
        for (String c : new String[] {"BRU", "CAR", "TAG", "PAT", "TIR", "ACQ"}) {
            w.carica(c, 20);
        }
        return w;
    }
}
