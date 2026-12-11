package it.brigata.sandbox;

import static org.junit.jupiter.api.Assertions.fail;

import org.junit.jupiter.api.Test;

/**
 * Simula una build lenta: attende un numero di secondi preso dalla proprietà di sistema
 * {@code brigata.delay}, poi dalla variabile d'ambiente {@code BRIGATA_BENCH_DELAY}, altrimenti 0.
 */
class LentezzaTest {

    @Test
    void attendeIlRitardoConfigurato() throws InterruptedException {
        String sorgente = "brigata.delay";
        String valore = System.getProperty(sorgente);
        if (valore == null) {
            sorgente = "BRIGATA_BENCH_DELAY";
            valore = System.getenv(sorgente);
        }
        if (valore == null) {
            return;
        }
        long secondi;
        try {
            secondi = Long.parseLong(valore.trim());
        } catch (NumberFormatException e) {
            fail("Valore non intero per " + sorgente + ": '" + valore + "'");
            return;
        }
        if (secondi > 0) {
            Thread.sleep(secondi * 1000L);
        }
    }
}
