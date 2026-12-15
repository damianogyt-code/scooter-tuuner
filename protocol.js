// ============================================================
// protocol.js – Ninebot BLE Protocol
// Packet building, checksum, splitting, reassembly, parsing
// ============================================================

export function calcChecksum(inner) {
  let sum = 0;
  for (const b of inner) sum += b;
  const cs = 0xFFFF ^ (sum & 0xFFFF);
  return [cs & 0xFF, (cs >> 8) & 0xFF];
}

export function buildPacket(srcAddr, dstAddr, cmd, arg, payload = []) {
  const inner = [srcAddr, dstAddr, cmd, arg, ...payload];
  const [csLow, csHigh] = calcChecksum(inner);
  return new Uint8Array([
    0x5A, 0xA5, payload.length, ...inner, csLow, csHigh
  ]);
}

const BLE_MTU = 20;

export function splitPacket(packet) {
  const chunks = [];
  for (let i = 0; i < packet.length; i += BLE_MTU) {
    chunks.push(packet.slice(i, i + BLE_MTU));
  }
  return chunks;
}

let receiveBuffer = new Uint8Array(0);
const packetHandlers = new Map();

export function processIncomingChunk(chunk, onPacket) {
  const merged = new Uint8Array(
    receiveBuffer.length + chunk.length
  );

  merged.set(receiveBuffer);
  merged.set(chunk, receiveBuffer.length);
  receiveBuffer = merged;

  while (receiveBuffer.length >= 4) {
    if (
      receiveBuffer[0] !== 0x5A ||
      receiveBuffer[1] !== 0xA5
    ) {
      receiveBuffer = receiveBuffer.slice(1);
      continue;
    }

    const payloadLen = receiveBuffer[2];
    const totalLen = 2 + 1 + 4 + payloadLen + 2;

    if (receiveBuffer.length < totalLen) break;

    const fullPacket = receiveBuffer.slice(0, totalLen);
    receiveBuffer = receiveBuffer.slice(totalLen);

    if (isValidPacket(fullPacket)) {
      onPacket(fullPacket);
      dispatchPacket(fullPacket);
    }
  }
}

export function resetReceiveBuffer() {
  receiveBuffer = new Uint8Array(0);
}

export function isValidPacket(packet) {
  if (packet.length < 7) return false;

  if (
    packet[0] !== 0x5A ||
    packet[1] !== 0xA5
  ) return false;

  const payloadLen = packet[2];
  const expectedLen = 2 + 1 + 4 + payloadLen + 2;

  if (packet.length < expectedLen) return false;

  const innerEnd = 3 + 4 + payloadLen;
  const inner = packet.slice(3, innerEnd);
  const [csLow, csHigh] = calcChecksum(Array.from(inner));

  return (
    packet[innerEnd] === csLow &&
    packet[innerEnd + 1] === csHigh
  );
}

export function waitForResponse(expectedCmd) {
  return new Promise((resolve) => {
    packetHandlers.set(expectedCmd, resolve);
  });
}

function dispatchPacket(packet) {
  const cmd = packet[5];

  if (packetHandlers.has(cmd)) {
    const resolve = packetHandlers.get(cmd);
    packetHandlers.delete(cmd);
    resolve(packet);
  }
}

export function clearResponseWaiters() {
  packetHandlers.clear();
}

export function withTimeout(promise, ms, errorMsg) {
  const timeout = new Promise((_, reject) =>
    setTimeout(
      () => reject(new Error(errorMsg)),
      ms
    )
  );

  return Promise.race([promise, timeout]);
}

export function parsePacket(packet) {
  const payloadLen = packet[2];

  return {
    srcAddr: packet[3],
    dstAddr: packet[4],
    cmd: packet[5],
    arg: packet[6],
    payload: packet.slice(7, 7 + payloadLen),
  };
}

export function readUint16LE(payload, offset = 0) {
  return (
    payload[offset] |
    (payload[offset + 1] << 8)
  );
}

export function readUint32LE(payload, offset = 0) {
  return (
    payload[offset] |
    (payload[offset + 1] << 8) |
    (payload[offset + 2] << 16) |
    (payload[offset + 3] << 24)
  ) >>> 0;
}
