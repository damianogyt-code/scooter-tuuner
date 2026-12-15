export function startPairing() {
  return Promise.reject(
    new Error(
      "Uwierzytelnianie F2 Pro nie jest jeszcze zaimplementowane. " +
      "Stary, niezweryfikowany BLE307 został wyłączony."
    )
  );
}

export function onPairingProgress() {
  return function unsubscribe() {};
}
