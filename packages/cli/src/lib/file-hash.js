"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const { Transform } = require("node:stream");

function createHashedReadStream(filePath) {
  const hash = crypto.createHash("sha256");
  const input = fs.createReadStream(filePath);
  const stream = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  input.on("error", (error) => stream.destroy(error));
  stream.on("close", () => input.destroy());
  input.pipe(stream);
  return {
    stream,
    digest: () => hash.digest("hex"),
  };
}

async function hashFileWithPrefix(filePath, prefixBytes = 0) {
  const prefixHash = crypto.createHash("sha256");
  const fullHash = crypto.createHash("sha256");
  let remaining = Math.max(0, Number(prefixBytes) || 0);
  for await (const chunk of fs.createReadStream(filePath)) {
    fullHash.update(chunk);
    if (remaining <= 0) continue;
    const take = Math.min(remaining, chunk.length);
    prefixHash.update(chunk.subarray(0, take));
    remaining -= take;
  }
  return {
    prefixHash: prefixHash.digest("hex"),
    fullHash: fullHash.digest("hex"),
  };
}

module.exports = {
  createHashedReadStream,
  hashFileWithPrefix,
};
