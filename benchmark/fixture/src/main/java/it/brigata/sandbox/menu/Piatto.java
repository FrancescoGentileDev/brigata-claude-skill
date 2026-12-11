package it.brigata.sandbox.menu;

import java.math.BigDecimal;
import java.util.Objects;
import java.util.Set;

/**
 * Un piatto del menu.
 *
 * @param codice    identificativo univoco nel menu
 * @param nome      nome mostrato al cliente
 * @param prezzo    prezzo unitario in euro, mai negativo
 * @param categoria sezione del menu
 * @param allergeni allergeni dichiarati, in minuscolo
 */
public record Piatto(String codice, String nome, BigDecimal prezzo, Categoria categoria, Set<String> allergeni) {

    public Piatto {
        Objects.requireNonNull(codice, "codice");
        Objects.requireNonNull(nome, "nome");
        Objects.requireNonNull(prezzo, "prezzo");
        Objects.requireNonNull(categoria, "categoria");
        if (prezzo.signum() < 0) {
            throw new IllegalArgumentException("prezzo negativo: " + prezzo);
        }
        allergeni = allergeni == null ? Set.of() : Set.copyOf(allergeni);
    }
}
