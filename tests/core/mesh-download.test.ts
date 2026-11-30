import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { downloadMeshSidecar } from "../../src/viewer/meshDownload";

test("an active mesh transfer can outlast its idle timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const fetchMesh = t.mock.method(
    globalThis,
    "fetch",
    (_url: string, { signal }: { signal: AbortSignal }) => {
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              stream = controller;
              signal.addEventListener("abort", () =>
                controller.error(signal.reason),
              );
            },
          }),
        ),
      );
    },
  );
  const bytes = gzipSync("robot geometry");
  const result = downloadMeshSidecar("/mesh.gz", 10);
  for (const byte of bytes) {
    await setImmediate();
    t.mock.timers.tick(7);
    stream.enqueue(Uint8Array.of(byte));
  }
  stream.close();
  assert.equal(new TextDecoder().decode(await result), "robot geometry");
  assert.equal(fetchMesh.mock.callCount(), 1);
});

test("a stalled request retries the compressed URL and accepts a host-decoded response", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const paths: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    (url: string, { signal }: { signal: AbortSignal }) => {
      paths.push(url);
      if (paths.length === 2)
        return Promise.resolve(new Response("decoded mesh"));
      return new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    },
  );
  const result = downloadMeshSidecar("/mesh.gz", 10);
  t.mock.timers.tick(11);
  assert.equal(new TextDecoder().decode(await result), "decoded mesh");
  assert.deepEqual(paths, ["/mesh.gz", "/mesh.gz"]);
});

test("two idle requests surface a retryable timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fetchMesh = t.mock.method(
    globalThis,
    "fetch",
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const failure = assert.rejects(downloadMeshSidecar("/mesh.gz", 10), {
    name: "TimeoutError",
  });
  t.mock.timers.tick(11);
  await setImmediate();
  t.mock.timers.tick(11);
  await failure;
  assert.equal(fetchMesh.mock.callCount(), 2);
});
