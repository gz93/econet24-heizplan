export const SLOTS_PER_DAY = 48;
export const BYTES_PER_DAY = 6;
export const DAY_COUNT = 7;

export function timeToSlot(time) {
  const [hourText, minuteText] = time.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) {
    throw new Error(`Invalid time: ${time}`);
  }
  if (hour < 0 || hour > 23 || (minute !== 0 && minute !== 30)) {
    throw new Error(`Time must be on a 30-minute boundary: ${time}`);
  }
  return hour * 2 + (minute === 30 ? 1 : 0);
}

export function slotToTime(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot > SLOTS_PER_DAY) {
    throw new Error(`Invalid slot: ${slot}`);
  }
  const hour = Math.floor(slot / 2);
  const minute = slot % 2 === 0 ? "00" : "30";
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

export function dayBytesToBits(bytes) {
  if (!Array.isArray(bytes) || bytes.length !== BYTES_PER_DAY) {
    throw new Error(`Expected ${BYTES_PER_DAY} bytes for one day`);
  }
  return bytes.flatMap((byte) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
      throw new Error(`Invalid schedule byte: ${byte}`);
    }
    return Array.from({ length: 8 }, (_, index) => (byte >> (7 - index)) & 1);
  });
}

export function bitsToDayBytes(bits) {
  if (!Array.isArray(bits) || bits.length !== SLOTS_PER_DAY) {
    throw new Error(`Expected ${SLOTS_PER_DAY} bits for one day`);
  }
  const bytes = [];
  for (let byteIndex = 0; byteIndex < BYTES_PER_DAY; byteIndex += 1) {
    let byte = 0;
    for (let bitIndex = 0; bitIndex < 8; bitIndex += 1) {
      const bit = bits[byteIndex * 8 + bitIndex];
      if (bit !== 0 && bit !== 1) throw new Error(`Invalid bit: ${bit}`);
      byte |= bit << (7 - bitIndex);
    }
    bytes.push(byte);
  }
  return bytes;
}

export function setSlot(dayBytes, slot, active) {
  const bits = dayBytesToBits(dayBytes);
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS_PER_DAY) {
    throw new Error(`Invalid slot: ${slot}`);
  }
  bits[slot] = active ? 1 : 0;
  return bitsToDayBytes(bits);
}

export function setRange(dayBytes, fromTime, toTime, active) {
  const from = timeToSlot(fromTime);
  const to = timeToSlot(toTime);
  if (to <= from) throw new Error(`Range must end after it starts: ${fromTime}-${toTime}`);
  let next = dayBytes;
  for (let slot = from; slot < to; slot += 1) {
    next = setSlot(next, slot, active);
  }
  return next;
}

export function decodeDayRanges(dayBytes) {
  const bits = dayBytesToBits(dayBytes);
  const ranges = [];
  let start = null;
  for (let slot = 0; slot <= SLOTS_PER_DAY; slot += 1) {
    const active = slot < SLOTS_PER_DAY ? bits[slot] === 1 : false;
    if (active && start === null) start = slot;
    if (!active && start !== null) {
      ranges.push(`${slotToTime(start)}-${slotToTime(slot)}`);
      start = null;
    }
  }
  return ranges;
}

export function flattenSchedule(dayRows, settingsRow) {
  if (!Array.isArray(dayRows) || dayRows.length !== DAY_COUNT) {
    throw new Error(`Expected ${DAY_COUNT} day rows`);
  }
  return [...dayRows.flat(), ...settingsRow].join(",");
}

export function rangesToDayBytes(ranges) {
  if (!Array.isArray(ranges)) throw new Error("Ranges must be an array");
  let bytes = [0, 0, 0, 0, 0, 0];
  const normalized = ranges.map((range) => {
    if (!range || typeof range.from !== "string" || typeof range.to !== "string") {
      throw new Error("Each range needs from and to times");
    }
    const fromSlot = timeToSlot(range.from);
    const toSlot = timeToSlot(range.to);
    if (toSlot <= fromSlot) throw new Error(`${range.from}-${range.to} is not a valid interval`);
    return { from: range.from, to: range.to, fromSlot, toSlot };
  }).sort((a, b) => a.fromSlot - b.fromSlot);

  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index].fromSlot < normalized[index - 1].toSlot) {
      throw new Error("Time intervals must not overlap");
    }
  }
  for (const range of normalized) bytes = setRange(bytes, range.from, range.to, true);
  return bytes;
}
