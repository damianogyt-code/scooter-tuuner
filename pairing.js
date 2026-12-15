// ============================================================
// pairing.js – BLE307 3-Step Pairing / Auth Flow
// Steps: 0x5B (Handshake) → 0x5C (Key Exchange) → 0x5D (SN Confirm)
// ============================================================

import { buildPacket, waitForResponse, withTimeout } from './protocol.js';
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

  await _step1_Handshake();
  await _step2_KeyExchange();
  await _step3_ConfirmSerialNumber();

  const crypto = getCrypto();

  if (crypto) {
    crypto.setKey(sessionKey);
  }
}

// ── Step 1: Handshake (0x5B) ──────────────────────────────────

async function _step1_Handshake() {
  reportProgress(1, 'Verbindung wird hergestellt…');

  const packet = buildPacket(
    ADDR.APP,
    ADDR.BLE,
    CMD.HANDSHAKE,
    0x00
  );

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Register response handler BEFORE sending the packet.
      const responsePromise = waitForResponse(CMD.HANDSHAKE);

      await sendPacket(packet, false);

      const response = await withTimeout(
        responsePromise,
        TIMING.RESPONSE_TIMEOUT_MS,
        'Handshake Timeout – Kein Gerät gefunden'
      );

      _parseHandshakeResponse(response);

      reportProgress(1, 'Handshake erfolgreich');

      await _delay(200);
      return;

    } catch (e) {
      console.error('[Pairing] Handshake attempt failed:', e);

      if (attempt === 2) {
        throw e;
      }

      await _delay(500);
    }
  }
}

// ── Parse Handshake Response ──────────────────────────────────

function _parseHandshakeResponse(packet) {
  const payload = packet.slice(7, packet.length - 2);

  if (payload.length < 27) {
    throw new Error(
      `Handshake payload too short: ${payload.length} bytes`
    );
  }

  serialNumber = payload.slice(13, 27);

  if (serialNumber.every(byte => byte === 0x00)) {
    serialNumber = null;

    throw new Error(
      'Handshake returned an empty serial number'
    );
  }

  console.info(
    '[Pairing] Serial number received:',
    Array.from(serialNumber)
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('')
  );
}

// ── Step 2: Key Exchange (0x5C) ───────────────────────────────

async function _step2_KeyExchange() {
  reportProgress(2, 'Drücke den Power-Button am Scooter!');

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

  return new Promise((resolve, reject) => {
    let responseReceived = false;
    let retryInterval = null;

    // Register response handler before sending.
    const responsePromise = waitForResponse(CMD.SEND_KEY);

    responsePromise
      .then(response => {
        responseReceived = true;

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
              `Key Exchange fehlgeschlagen – ACK: 0x${ackByte.toString(16)}`
            )
          );
        }
      })
      .catch(err => {
        if (retryInterval !== null) {
          clearInterval(retryInterval);
        }

        reject(err);
      });

    // Retry every second.
    retryInterval = setInterval(() => {
      if (Date.now() > deadline) {
        clearInterval(retryInterval);

        if (!responseReceived) {
          reject(
            new Error(
              'Pairing Timeout – Power-Button nicht gedrückt'
            )
          );
        }

        return;
      }

      if (!responseReceived) {
        Promise.resolve(sendPacket(packet, false))
          .catch(err => {
            console.error(
              '[Pairing] Key packet send failed:',
              err
            );
          });
      }
    }, TIMING.PAIRING_RETRY_MS);

    // Send immediately.
    Promise.resolve(sendPacket(packet, false))
      .catch(err => {
        clearInterval(retryInterval);
        reject(err);
      });
  });
}

// ── Step 3: Confirm Serial Number (0x5D) ──────────────────────

async function _step3_ConfirmSerialNumber() {
  reportProgress(3, 'Seriennummer wird bestätigt…');

  if (!serialNumber) {
    throw new Error(
      'Keine Seriennummer aus Handshake erhalten'
    );
  }

  const packet = buildPacket(
    ADDR.APP,
    ADDR.BLE,
    CMD.CONFIRM_SN,
    0x00,
    Array.from(serialNumber)
  );

  // Register response handler BEFORE sending.
  const responsePromise = waitForResponse(CMD.CONFIRM_SN);

  await sendPacket(packet, false);

  const response = await withTimeout(
    responsePromise,
    TIMING.RESPONSE_TIMEOUT_MS,
    'Serien
