package it.brigata.sandbox.magazzino;

import java.util.HashMap;
import java.util.Map;

/** Porzioni disponibili per codice piatto. */
public class Magazzino {

    private final Map<String, Integer> porzioni = new HashMap<>();

    public void carica(String codicePiatto, int quantita) {
        if (quantita <= 0) {
            throw new IllegalArgumentException("quantità non positiva: " + quantita);
        }
        porzioni.merge(codicePiatto, quantita, Integer::sum);
    }

    public int disponibili(String codicePiatto) {
        return porzioni.getOrDefault(codicePiatto, 0);
    }

    /** Toglie porzioni; fallisce senza modificare nulla se non bastano. */
    public void preleva(String codicePiatto, int quantita) {
        int ora = disponibili(codicePiatto);
        if (quantita > ora) {
            throw new EsauritoException(codicePiatto, quantita, ora);
        }
        porzioni.put(codicePiatto, ora - quantita);
    }
}
