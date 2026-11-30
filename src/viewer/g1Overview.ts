import { Group, Mesh } from "three";
import type { UrdfMeshLoader } from "./urdfMeshLoader";

export const g1OverviewPath = "/robots/g1/overview/g1-showroom.glb";

export function g1OverviewMeshName(path: string) {
  const url = new URL(path, location.href);
  if (url.origin !== location.origin) return null;
  return (
    /^\/robots\/g1\/meshes\/([a-z0-9_]+)\.STL$/.exec(url.pathname)?.[1] ?? null
  );
}

export const loadG1Overview: UrdfMeshLoader = (path, manager, done) => {
  const read = async () => {
    const [bytes, { GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
      fetch(manager.resolveURL(path), {
        signal: AbortSignal.timeout?.(30_000),
      }).then((response) => {
        if (!response.ok) throw new Error(`Overview mesh unavailable: ${path}`);
        return response.arrayBuffer();
      }),
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/libs/meshopt_decoder.module.js"),
    ]);
    const gltf = await new GLTFLoader(manager)
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(bytes, "");
    const group = gltf.scene;
    if (
      !group.children.length ||
      group.children.some((mesh) => !(mesh instanceof Mesh))
    )
      throw new Error(`Invalid G1 showroom bundle: ${path}`);
    return group;
  };
  void read().then(
    (group) => done(group),
    (error) => done(new Group(), error),
  );
};
