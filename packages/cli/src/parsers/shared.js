"use strict";

function safeIsoString(ms) {
  const date = new Date(ms);

  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function toUtcHalfHourStart(ts) {
  const dt = new Date(ts);
  if (!Number.isFinite(dt.getTime())) return null;
  const minutes = dt.getUTCMinutes();
  const halfMinute = minutes >= 30 ? 30 : 0;
  const bucketStart = new Date(
    Date.UTC(
      dt.getUTCFullYear(),
      dt.getUTCMonth(),
      dt.getUTCDate(),
      dt.getUTCHours(),
      halfMinute,
      0,
      0,
      0,
    ),
  );

  return bucketStart.toISOString();
}

function toNonNegativeInt(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;

  return Math.floor(number);
}

function toNonNegativeNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;

  return number;
}

module.exports = {
  safeIsoString,
  toUtcHalfHourStart,
  toNonNegativeInt,
  toNonNegativeNumber,
};
