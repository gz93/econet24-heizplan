import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectEconet } from "./econet24-client.mjs";
import {
  dayBytesToBits,
  decodeDayRanges,
  flattenSchedule,
  setRange,
  timeToSlot
} from "./econet24-schedule.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const live = args.has("--live");
const force = args.has("--force");
const daemon = args.has("--daemon");
const configPath = process.env.ECONET24_CONFIG || path.join(root, "config", "econet24.json");
const statePath = path.join(root, "state", "econet24-rule-state.json");
const logPath = path.join(root, "logs", "econet24-rule.jsonl");

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function minuteOfDay(date) {
  return date.getHours() * 60 + date.getMinutes();
}

function timeMinute(time) {
  return timeToSlot(time) * 30;
}

export function determinePhase(now, config, state) {
  const today = localDateKey(now);
  const currentMinute = minuteOfDay(now);
  const startMinute = timeMinute(config.startTime);
  const endMinute = timeMinute(config.endTime);

  if (state?.date === today && state.phase === "active" && currentMinute >= endMinute) {
    return "cleanup";
  }
  if (force) return "decision";
  if (state?.date === today) return "idle";
  if (currentMinute >= startMinute && currentMinute < startMinute + config.decisionWindowMinutes) {
    return "decision";
  }
  return "idle";
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeState(state) {
  await fs.mkdir(path.dirname(statePath), { recursive: true });
  await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

async function log(event, details = {}) {
  const entry = { time: new Date().toISOString(), mode: live ? "live" : "dry-run", event, ...details };
  await fs.mkdir(path.dirname(logPath), { recursive: true });
  await fs.appendFile(logPath, `${JSON.stringify(entry)}\n`, "utf8");
  console.log(JSON.stringify(entry, null, 2));
}

function extractSchedule(payload, config) {
  const rows = payload?.schedules?.[config.scheduleType]?.[config.scheduleDevice];
  if (!Array.isArray(rows) || rows.length !== 8) {
    throw new Error(`Schedule ${config.scheduleType}.${config.scheduleDevice} has an unexpected shape`);
  }
  const dayRows = rows.slice(0, 7).map((row) => [...row]);
  const settingsRow = [...rows[7]];
  dayRows.forEach((row) => dayBytesToBits(row));
  if (settingsRow.length !== 4) throw new Error("Expected a 4-byte schedule settings row");
  return { dayRows, settingsRow };
}

function rangeSlots(config) {
  const from = timeToSlot(config.startTime);
  const to = timeToSlot(config.endTime);
  return Array.from({ length: to - from }, (_, index) => from + index);
}

async function runDecision(client, config, now) {
  const [params, schedulePayload] = await Promise.all([
    client.getDeviceParams(),
    client.getSchedule()
  ]);
  const actual = params?.curr?.[config.actualTemperatureField];
  const target = params?.curr?.[config.targetTemperatureField];
  if (!Number.isFinite(actual) || !Number.isFinite(target)) {
    throw new Error(`Temperature fields are missing or invalid: actual=${actual}, target=${target}`);
  }

  const dayIndex = now.getDay();
  const { dayRows, settingsRow } = extractSchedule(schedulePayload, config);
  const oldDayBytes = dayRows[dayIndex];
  const oldBits = dayBytesToBits(oldDayBytes);
  const slots = rangeSlots(config);
  const insertedSlots = slots.filter((slot) => oldBits[slot] === 0);
  const conditionMet = actual <= target - config.thresholdCelsius;

  if (!conditionMet) {
    const state = { date: localDateKey(now), phase: "skipped", reason: "temperature", actual, target };
    await log("condition-not-met", { actual, target, threshold: config.thresholdCelsius, dayIndex });
    if (live) await writeState(state);
    return;
  }

  if (insertedSlots.length === 0) {
    const state = { date: localDateKey(now), phase: "skipped", reason: "already-active", actual, target };
    await log("already-active", { actual, target, dayIndex, ranges: decodeDayRanges(oldDayBytes) });
    if (live) await writeState(state);
    return;
  }

  const newDayBytes = setRange(oldDayBytes, config.startTime, config.endTime, true);
  dayRows[dayIndex] = newDayBytes;
  const values = flattenSchedule(dayRows, settingsRow);
  await log("would-enable", {
    actual,
    target,
    threshold: config.thresholdCelsius,
    dayIndex,
    insertedSlots,
    oldDayBytes,
    newDayBytes,
    oldRanges: decodeDayRanges(oldDayBytes),
    newRanges: decodeDayRanges(newDayBytes)
  });

  if (!live) return;
  const response = await client.saveSchedule({
    scheduleType: config.scheduleType,
    dayIndex,
    values,
    scheduleDevice: config.scheduleDevice
  });
  if (response?.result !== "OK") throw new Error(`Schedule save failed: ${JSON.stringify(response)}`);
  await writeState({
    date: localDateKey(now),
    phase: "active",
    dayIndex,
    insertedSlots,
    enabledAt: new Date().toISOString()
  });
  await log("enabled", { dayIndex, insertedSlots, response });
}

async function runCleanup(client, config, state) {
  const schedulePayload = await client.getSchedule();
  const { dayRows, settingsRow } = extractSchedule(schedulePayload, config);
  const oldDayBytes = dayRows[state.dayIndex];
  let newDayBytes = oldDayBytes;
  for (const slot of state.insertedSlots) {
    const hour = Math.floor(slot / 2);
    const from = `${String(hour).padStart(2, "0")}:${slot % 2 === 0 ? "00" : "30"}`;
    const next = slot + 1;
    const nextHour = Math.floor(next / 2);
    const to = `${String(nextHour).padStart(2, "0")}:${next % 2 === 0 ? "00" : "30"}`;
    newDayBytes = setRange(newDayBytes, from, to, false);
  }

  dayRows[state.dayIndex] = newDayBytes;
  await log("would-disable", {
    dayIndex: state.dayIndex,
    insertedSlots: state.insertedSlots,
    oldDayBytes,
    newDayBytes
  });
  if (!live) return;

  const response = await client.saveSchedule({
    scheduleType: config.scheduleType,
    dayIndex: state.dayIndex,
    values: flattenSchedule(dayRows, settingsRow),
    scheduleDevice: config.scheduleDevice
  });
  if (response?.result !== "OK") throw new Error(`Schedule cleanup failed: ${JSON.stringify(response)}`);
  await writeState({ ...state, phase: "cleaned", cleanedAt: new Date().toISOString() });
  await log("disabled", { dayIndex: state.dayIndex, insertedSlots: state.insertedSlots, response });
}

async function tick(config) {
  const now = new Date();
  const state = await readJson(statePath, null);
  const phase = determinePhase(now, config, state);
  if (phase === "idle") {
    if (!daemon) await log("idle", { localTime: now.toString() });
    return;
  }

  const client = await connectEconet(config);
  try {
    if (phase === "decision") await runDecision(client, config, now);
    else await runCleanup(client, config, state);
  } finally {
    client.close();
  }
}

async function main() {
  const config = await readJson(configPath, null);
  if (!config) throw new Error(`Config not found: ${configPath}`);
  config.uid = process.env.ECONET24_UID || config.uid;
  await log("started", { daemon, force, configPath });
  await tick(config);
  if (!daemon) return;
  setInterval(() => tick(config).catch((error) => log("error", { message: error.message })), config.pollSeconds * 1000);
}

main().catch(async (error) => {
  await log("fatal", { message: error.message });
  process.exit(1);
});
