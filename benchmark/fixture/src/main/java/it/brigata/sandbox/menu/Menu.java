package it.brigata.sandbox.menu;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Il menu del ristorante: piatti per codice, nell'ordine di inserimento. */
public class Menu {

    private final Map<String, Piatto> piatti = new LinkedHashMap<>();

    /** Aggiunge un piatto; il codice deve essere nuovo. */
    public void aggiungi(Piatto piatto) {
        if (piatti.putIfAbsent(piatto.codice(), piatto) != null) {
            throw new IllegalArgumentException("codice già presente: " + piatto.codice());
        }
    }

    public Optional<Piatto> trova(String codice) {
        return Optional.ofNullable(piatti.get(codice));
    }

    public List<Piatto> perCategoria(Categoria categoria) {
        List<Piatto> out = new ArrayList<>();
        for (Piatto p : piatti.values()) {
            if (p.categoria() == categoria) {
                out.add(p);
            }
        }
        return out;
    }

    public Collection<Piatto> tutti() {
        return List.copyOf(piatti.values());
    }
}
