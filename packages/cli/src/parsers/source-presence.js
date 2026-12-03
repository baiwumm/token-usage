"use strict";

const fs = require("node:fs");

function isMissingPathError(error) {
  return error?.code === "ENOENT" || error?.code === "ENOTDIR";
}

function pathExists(candidate) {
  if (typeof candidate !== "string" || !candidate) return false;
  try {
    fs.statSync(candidate);

    return true;
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw error;
  }
}

function existingPaths(candidates) {
  return (Array.isArray(candidates) ? candidates : []).filter(pathExists);
}

module.exports = {
  existingPaths,
  pathExists,
};
