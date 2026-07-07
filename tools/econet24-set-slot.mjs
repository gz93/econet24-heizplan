import fs from "node:fs/promises";
import path from "node:path";
import { connectEconet } from "./econet24-client.mjs";
import { decodeDayRanges, flattenSchedule, setRange } from "./econet24-schedule.mjs";

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || !process.argv[index + 1]) throw new Error(`Missing ${name}`);
  return process.argv[index + 1];
}

const config = JSON.parse(await fs.readFile(path.resolve("config/econet24.json"), "utf8"));
config.uid = process.env.ECONET24_UID || config.uid;
const dayIndex = Number(argument("--day"));
const from = argument("--from");
const to = argument("--to");
const active = argument("--active") === "true";
const replaceDay = process.argv.includes("--replace-day");
const deviceIndex = process.argv.indexOf("--device");
const scheduleDevice = deviceIndex >= 0 ? process.argv[deviceIndex + 1] : config.scheduleDevice;
if (!/^mixer[1-5]TZ$/.test(scheduleDevice)) throw new Error(`Invalid schedule device: ${scheduleDevice}`);

if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 6) {
  throw new Error(`Invalid day index: ${dayIndex}`);
}

const client = await connectEconet(config);
try {
  const beforePayload = await client.getSchedule();
  const rows = beforePayload?.schedules?.[config.scheduleType]?.[scheduleDevice];
  if (!Array.isArray(rows) || rows.length !== 8) throw new Error("Unexpected schedule response");

  const dayRows = rows.slice(0, 7).map((row) => [...row]);
  const settingsRow = [...rows[7]];
  const oldDayBytes = [...dayRows[dayIndex]];
  const baseDayBytes = replaceDay ? [0, 0, 0, 0, 0, 0] : oldDayBytes;
  const newDayBytes = setRange(baseDayBytes, from, to, active);

  if (oldDayBytes.every((value, index) => value === newDayBytes[index])) {
    console.log(JSON.stringify({ result: "UNCHANGED", dayIndex, ranges: decodeDayRanges(oldDayBytes) }, null, 2));
    process.exitCode = 0;
  } else {
    dayRows[dayIndex] = newDayBytes;
    const saveResponse = await client.saveSchedule({
      scheduleType: config.scheduleType,
      dayIndex,
      values: flattenSchedule(dayRows, settingsRow),
      scheduleDevice
    });
    if (saveResponse?.result !== "OK") throw new Error(`Save failed: ${JSON.stringify(saveResponse)}`);

    const afterPayload = await client.getSchedule();
    const confirmed = afterPayload?.schedules?.[config.scheduleType]?.[scheduleDevice]?.[dayIndex];
    const verified = Array.isArray(confirmed) && newDayBytes.every((value, index) => value === confirmed[index]);
    console.log(JSON.stringify({
      result: saveResponse.result,
      verified,
      scheduleDevice,
      dayIndex,
      oldDayBytes,
      newDayBytes,
      before: decodeDayRanges(oldDayBytes),
      after: Array.isArray(confirmed) ? decodeDayRanges(confirmed) : null
    }, null, 2));
    if (!verified) process.exitCode = 2;
  }
} finally {
  client.close();
}
