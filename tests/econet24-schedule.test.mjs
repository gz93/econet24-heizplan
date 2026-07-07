import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeDayRanges,
  flattenSchedule,
  rangesToDayBytes,
  setRange,
  timeToSlot
} from "../tools/econet24-schedule.mjs";

test("decodes the captured Friday schedule", () => {
  assert.deepEqual(decodeDayRanges([0, 15, 240, 0, 7, 240]), ["06:00-10:00", "18:30-22:00"]);
});

test("converts multiple UI intervals into one day", () => {
  const bytes = rangesToDayBytes([
    { from: "06:00", to: "08:30" },
    { from: "12:00", to: "12:30" },
    { from: "18:00", to: "18:30" }
  ]);
  assert.deepEqual(decodeDayRanges(bytes), ["06:00-08:30", "12:00-12:30", "18:00-18:30"]);
});

test("rejects overlapping UI intervals", () => {
  assert.throws(() => rangesToDayBytes([
    { from: "06:00", to: "08:30" },
    { from: "08:00", to: "09:00" }
  ]), /must not overlap/);
});

test("sets only the 12:00-12:30 bit", () => {
  assert.deepEqual(setRange([0, 15, 224, 0, 7, 240], "12:00", "12:30", true), [0, 15, 224, 128, 7, 240]);
  assert.equal(timeToSlot("12:00"), 24);
});

test("flattens seven days and settings into 46 bytes", () => {
  const values = flattenSchedule(Array.from({ length: 7 }, () => [0, 0, 0, 0, 0, 0]), [1, 17, 0, 20]);
  assert.equal(values.split(",").length, 46);
});
