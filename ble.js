// ============================================================
// ble.js – Web Bluetooth Layer
// Connect, Disconnect, Send Queue, Receive Buffer
// ============================================================

import { BLE_UUID, TIMING } from "./registers.js";
import {
  processIncomingChunk,
  resetReceiveBuffer,
  clearResponseWaiters,
  splitPacket,
} from "./protocol.js";
import { NinebotCrypto } from "./crypto.js";

let bleDevice = null;
let gattServer = null;
let txChar = null;
let rxChar = null;

export let ninebotCrypto = null;
export let isConnected = false;

const sendQueue = [];
let isSending = false;
let onDisconnectCallback = null;

export function onDisconnect(cb) {
  onDisconnectCallback = cb;
}

export async function bleConnect() {
  if (!navigator.bluetooth) {
    throw new Error(
      "Web Bluetooth nicht unterstützt. Bitte Chrome auf Android oder Desktop nutzen."
    );
  }

  bleDevice = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: [BLE_UUID.UART_SERVICE],
  });

  bleDevice.addEventListener("gattserverdisconnected", _handleDisconnect);

  gattServer = await bleDevice.gatt.connect();
  const service = await gattServer.getPrimaryService(BLE_UUID.UART_SERVICE);
  txChar = await service.getCharacteristic(BLE_UUID.TX_CHAR);
  rxChar = await service.getCharacteristic(BLE_UUID.RX_CHAR);

  rxChar.addEventListener("characteristicvaluechanged", _onDataReceived);
  await rxChar.startNotifications();

  ninebotCrypto = new NinebotCrypto();
  isConnected = true;
  resetReceiveBuffer();
  clearResponseWaiters();

  _diagnostic("BLE connected", {
    name: bleDevice.name ?? "Unbekanntes Gerät",
    gattConnected: Boolean(gattServer?.connected),
    service: BLE_UUID.UART_SERVICE,
    tx: BLE_UUID.TX_CHAR,
    rx: BLE_UUID.RX_CHAR,
  });

  return bleDevice.name ?? "Unbekanntes Gerät";
}

export function bleDisconnect() {
  if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  }
  _cleanupState();
}

export function sendPacket(packet, encrypt = false) {
  let data = packet;
  if (encrypt && ninebotCrypto && ninebotCrypto._key) {
    data = ninebotCrypto.encrypt(packet);
  }
  _diagnostic("BLE TX", { encrypted: Boolean(encrypt), hex: _hex(data) });
  sendQueue.push(data);
  if (!isSending) _processQueue();
}

export async function sendRaw(bytes, times = 3) {
  for (let i = 0; i < times; i++) {
    await txChar.writeValue(bytes);
    await _delay(TIMING.BETWEEN_WRITES_MS);
  }
}

export function getCrypto() {
  return ninebotCrypto;
}

async function _processQueue() {
  if (!txChar || !isConnected) {
    isSending = false;
    sendQueue.length = 0;
    return;
  }
  isSending = true;
  while (sendQueue.length > 0) {
    const pkt = sendQueue.shift();
    const chunks = splitPacket(pkt);
    for (const chunk of chunks) {
      try {
        await txChar.writeValue(chunk);
      } catch (e) {
        _diagnostic("BLE write error", { message: e?.message ?? String(e) });
        console.error("BLE write error:", e);
      }
      await _delay(TIMING.CHUNK_DELAY_MS);
    }
    await _delay(TIMING.QUEUE_DELAY_MS);
  }
  isSending = false;
}

function _onDataReceived(event) {
  const value = event?.target?.value;
  if (!value) {
    _diagnostic("BLE RX empty event");
    return;
  }

  // DataView can be a slice of a larger ArrayBuffer. Respect its offset/length.
  const raw = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  _diagnostic("BLE RX", { hex: _hex(raw), length: raw.length });

  let chunk = raw;
  if (ninebotCrypto && ninebotCrypto._key) {
    chunk = ninebotCrypto.decrypt(raw);
  }

  processIncomingChunk(chunk, _handleCompletePacket);
}

function _handleCompletePacket(packet) {
  _diagnostic("Valid protocol packet", {
    src: packet[3],
    dst: packet[4],
    cmd: `0x${packet[5].toString(16).padStart(2, "0")}`,
    arg: `0x${packet[6].toString(16).padStart(2, "0")}`,
    length: packet.length,
    hex: _hex(packet),
  });

  if (typeof window._ninebotPacketHook === "function") {
    window._ninebotPacketHook(packet);
  }
}

function _diagnostic(message, details = {}) {
  const entry = { time: new Date().toISOString(), message, ...details };
  console.info("[Ninebot diagnostic]", entry);
  if (
    typeof window !== "undefined" &&
    typeof window._ninebotDiagnosticHook === "function"
  ) {
    window._ninebotDiagnosticHook(entry);
  }
}

function _hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join(" ")
    .toUpperCase();
}

function _handleDisconnect() {
  _diagnostic("BLE disconnected");
  _cleanupState();
  if (typeof onDisconnectCallback === "function") {
    onDisconnectCallback();
  }
}

function _cleanupState() {
  isConnected = false;
  gattServer = null;
  txChar = null;
  rxChar = null;
  isSending = false;
  sendQueue.length = 0;
  resetReceiveBuffer();
  clearResponseWaiters();
  if (ninebotCrypto) ninebotCrypto.reset();
}

function _delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
