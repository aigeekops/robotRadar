import initialize from "../mujoco.js";
import { createGraspSimulation } from "./runtime.js";
let model,
  simulation,
  timer = null,
  initializing = false,
  active = false,
  disposed = false;
const send = (id, result, error) => self.postMessage({ id, result, error });
const halt = () => {
  if (timer) clearInterval(timer);
  timer = null;
  active = false;
};
async function setup(base, sidecars) {
  if (simulation) return simulation.snapshot();
  if (initializing) throw Error("Engine is loading");
  const root = new URL(base);
  if (root.origin !== self.location.origin)
    throw Error("Same-origin assets required");
  initializing = true;
  const abort = new AbortController(),
    timeout = setTimeout(() => abort.abort(), 45000);
  const get = async (path) => {
    const r = await fetch(new URL(path, root), { signal: abort.signal });
    if (!r.ok) throw Error(`Missing asset: ${path}`);
    return r;
  };
  const hash = async (buffer) =>
    Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
  const readMesh = async (path) => {
    if (sidecars && typeof DecompressionStream !== "undefined") {
      try {
        const response = await get(path + ".gz");
        const buffer = await response.arrayBuffer();
        const magic = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
        if (magic[0] === 0x1f && magic[1] === 0x8b)
          return await new Response(
            new Blob([buffer])
              .stream()
              .pipeThrough(new DecompressionStream("gzip")),
          ).arrayBuffer();
        if (response.headers.get("content-encoding") === "gzip") return buffer;
      } catch (error) {
        if (abort.signal.aborted) throw error;
      }
    }
    return (await get(path)).arrayBuffer();
  };
  const readSources = async () => {
    const [profile, modelBytes, provenance] = await Promise.all([
      get("vendor/mujoco/leap-grasp/profile.json").then((r) => r.json()),
      get("vendor/mujoco/leap-grasp/model.xml").then((r) => r.arrayBuffer()),
      get("robots/leap_hand/provenance.json").then((r) => r.json()),
    ]);
    if ((await hash(modelBytes)) !== profile.mjcfSha256)
      throw Error("Model hash mismatch");
    if (provenance.commit !== profile.sourceCommit)
      throw Error("Source revision mismatch");

    const xml = new TextDecoder().decode(modelBytes);
    const files = [
      ...new Set([...xml.matchAll(/file="([^"]+)"/g)].map((m) => m[1])),
    ];
    if (files.length !== 8) throw Error("Unexpected source mesh count");
    const meshes = [];
    for (let start = 0; start < files.length; start += 4) {
      const batch = await Promise.all(
        files.slice(start, start + 4).map(async (file) => {
          if (!/^[a-z_]+\.stl$/.test(file)) throw Error("Unexpected mesh path");
          const entry = provenance.files.find((f) => f.file === file);
          if (!entry) throw Error("Missing mesh provenance");
          const bytes = await readMesh("robots/leap_hand/" + file);
          if ((await hash(bytes)) !== entry.sha256)
            throw Error("Mesh hash mismatch");
          return [file, new Uint8Array(bytes)];
        }),
      );
      meshes.push(...batch);
    }
    return { profile, xml, meshes };
  };
  try {
    const [engine, { profile, xml, meshes }] = await Promise.all([
      initialize({
        locateFile: (p) => new URL("../" + p, import.meta.url).href,
      }),
      readSources(),
    ]);
    if (engine.mj_versionString() !== profile.engineVersion)
      throw Error("Engine version mismatch");
    engine.FS.mkdir("/leap");
    for (const [file, bytes] of meshes)
      engine.FS.writeFile("/leap/" + file, bytes);
    engine.FS.writeFile("/leap/model.xml", xml);
    model = engine.MjModel.mj_loadXML("/leap/model.xml");
    try {
      simulation = createGraspSimulation(engine, model);
    } catch (error) {
      model.delete();
      model = null;
      throw error;
    }
    self.postMessage({ type: "profile", profile });
    return simulation.snapshot();
  } finally {
    abort.abort();
    clearTimeout(timeout);
    initializing = false;
  }
}
function resume() {
  if (!simulation) throw Error("Engine not ready");
  if (active) return;
  active = true;
  timer = setInterval(() => {
    try {
      const snapshot = simulation.step(20);
      self.postMessage({ type: "state", snapshot, paused: false });
      if (["complete", "failed"].includes(snapshot.phase)) halt();
    } catch (error) {
      halt();
      self.postMessage({
        type: "error",
        error: String(error?.message || error),
      });
    }
  }, 20);
}
self.onmessage = async ({ data }) => {
  const { id, action, base, sidecars } = data || {};
  try {
    if (disposed) throw Error("Worker disposed");
    if (action === "init") {
      const snapshot = await setup(base, sidecars);
      send(id, snapshot);
      return;
    }
    if (action === "pause") {
      halt();
      send(id, simulation?.snapshot());
      return;
    }
    if (action === "resume") {
      resume();
      send(id, simulation.snapshot());
      return;
    }
    if (action === "dispose") {
      halt();
      simulation?.dispose();
      model?.delete();
      disposed = true;
      send(id, true);
      return;
    }
    if (["grasp", "lift", "place"].includes(action)) {
      if (!simulation) throw Error("Engine not ready");
      const snapshot = simulation.command(action);
      resume();
      send(id, snapshot);
      return;
    }
    throw Error("Unsupported engine command");
  } catch (error) {
    send(id, null, String(error?.message || error));
  }
};
