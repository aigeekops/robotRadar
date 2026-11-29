import { Group, Mesh, MeshPhongMaterial } from "three";
import type { UrdfMeshLoader } from "./urdfMeshLoader";
import overviewParts from "./g1OverviewAssets.json";

export function g1OverviewPath(path: string) {
  const url = new URL(path, location.href);
  const part = /^\/robots\/g1\/meshes\/([^/]+)\.STL$/.exec(url.pathname)?.[1];
  return url.origin === location.origin && part && overviewParts.includes(part)
    ? `/robots/g1/overview/${part}.glb`
    : null;
}

export const loadG1Overview: UrdfMeshLoader = (path, manager, done) => {
  const read = async () => {
    const [bytes, { GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
      fetch(manager.resolveURL(path)).then((response) => {
        if (!response.ok) throw new Error(`Overview mesh unavailable: ${path}`);
        return response.arrayBuffer();
      }),
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/libs/meshopt_decoder.module.js"),
    ]);
    const gltf = await new GLTFLoader(manager)
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(bytes, "");
    const mesh = gltf.scene.children[0];
    if (!(mesh instanceof Mesh))
      throw new Error(`Invalid overview mesh: ${path}`);
    mesh.material.dispose();
    return new Mesh(mesh.geometry, new MeshPhongMaterial());
  };
  void read().then(
    (mesh) => done(mesh),
    (error) => done(new Group(), error),
  );
};
