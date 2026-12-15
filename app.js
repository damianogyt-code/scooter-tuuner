import {
  connectScooter,
  disconnectScooter,
  onLog,
  onStatus
} from "./ble.js";

const logBox = document.getElementById("log");
const statusBox = document.getElementById("status");

function log(message) {
  const time = new Date().toLocaleTimeString();
  logBox.textContent += `[${time}] ${message}\n`;
  logBox.scrollTop = logBox.scrollHeight;
}

onLog(log);

onStatus(status => {
  statusBox.textContent = "Status: " + status;
});

document.getElementById("connect").addEventListener("click", async () => {
  try {
    await connectScooter();
  } catch (error) {
    log("BŁĄD: " + error.message);
  }
});

document.getElementById("disconnect").addEventListener("click", () => {
  disconnectScooter();
});

document.getElementById("clear").addEventListener("click", () => {
  logBox.textContent = "";
});
