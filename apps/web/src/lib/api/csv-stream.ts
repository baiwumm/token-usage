const encoder = new TextEncoder();

export function createUtf8Stream(
  chunks: readonly string[],
): ReadableStream<Uint8Array> {
  let pending = chunks;
  let index = 0;

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= pending.length) {
        controller.close();

        return;
      }

      controller.enqueue(encoder.encode(pending[index]));
      index += 1;
    },
    cancel() {
      pending = [];
    },
  });
}

export function csvStreamResponse(
  chunks: readonly string[],
  init: ResponseInit,
): Response {
  return new Response(createUtf8Stream(chunks), init);
}
