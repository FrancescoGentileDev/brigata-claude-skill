package it.brigata.sandbox.conto;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import it.brigata.sandbox.Fixture;
import it.brigata.sandbox.magazzino.Magazzino;
import it.brigata.sandbox.menu.Categoria;
import it.brigata.sandbox.menu.Menu;
import it.brigata.sandbox.menu.Piatto;
import it.brigata.sandbox.ordini.Ordine;
import it.brigata.sandbox.ordini.OrdineService;
import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ScontiGoldenTest {

    private static final Conto CONTO = new Conto(new BigDecimal("2.50"));

    private static Ordine ordine(int coperti, boolean happyHour, Object... codiciEQuantita) {
        OrdineService s = new OrdineService(Fixture.menu(), Fixture.magazzino());
        s.apri(1, coperti, happyHour);
        for (int i = 0; i < codiciEQuantita.length; i += 2) {
            s.aggiungi(1, (String) codiciEQuantita[i], (Integer) codiciEQuantita[i + 1]);
        }
        return s.chiudi(1);
    }

    private static BigDecimal d(String valore) {
        return new BigDecimal(valore);
    }

    private static void assertImporto(String atteso, BigDecimal trovato) {
        assertEquals(0, d(atteso).compareTo(trovato), "atteso " + atteso + " ma trovato " + trovato);
    }

    private static void assertSconti(DettaglioConto dettaglio, String... nomiEImporti) {
        List<Sconto> sconti = dettaglio.sconti();
        assertEquals(nomiEImporti.length / 2, sconti.size(), "sconti trovati: " + sconti);
        for (int i = 0; i < nomiEImporti.length; i += 2) {
            Sconto sconto = sconti.get(i / 2);
            assertEquals(nomiEImporti[i], sconto.nome());
            assertImporto(nomiEImporti[i + 1], sconto.importo());
        }
    }

    @Test
    void happyHourSoloSulleBevande() {
        Ordine o = ordine(2, true, "ACQ", 3, "TAG", 1);
        assertTrue(o.happyHour());
        DettaglioConto dettaglio = CONTO.dettaglio(o, BigDecimal.ZERO);
        assertImporto("25.00", dettaglio.subtotale());
        assertSconti(dettaglio, "happy hour", "1.20");
        assertImporto("5.00", dettaglio.coperto());
        assertEquals(d("28.80"), dettaglio.totale());
        assertEquals(d("28.80"), CONTO.totale(o));

        Ordine senza = ordine(2, false, "ACQ", 3, "TAG", 1);
        DettaglioConto dettaglioSenza = CONTO.dettaglio(senza, BigDecimal.ZERO);
        assertSconti(dettaglioSenza);
        assertEquals(d("30.00"), dettaglioSenza.totale());
    }

    @Test
    void tavolataDaSeiCoperti() {
        DettaglioConto dettaglio = CONTO.dettaglio(ordine(6, false, "CAR", 2, "TIR", 2), BigDecimal.ZERO);
        assertImporto("38.00", dettaglio.subtotale());
        assertSconti(dettaglio, "tavolata", "3.80");
        assertImporto("15.00", dettaglio.coperto());
        assertEquals(d("49.20"), dettaglio.totale());

        DettaglioConto cinque = CONTO.dettaglio(ordine(5, false, "CAR", 2, "TIR", 2), BigDecimal.ZERO);
        assertSconti(cinque);
        assertEquals(d("50.50"), cinque.totale());
    }

    @Test
    void ordineETettoTaglianoLUltimo() {
        DettaglioConto dettaglio = CONTO.dettaglio(ordine(6, true, "ACQ", 10, "TAG", 1), d("10.00"));
        assertImporto("39.00", dettaglio.subtotale());
        assertSconti(dettaglio, "happy hour", "4.00", "tavolata", "3.90", "buono", "3.80");
        assertEquals(d("42.30"), dettaglio.totale());
    }

    @Test
    void buonoSottoIlTetto() {
        Ordine o = ordine(2, false, "TAG", 2);
        DettaglioConto piccolo = CONTO.dettaglio(o, d("5.00"));
        assertSconti(piccolo, "buono", "5.00");
        assertEquals(d("38.00"), piccolo.totale());

        DettaglioConto grande = CONTO.dettaglio(o, d("100.00"));
        assertSconti(grande, "buono", "11.40");
        assertEquals(d("31.60"), grande.totale());

        assertThrows(IllegalArgumentException.class, () -> CONTO.dettaglio(o, d("-1.00")));
    }

    @Test
    void arrotondamentoSoloSulTotale() {
        Menu menu = new Menu();
        menu.aggiungi(new Piatto("VIN", "Vino", d("3.35"), Categoria.BEVANDA, Set.of()));
        Magazzino magazzino = new Magazzino();
        magazzino.carica("VIN", 10);
        OrdineService s = new OrdineService(menu, magazzino);
        s.apri(1, 6, true);
        s.aggiungi(1, "VIN", 1);
        Ordine o = s.chiudi(1);
        Conto conto = new Conto(BigDecimal.ZERO);
        DettaglioConto dettaglio = conto.dettaglio(o, BigDecimal.ZERO);
        assertSconti(dettaglio, "happy hour", "0.670", "tavolata", "0.335");
        assertTrue(dettaglio.totale().scale() == 2);
        assertEquals(d("2.35"), dettaglio.totale());

        // Con la somma già al tetto un buono viene tagliato a zero e non compare tra gli sconti.
        DettaglioConto conBuono = conto.dettaglio(o, d("1.00"));
        assertSconti(conBuono, "happy hour", "0.670", "tavolata", "0.335");
        assertEquals(d("2.35"), conBuono.totale());
    }
}
