/** A large mesh can take minutes on a slow link. Only a gap with no bytes
 * received consumes the timeout. Retry the smaller sidecar once if it stalls. */
export async function downloadMeshSidecar(
  url: string,
  idleMs = 60_000,
): Promise<ArrayBuffer> {
  async function receive(): Promise<Blob> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          controller.abort(
            new DOMException("Mesh download stalled", "TimeoutError"),
          ),
        idleMs,
      );
    };
    watch();
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok || !response.body)
        throw new Error("Compressed mesh unavailable");
      watch();
      const stream = response.body.pipeThrough(
        new TransformStream({
          transform(chunk, sink) {
            watch();
            sink.enqueue(chunk);
          },
        }),
      );
      return await new Response(stream).blob();
    } catch (error) {
      throw controller.signal.aborted ? controller.signal.reason : error;
    } finally {
      clearTimeout(timer);
    }
  }
  const blob = await receive().catch((error) => {
    if (!(error instanceof DOMException && error.name === "TimeoutError"))
      throw error;
    return receive();
  });
  // A host may send Content-Encoding: gzip, in which case fetch already
  // decoded the body. Inspect just the header without copying the whole file.
  const magic = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return magic[0] === 0x1f && magic[1] === 0x8b
    ? new Response(
        blob.stream().pipeThrough(new DecompressionStream("gzip")),
      ).arrayBuffer()
    : blob.arrayBuffer();
}
