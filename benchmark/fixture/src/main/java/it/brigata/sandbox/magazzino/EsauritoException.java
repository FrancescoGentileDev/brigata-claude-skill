package it.brigata.sandbox.magazzino;

/** Porzioni insufficienti per un prelievo. */
public class EsauritoException extends RuntimeException {

    public EsauritoException(String codicePiatto, int richieste, int disponibili) {
        super("porzioni insufficienti per " + codicePiatto + ": richieste " + richieste + ", disponibili " + disponibili);
    }
}
