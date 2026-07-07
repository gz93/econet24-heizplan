import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectEconet } from "../tools/econet24-client.mjs";
import {
  decodeDayRanges,
  flattenSchedule,
  rangesToDayBytes
} from "../tools/econet24-schedule.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(await fs.readFile(path.join(root, "config", "econet24.json"), "utf8"));
config.uid = process.env.ECONET24_UID || config.uid;
const devices = {
  mixer1TZ: {
    id: "mixer1TZ",
    label: "Mischer 1",
    actualField: "mixerTemp1",
    targetField: "mixerSetTemp1",
    pumpField: "mixerPumpWorks1"
  },
  mixer2TZ: {
    id: "mixer2TZ",
    label: "Mischer 2",
    actualField: "mixerTemp2",
    targetField: "mixerSetTemp2",
    pumpField: "mixerPumpWorks2"
  }
};

const pending = new Map();
const dayNames = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

function scheduleRows(payload, deviceId) {
  const rows = payload?.schedules?.[config.scheduleType]?.[deviceId];
  if (!Array.isArray(rows) || rows.length !== 8) throw new Error(`Ungültiger Zeitplan für ${deviceId}`);
  return rows;
}

function sameBytes(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

function transactionKey(deviceId, dayIndex) {
  return `${deviceId}:${dayIndex}`;
}

function publicTransaction(transaction) {
  if (!transaction) return null;
  return {
    id: transaction.id,
    deviceId: transaction.deviceId,
    dayIndex: transaction.dayIndex,
    status: transaction.status,
    createdAt: transaction.createdAt,
    confirmedAt: transaction.confirmedAt || null,
    message: transaction.message || null
  };
}

async function readSource() {
  const client = await connectEconet(config);
  try {
    const [schedule, params] = await Promise.all([client.getSchedule(), client.getDeviceParams()]);
    return { schedule, params };
  } finally {
    client.close();
  }
}

export async function getDashboard() {
  const { schedule, params } = await readSource();
  return {
    fetchedAt: new Date().toISOString(),
    days: dayNames,
    devices: Object.values(devices).map((device) => {
      const rows = scheduleRows(schedule, device.id);
      const week = rows.slice(0, 7).map((bytes, dayIndex) => {
        const transaction = pending.get(transactionKey(device.id, dayIndex));
        const visibleBytes = transaction?.status === "pending" ? transaction.expectedBytes : bytes;
        return {
          dayIndex,
          intervals: decodeDayRanges(visibleBytes).map((range) => {
            const [from, to] = range.split("-");
            return { from, to };
          }),
          transaction: publicTransaction(transaction)
        };
      });
      return {
        id: device.id,
        label: device.label,
        actualTemperature: params?.curr?.[device.actualField] ?? null,
        targetTemperature: params?.curr?.[device.targetField] ?? null,
        pumpActive: params?.curr?.[device.pumpField] ?? null,
        week
      };
    })
  };
}

async function confirmTransaction(transaction) {
  const delays = [2500, 5000, 8000, 15000];
  for (const delay of delays) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const client = await connectEconet(config);
      let current;
      try {
        current = await client.getSchedule();
      } finally {
        client.close();
      }
      const bytes = scheduleRows(current, transaction.deviceId)[transaction.dayIndex];
      if (sameBytes(bytes, transaction.expectedBytes)) {
        transaction.status = "confirmed";
        transaction.confirmedAt = new Date().toISOString();
        return;
      }
    } catch (error) {
      transaction.message = error.message;
    }
  }
  transaction.status = "unconfirmed";
  transaction.message = "ecoNET24 hat den neuen Plan noch nicht bestätigt.";
}

export async function saveDay(deviceId, dayIndex, intervals) {
  if (!devices[deviceId]) throw new Error("Unbekannter Mischer");
  if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 6) throw new Error("Ungültiger Wochentag");
  const expectedBytes = rangesToDayBytes(intervals);
  const client = await connectEconet(config);
  let saveResponse;
  try {
    const schedule = await client.getSchedule();
    const rows = scheduleRows(schedule, deviceId);
    const dayRows = rows.slice(0, 7).map((row) => [...row]);
    dayRows[dayIndex] = expectedBytes;
    saveResponse = await client.saveSchedule({
      scheduleType: config.scheduleType,
      dayIndex,
      values: flattenSchedule(dayRows, [...rows[7]]),
      scheduleDevice: deviceId
    });
  } finally {
    client.close();
  }
  if (saveResponse?.result !== "OK") throw new Error(`Speichern fehlgeschlagen: ${JSON.stringify(saveResponse)}`);

  const transaction = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    deviceId,
    dayIndex,
    expectedBytes,
    status: "pending",
    createdAt: new Date().toISOString()
  };
  pending.set(transactionKey(deviceId, dayIndex), transaction);
  confirmTransaction(transaction);
  return publicTransaction(transaction);
}

export function getTransaction(id) {
  const transaction = [...pending.values()].find((item) => item.id === id);
  return publicTransaction(transaction);
}
