export class NinebotCrypto {
  constructor() {
    this.initialized = false;
  }

  setKey() {
    throw new Error(
      "Nie zaimplementowano zweryfikowanego szyfrowania F2 Pro."
    );
  }

  encrypt() {
    throw new Error(
      "Wysyłanie zaszyfrowanych komend jest wyłączone."
    );
  }

  decrypt() {
    throw new Error(
      "Brak zweryfikowanego algorytmu odszyfrowywania."
    );
  }

  reset() {
    this.initialized = false;
  }
}
