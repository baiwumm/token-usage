export async function readResponseBytes(response: Response): Promise<{
  bytes: Uint8Array;
  chunks: Uint8Array[];
}> {
  if (!response.body) throw new Error("Expected a response body");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];

  while (true) {
    const { done, value } = await reader.read();

    if (done) break;
    chunks.push(value);
  }

  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const bytes = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { bytes, chunks };
}
