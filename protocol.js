export function toHex(data) {
  return Array.from(data)
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join(" ")
    .toUpperCase();
}

export function toBytes(data) {
  return new Uint8Array(data);
}

export function describePacket(data) {
  return {
    length: data.length,
    hex: toHex(data)
  };
}
