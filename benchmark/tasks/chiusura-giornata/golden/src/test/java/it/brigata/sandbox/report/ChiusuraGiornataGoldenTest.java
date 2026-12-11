package it.brigata.sandbox.report;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import it.brigata.sandbox.Fixture;
import it.brigata.sandbox.conto.Conto;
import it.brigata.sandbox.magazzino.Magazzino;
import it.brigata.sandbox.menu.Categoria;
import it.brigata.sandbox.menu.Menu;
import it.brigata.sandbox.ordini.Ordine;
import it.brigata.sandbox.ordini.OrdineService;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ChiusuraGiornataGoldenTest {

    private final Menu menu = Fixture.menu();
    private final Magazzino magazzino = Fixture.magazzino();
    private final Conto conto = new Conto(new BigDecimal("2.50"));
    private final OrdineService service = new OrdineService(menu, magazzino);

    /** Tre ordini chiusi: tavolo 1, tavolo 2, tavolo 1 riaperto. */
    private List<Ordine> giornata() {
        service.apri(1, 2);
        service.aggiungi(1, "CAR", 2);
        service.aggiungi(1, "ACQ", 2);
        service.chiudi(1);
        service.apri(2, 4);
        service.aggiungi(2, "TAG", 3);
        service.aggiungi(2, "PAT", 3);
        service.aggiungi(2, "ACQ", 1);
        service.chiudi(2);
        service.apri(1, 1);
        service.aggiungi(1, "TIR", 2);
        service.chiudi(1);
        return service.chiusi();
    }

    private static void assertImporto(String atteso, BigDecimal effettivo) {
        assertEquals(0, new BigDecimal(atteso).compareTo(effettivo), "atteso " + atteso + " ma era " + effettivo);
        assertEquals(2, effettivo.scale(), "scala di " + effettivo);
    }

    @Test
    void ordiniChiusiConservatiAllaRiapertura() {
        List<Ordine> chiusi = giornata();
        assertEquals(3, chiusi.size());
        assertEquals(1, chiusi.get(0).tavolo());
        assertEquals(2, chiusi.get(0).coperti());
        assertEquals(2, chiusi.get(1).tavolo());
        assertEquals(1, chiusi.get(2).tavolo());
        assertEquals(1, chiusi.get(2).coperti());
        assertThrows(UnsupportedOperationException.class, () -> chiusi.add(chiusi.get(0)));
    }

    @Test
    void incassoTotaleEPerCategoria() {
        ReportGiornata report = new ChiusuraGiornata(menu, magazzino, conto).calcola(giornata());
        assertImporto("132.00", report.incassoTotale());
        assertImporto("17.50", report.coperto());
        Map<Categoria, BigDecimal> perCategoria = report.incassoPerCategoria();
        assertEquals(
                List.of(Categoria.PRIMO, Categoria.SECONDO, Categoria.CONTORNO, Categoria.DOLCE, Categoria.BEVANDA),
                new ArrayList<>(perCategoria.keySet()));
        assertImporto("25.00", perCategoria.get(Categoria.PRIMO));
        assertImporto("57.00", perCategoria.get(Categoria.SECONDO));
        assertImporto("13.50", perCategoria.get(Categoria.CONTORNO));
        assertImporto("13.00", perCategoria.get(Categoria.DOLCE));
        assertImporto("6.00", perCategoria.get(Categoria.BEVANDA));
    }

    @Test
    void topTreConPareggioPerIncasso() {
        ReportGiornata report = new ChiusuraGiornata(menu, magazzino, conto).calcola(giornata());
        assertEquals(List.of("TAG", "PAT", "ACQ"), report.piuVenduti());

        // Una porzione ciascuno: conta solo l'incasso, che qui differisce dall'ordine del menu
        // (BRU, PAT, TIR) e dall'ordine dei codici, crescente o decrescente.
        Magazzino altroMagazzino = Fixture.magazzino();
        OrdineService altroService = new OrdineService(menu, altroMagazzino);
        altroService.apri(3, 1);
        altroService.aggiungi(3, "BRU", 1);
        altroService.aggiungi(3, "PAT", 1);
        altroService.aggiungi(3, "TIR", 1);
        altroService.chiudi(3);
        ReportGiornata pareggio = new ChiusuraGiornata(menu, altroMagazzino, conto).calcola(altroService.chiusi());
        assertEquals(List.of("TIR", "BRU", "PAT"), pareggio.piuVenduti());
    }

    @Test
    void scorteSottoSoglia() {
        List<Ordine> chiusi = giornata();
        magazzino.preleva("BRU", 16);
        ChiusuraGiornata chiusura = new ChiusuraGiornata(menu, magazzino, conto);
        chiusura.soglia("TAG", 18);
        chiusura.soglia("CAR", 18);
        ReportGiornata report = chiusura.calcola(chiusi);
        assertEquals(Map.of("BRU", 4, "TAG", 17), report.sottoSoglia());
        assertEquals(List.of("BRU", "TAG"), new ArrayList<>(report.sottoSoglia().keySet()));
        assertTrue(ExportCsv.csv(report).endsWith("piu venduti;3;ACQ\nsotto soglia;BRU;4\nsotto soglia;TAG;17\n"),
                ExportCsv.csv(report));

        // ACQ viene dopo nel menu ma prima in ordine alfabetico: le chiavi seguono il menu.
        chiusura.soglia("ACQ", 18);
        ReportGiornata conAcqua = chiusura.calcola(chiusi);
        assertEquals(List.of("BRU", "TAG", "ACQ"), new ArrayList<>(conAcqua.sottoSoglia().keySet()));
        assertEquals(17, conAcqua.sottoSoglia().get("ACQ"));
        assertThrows(IllegalArgumentException.class, () -> chiusura.soglia("TAG", -1));
    }

    @Test
    void csvItaliano() {
        ReportGiornata report = new ChiusuraGiornata(menu, magazzino, conto).calcola(giornata());
        String atteso = "sezione;voce;valore\n"
                + "incasso;totale;132,00\n"
                + "incasso;coperto;17,50\n"
                + "categoria;PRIMO;25,00\n"
                + "categoria;SECONDO;57,00\n"
                + "categoria;CONTORNO;13,50\n"
                + "categoria;DOLCE;13,00\n"
                + "categoria;BEVANDA;6,00\n"
                + "piu venduti;1;TAG\n"
                + "piu venduti;2;PAT\n"
                + "piu venduti;3;ACQ\n";
        assertEquals(atteso, ExportCsv.csv(report));
    }
}
