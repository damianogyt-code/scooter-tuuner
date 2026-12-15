// ============================================================
// pairing.js – BLE307 3-Step Pairing / Auth Flow
// FIX: Register response listener BEFORE sending packet
// Steps: 0x5B (Handshake) → 0x5C (Key Exchange) → 0x5D (SN Confirm)
// ============================================================

import {
  buildPacket,
  waitForResponse,
  withTimeout,
  clearResponseWaiters
} from './protocol.js';

import { ADDR, CMD, TIMING } from './registers.js';
import { sendPacket, getCrypto } from './ble.js';

// ── Pairing State ─────────────────────────────────────────────

let serialNumber = null;
let sessionKey = null;
let progressCallback = null;

export function onPairingProgress(cb) {
  progressCallback = cb;
}

function reportProgress(step, message) {
  if (typeof progressCallback === 'function') {
    progressCallback(step, message);
  }
}

// ── Public: Start Pairing ─────────────────────────────────────

export async function startPairing() {
  serialNumber = null;
  sessionKey = null;

  clearResponseWaiters();

  reportProgress(1, 'Handshake wird gestartet…');

  await _step1_Handshake();
  await _step2_KeyExchange();
  await _step3_ConfirmSerialNumber();

  const crypto = getCrypto();

  if (crypto && sessionKey) {
    crypto.setKey(sessionKey);
  }

  reportProgress(3, 'Pairing vollständig abgeschlossen!');
}

// ── Step 1: Handshake (0x5B) ──────────────────────────────────

async function _step1_Handshake() {
  const packet = buildPacket(
    ADDR.APP,
    ADDR.BLE,
    CMD.HANDSHAKE,
    0x00
  );

  let lastError = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      reportProgress(
        1,
        `Handshake – Versuch ${attempt + 1}/3…`
      );

      // IMPORTANT: Register listener BEFORE sending
      const responsePromise = waitForResponse(CMD.HANDSHAKE);

      sendPacket(packet, false);

      const response = await withTimeout(
        responsePromise,
        TIMING.RESPONSE_TIMEOUT_MS,
        'Handshake Timeout – Kein Gerät gefunden'
      );

      _parseHandshakeResponse(response);

      reportProgress(1, 'Handshake erfolgreich');

      await _delay(200);

      return;

    } catch (error) {
      lastError = error;
      clearResponseWaiters();

      if (attempt < 2) {
        await _delay(500);
      }
    }
  }

  throw lastError || new Error('Handshake fehlgeschlagen');
}

function _parseHandshakeResponse(packet) {
  const payload = packet.slice(7, packet.length - 2);

  if (payload.length < 27) {
    throw new Error(
      `Handshake Antwort zu kurz: ${payload.length} Bytes`
    );
  }

  serialNumber = payload.slice(13, 27);

  if (serialNumber.length !== 14) {
    throw new Error('Seriennummer ungültig');
  }
}

// ── Step 2: Key Exchange (0x5C) ───────────────────────────────

async function _step2_KeyExchange() {
  reportProgress(
    2,
    'Drücke den Power-Button am Scooter!'
  );

  sessionKey = globalThis.crypto.getRandomValues(
    new Uint8Array(16)
  );

  const packet = buildPacket(
    ADDR.APP,
    ADDR.BLE,
    CMD.SEND_KEY,
    0x00,
    Array.from(sessionKey)
  );

  const deadline = Date.now() + TIMING.PAIRING_TIMEOUT_MS;

  // Register listener BEFORE sending first packet
  const responsePromise = waitForResponse(CMD.SEND_KEY);

  let retryInterval = null;

  const pairingPromise = new Promise((resolve, reject) => {
    responsePromise
      .then((response) => {
        if (retryInterval !== null) {
          clearInterval(retryInterval);
        }

        const ackByte = response[7];

        if (ackByte === 0x01) {
          reportProgress(
            2,
            'Button gedrückt – Pairing erfolgreich'
          );

          resolve();
        } else {
          reject(
            new Error(
              `Key Exchange fehlgeschlagen – ACK: 0x${Number(ackByte).toString(16)}`
            )
          );
        }
      })
      .catch((error) => {
        if (retryInterval !== null) {
          clearInterval(retryInterval);
        }

        reject(error);
      });

    // Send first packet immediately
    sendPacket(packet, false);

    retryInterval = setInterval(() => {
      if (Date.now() >= deadline) {
        clearInterval(retryInterval);

        reject(
          new Error(
            'Pairing Timeout – Power-Button nicht gedrückt'
          )
        );

        return;
      }

      sendPacket(packet, false);

    }, TIMING.PAIRING_RETRY_MS);
  });

  try {
    await pairingPromise;
  } catch (error) {
    clearResponseWaiters();
    throw error;
  }
}

// ── Step 3: Confirm Serial Number (0x5D) ─────────────────────

async function _step3_ConfirmSerialNumber() {
  reportProgress(
    3,
    'Seriennummer wird bestätigt…'
  );

  if (!serialNumber || serialNumber.length !== 14) {
    throw new Error(
      'Keine gültige Seriennummer aus Handshake erhalten'
    );
  }

  const packet = buildPacket(
    ADDR.APP,
    ADDR.BLE,
    CMD.CONFIRM_SN,
    0x00,
    Array.from(serialNumber)
  );

  // IMPORTANT: Register listener BEFORE sending
  const responsePromise = waitForResponse(CMD.CONFIRM_SN);

  sendPacket(packet, false);

  let response;

  try {
    response = await withTimeout(
      responsePromise,
      TIMING.RESPONSE_TIMEOUT_MS,
      'Seriennummer-Bestätigung Timeout'
    );
  } catch (error) {
    clearResponseWaiters();
    throw error;
  }

  const ackByte = response[7];

  if (ackByte !== 0x01) {
    throw new Error(
      `SN-Bestätigung fehlgeschlagen – ACK: 0x${Number(ackByte).toString(16)}`
    );
  }

  await _delay(200);

  reportProgress(
    3,
    'Pairing vollständig abgeschlossen!'
  );
}

// ── Utility ──────────────────────────────────────────────────
