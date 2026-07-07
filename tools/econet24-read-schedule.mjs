import fs from "node:fs/promises";
import path from "node:path";
import { connectEconet } from "./econet24-client.mjs";
import { decodeDayRanges } from "./econet24-schedule.mjs";

const config = JSON.parse(await fs.readFile(path.resolve("config/econet24.json"), "utf8"));
config.uid = process.env.ECONET24_UID || config.uid;
const dayIndex = Number(process.argv[process.argv.indexOf("--day") + 1]);
if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 6) throw new Error("Invalid --day");
const deviceIndex = process.argv.indexOf("--device");
const scheduleDevice = deviceIndex >= 0 ? process.argv[deviceIndex + 1] : config.scheduleDevice;
if (!/^mixer[1-5]TZ$/.test(scheduleDevice)) throw new Error(`Invalid schedule device: ${scheduleDevice}`);

const client = await connectEconet(config);
try {
  const payload = await client.getSchedule();
  const bytes = payload?.schedules?.[config.scheduleType]?.[scheduleDevice]?.[dayIndex];
  if (!Array.isArray(bytes)) throw new Error("Unexpected schedule response");
  console.log(JSON.stringify({ scheduleDevice, dayIndex, bytes, ranges: decodeDayRanges(bytes) }, null, 2));
} finally {
  client.close();
}
