"use strict";

// Return one top-level JSON object property's raw value slice without parsing
// sibling values. This lets passive readers skip message content byte-for-byte
// and materialize only routing metadata plus token counters.
function findDshJsonProperty(raw, wantedKey) {
  const text = String(raw || "");
  const skipWhitespace = (index) => {
    while (index < text.length && /\s/.test(text[index])) index += 1;

    return index;
  };
  const stringEnd = (start) => {
    if (text[start] !== '"') return -1;
    for (let index = start + 1; index < text.length; index++) {
      if (text[index] === "\\") {
        index += 1;
      } else if (text[index] === '"') {
        return index + 1;
      }
    }

    return -1;
  };
  const valueEnd = (start) => {
    const first = text[start];
    if (first === '"') return stringEnd(start);
    if (first === "{" || first === "[") {
      const stack = [first === "{" ? "}" : "]"];
      let inString = false;
      for (let index = start + 1; index < text.length; index++) {
        const char = text[index];
        if (inString) {
          if (char === "\\") index += 1;
          else if (char === '"') inString = false;
          continue;
        }
        if (char === '"') {
          inString = true;
        } else if (char === "{") {
          stack.push("}");
        } else if (char === "[") {
          stack.push("]");
        } else if (char === stack.at(-1)) {
          stack.pop();
          if (stack.length === 0) return index + 1;
        }
      }

      return -1;
    }
    let index = start;
    while (index < text.length && !/[\s,}\]]/.test(text[index])) index += 1;

    return index > start ? index : -1;
  };

  let index = skipWhitespace(0);
  if (text[index] !== "{") return null;
  index += 1;
  while (index < text.length) {
    index = skipWhitespace(index);
    if (text[index] === "}") return null;
    const keyStart = index;
    const keyEnd = stringEnd(keyStart);
    if (keyEnd < 0) return null;
    let key;
    try {
      key = JSON.parse(text.slice(keyStart, keyEnd));
    } catch {
      return null;
    }
    index = skipWhitespace(keyEnd);
    if (text[index] !== ":") return null;
    index = skipWhitespace(index + 1);
    const start = index;
    const end = valueEnd(start);
    if (end < 0) return null;
    if (key === wantedKey) return text.slice(start, end);
    index = skipWhitespace(end);
    if (text[index] === ",") {
      index += 1;
      continue;
    }

    return null;
  }

  return null;
}

function parseDshJsonString(raw) {
  if (typeof raw !== "string" || raw[0] !== '"') return null;
  try {
    const value = JSON.parse(raw);

    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

function parseDshJsonNumber(raw) {
  if (typeof raw !== "string") return NaN;
  const value = Number(raw);

  return Number.isFinite(value) ? value : NaN;
}

function parseDshUsageSlice(raw) {
  if (typeof raw !== "string") return null;

  return {
    inputTokens: parseDshJsonNumber(findDshJsonProperty(raw, "inputTokens")),
    outputTokens: parseDshJsonNumber(findDshJsonProperty(raw, "outputTokens")),
    cacheReadTokens: parseDshJsonNumber(
      findDshJsonProperty(raw, "cacheReadTokens"),
    ),
    cacheWriteTokens: parseDshJsonNumber(
      findDshJsonProperty(raw, "cacheWriteTokens"),
    ),
    reasoningTokens: parseDshJsonNumber(
      findDshJsonProperty(raw, "reasoningTokens"),
    ),
  };
}

module.exports = {
  findDshJsonProperty,
  parseDshJsonString,
  parseDshJsonNumber,
  parseDshUsageSlice,
};
