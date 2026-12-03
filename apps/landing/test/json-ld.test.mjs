import assert from "node:assert/strict";
import { test } from "node:test";

import { serializeJsonLd } from "../src/lib/json-ld.ts";

test("JSON-LD escapes script-closing and line-separator characters", () => {
  const serialized = serializeJsonLd({ value: "</script>\u2028\u2029" });

  assert.equal(serialized, '{"value":"\\u003c/script>\\u2028\\u2029"}');
  assert.equal(serialized.includes("<"), false);
  assert.equal(serialized.includes("\u2028"), false);
  assert.equal(serialized.includes("\u2029"), false);
});
