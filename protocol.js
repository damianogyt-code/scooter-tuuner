// ============================================================
// pairing.js – BLE307 3-Step Pairing / Auth Flow
// Diagnostic fixes: register response waiters BEFORE TX,
// reject malformed handshake data instead of inventing an SN.
// ============================================================

import { buildPacket, waitForResponse, withTimeout } from "./protocol.js";
import { ADDR, CMD, TIMING } from "./registers.js";
import { sendPacket, getCrypto } from "./ble.js";

let serialNumber = null;
let sessionKey = null;
let progressCallback = null;

export function onPairingProgress(cb) {
  progressCallback = cb;
}

function reportProgress(step, message) {
  if (typeof progressCallback === "function") progressCallback(step, message);
}

export async function startPairing() {
  serialNumber = null;
  sessionKey = null;

  await _step1_Handshake();
  await _step2_KeyExchange();
  await _step3_ConfirmSerialNumber();

  const crypto = getCrypto();
  if (crypto) crypto.setKey(sessionKey);
}

async function _step1_Handshake() {
  reportProgress(1, "Wysyłanie handshake…");
  const packet = buildPacket(ADDR.APP, ADDR.BLE, CMD.HANDSHAKE, 0x00);

  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    // IMPORTANT: arm the waiter before sending; otherwise a fast reply can be missed.
    const responsePromise = waitForResponse(CMD.HANDSHAKE);
    try {
      reportProgress(1, `Handshake: próba ${attempt}/3…`);
      sendPacket(packet, false);
      const response = await withTimeout(
        responsePromise,
        TIMING.RESPONSE_TIMEOUT_MS,
        "Handshake timeout – brak poprawnej odpowiedzi protokołu"
      );
      _parseHandshakeResponse(response);
      reportProgress(1, "Handshake odpowiedział; odebrano numer seryjny");
      await _delay(200);
      return;
    } catch (error) {
      lastError = error;
      if (attempt === 3) break;
      await _delay(500);
    }
  }
  throw lastError ?? new Error("Handshake nie powiódł się");
}

function _parseHandshakeResponse(packet) {
  const payload = packet.slice(7, packet.length - 2);

  // The original code silently substituted fourteen zero bytes when the
  // response was short. That could make the next authentication step invalid.
  if (payload.length < 27) {
    throw new Error(
      `Odpowiedź handshake jest za krótka (${payload.length} B danych); ` +
        "nie można wiarygodnie odczytać numeru seryjnego"
    );
  }

  serialNumber = payload.slice(13, 27);
  if (serialNumber.every((byte) => byte === 0x00)) {
    throw new Error(
      "Handshake zwrócił pusty numer seryjny – przerwano dalszą komunikację"
    );
  }
}

async function _step2_KeyExchange() {
  reportProgress(2, "Handshake OK. Oczekiwanie na potwierdzenie hulajnogi…");
  sessionKey = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const packet = buildPacket(
    ADDR.APP,
    ADDR.BLE,
    CMD.SEND_KEY,
    0x00,
    Array.from(sessionKey)
  );
  const deadline = Date.now() + TIMING.PAIRING_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let responseReceived = false;
    let retryInterval = null;

    const responsePromise = waitForResponse(CMD.SEND_KEY);
    responsePromise
      .then((response) => {
        responseReceived = true;
        if (retryInterval) clearInterval(retryInterval);
        const ackByte = response[7];
        if (ackByte === 0x01) {
          reportProgress(2, "Potwierdzenie odebrane");
          resolve();
        } else {
          reject(
            new Error(
              `Wymiana klucza: nieoczekiwany ACK 0x${Number(ackByte).toString( 16 )}`
            )
          );
        }
      })
      .catch((error) => {
        if (retryInterval) clearInterval(retryInterval);
        reject(error);
      });

    retryInterval = setInterval(() => {
      if (Date.now() > deadline) {
        clearInterval(retryInterval);
        if (!responseReceived)
          reject(new Error("Timeout oczekiwania na potwierdzenie hulajnogi"));
        return;
      }
      if (!responseReceived) sendPacket(packet, false);
    }, TIMING.PAIRING_RETRY_MS);

    sendPacket(packet, false);
  });
}

async function _step3_ConfirmSerialNumber() {
  reportProgress(3, "Potwierdzanie numeru seryjnego…");
  if (!serialNumber) throw new Error("Brak numeru seryjnego z handshake");

  const packet = buildPacket(
    ADDR.APP,
    ADDR.BLE,
    CMD.CONFIRM_SN,
    0x00,
    Array.from(serialNumber)
  );

  // Register before TX to avoid missing a quick response.
  const responsePromise = waitForResponse(CMD.CONFIRM_SN);
  sendPacket(packet, false);

  const response = await withTimeout(
    responsePromise,
    TIMING.RESPONSE_TIMEOUT_MS,
    "Timeout potwierdzenia numeru seryjnego"
  );

  const ackByte = response[7];
  if (ackByte !== 0x01) {
    throw new Error(
      `Potwierdzenie SN nie powiodło się – ACK: 0x${Number(ackByte).toString( 16 )}`
    );
  }

  await _delay(200);
  reportProgress(3, "Etap potwierdzenia zakończony");
}

function _delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
