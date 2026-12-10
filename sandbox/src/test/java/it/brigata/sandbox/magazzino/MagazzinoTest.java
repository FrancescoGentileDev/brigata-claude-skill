package it.brigata.sandbox.magazzino;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

class MagazzinoTest {

    @Test
    void caricaEPreleva() {
        Magazzino w = new Magazzino();
        w.carica("CAR", 5);
        w.carica("CAR", 3);
        w.preleva("CAR", 6);
        assertEquals(2, w.disponibili("CAR"));
    }

    @Test
    void prelievoOltreLaDisponibilitaNonModificaNulla() {
        Magazzino w = new Magazzino();
        w.carica("TIR", 2);
        assertThrows(EsauritoException.class, () -> w.preleva("TIR", 3));
        assertEquals(2, w.disponibili("TIR"));
    }
}
