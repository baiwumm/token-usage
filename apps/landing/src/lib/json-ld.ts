/** Serialize JSON-LD safely inside an inline <script> element. */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/[<\u2028\u2029]/g, (character) => {
    if (character === "<") return "\\u003c";
    if (character === "\u2028") return "\\u2028";

    return "\\u2029";
  });
}
