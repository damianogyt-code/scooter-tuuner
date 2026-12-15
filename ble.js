import { UUIDS } from "./registers.js";

let device = null;
let server = null;

const logListeners = [];
const statusListeners = [];

function log(message) {
  logListeners.forEach(fn => fn(message));
}

function status(value) {
  statusListeners.forEach(fn => fn(value));
}

export function onLog(callback) {
  logListeners.push(callback);
}

export function onStatus(callback) {
  statusListeners.push(callback);
}

function formatUUID(uuid) {
  return String(uuid).toLowerCase();
}

function describeProperties(p) {
  const result = [];

  if (p.read) result.push("READ");
  if (p.write) result.push("WRITE");
  if (p.writeWithoutResponse) result.push("WRITE_NO_RESPONSE");
  if (p.notify) result.push("NOTIFY");
  if (p.indicate) result.push("INDICATE");

  return result.join(", ") || "BRAK";
}

export async function connectScooter() {
  if (!navigator.bluetooth) {
    throw new Error("Przeglądarka nie obsługuje Web Bluetooth.");
  }

  if (device?.gatt?.connected) {
    log("Urządzenie jest już połączone.");
    return;
  }

  log("Otwieram wybór urządzenia Bluetooth...");

  device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: UUIDS.SERVICES
  });

  log("Wybrane urządzenie: " + (device.name || "bez nazwy"));
  log("ID urządzenia: " + device.id);

  device.addEventListener("gattserverdisconnected", () => {
    server = null;
    status("rozłączono");
    log("Połączenie GATT zostało przerwane.");
  });

  log("Łączę GATT...");

  server = await device.gatt.connect();

  status("połączono: " + (device.name || device.id));
  log("Połączono z GATT.");

  const services = await server.getPrimaryServices();

  log("Liczba usług: " + services.length);

  for (const service of services) {
    log("");
    log("USŁUGA: " + formatUUID(service.uuid));

    const characteristics = await service.getCharacteristics();

    for (const characteristic of characteristics) {
      log(
        "  CHAR: " +
        formatUUID(characteristic.uuid) +
        " [" +
        describeProperties(characteristic.properties) +
        "]"
      );

      if (
        characteristic.properties.notify ||
        characteristic.properties.indicate
      ) {
        try {
          await characteristic.startNotifications();

          characteristic.addEventListener(
            "characteristicvaluechanged",
            event => {
              const value = event.target.value;
              const bytes = [];

              for (let i = 0; i < value.byteLength; i++) {
                bytes.push(
                  value.getUint8(i).toString(16).padStart(2, "0")
                );
              }

              log(
                "RX " +
                formatUUID(characteristic.uuid) +
                ": " +
                bytes.join(" ").toUpperCase()
              );
            }
          );

          log("  Nasłuch powiadomień uruchomiony.");
        } catch (error) {
          log("  Błąd powiadomień: " + error.message);
        }
      }
    }
  }

  log("");
  log("Diagnostyka zakończona.");
}

export function disconnectScooter() {
  if (device?.gatt?.connected) {
    device.gatt.disconnect();
  }

  server = null;
  status("rozłączono");
  log("Rozłączono.");
}

export function isConnected() {
  return Boolean(device?.gatt?.connected);
}
