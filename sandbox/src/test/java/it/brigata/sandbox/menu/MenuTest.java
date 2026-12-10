package it.brigata.sandbox.menu;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import it.brigata.sandbox.Fixture;
import java.math.BigDecimal;
import java.util.Set;
import org.junit.jupiter.api.Test;

class MenuTest {

    @Test
    void trovaPerCodiceEPerCategoria() {
        Menu m = Fixture.menu();
        assertEquals("Carbonara", m.trova("CAR").orElseThrow().nome());
        assertTrue(m.trova("XXX").isEmpty());
        assertEquals(1, m.perCategoria(Categoria.PRIMO).size());
        assertEquals(6, m.tutti().size());
    }

    @Test
    void codiceDuplicatoRifiutato() {
        Menu m = Fixture.menu();
        Piatto doppio = new Piatto("CAR", "Altra", BigDecimal.ONE, Categoria.PRIMO, Set.of());
        assertThrows(IllegalArgumentException.class, () -> m.aggiungi(doppio));
    }

    @Test
    void prezzoNegativoRifiutato() {
        assertThrows(IllegalArgumentException.class,
                () -> new Piatto("X", "X", new BigDecimal("-1"), Categoria.DOLCE, Set.of()));
    }
}
