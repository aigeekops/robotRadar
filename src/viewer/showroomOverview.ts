import {
  Group,
  Mesh,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { UrdfMeshLoader } from "./urdfMeshLoader";

export function showroomModel(path: string) {
  const match = /\/robots\/(g1|go2)\/robot\.urdf(?:[?#]|$)/.exec(path);
  return match?.[1];
}

export function showroomMeshName(model: string, path: string) {
  const url = new URL(path, location.href);
  if (url.origin !== location.origin) return null;
  const pattern =
    model === "go2"
      ? /^\/robots\/go2\/dae\/([a-z_]+)\.dae$/
      : /^\/robots\/g1\/meshes\/([a-z0-9_]+)\.STL$/;
  return pattern.exec(url.pathname)?.[1] ?? null;
}

// glTF represents each material with a primitive. Restore the single logical
// DAE mesh, in material order, for independent link picking and detail swaps.
function joinMaterialGroups(part: Object3D): Mesh {
  if (part instanceof Mesh) return part;
  const surfaces = part.children;
  if (
    !surfaces.length ||
    !surfaces.every(
      (child): child is Mesh<BufferGeometry, Material> =>
        child instanceof Mesh && !Array.isArray(child.material),
    )
  )
    throw new Error("Invalid showroom material groups");
  const geometry = mergeGeometries(
    surfaces.map((child) => child.geometry),
    true,
  );
  if (!geometry) throw new Error("Incompatible showroom geometry");
  const result = new Mesh(
    geometry,
    surfaces.map((child) => child.material),
  );
  result.name = part.name;
  result.position.copy(part.position);
  result.quaternion.copy(part.quaternion);
  result.scale.copy(part.scale);
  for (const child of surfaces) child.geometry.dispose();
  return result;
}

export const loadShowroomOverview: UrdfMeshLoader = (path, manager, done) => {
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
    if (path.endsWith("/go2-showroom.glb")) {
      for (const part of [...group.children]) {
        const mesh = joinMaterialGroups(part);
        if (mesh !== part) {
          part.removeFromParent();
          group.add(mesh);
        }
      }
    }
    if (
      !group.children.length ||
      group.children.some((mesh) => !(mesh instanceof Mesh))
    )
      throw new Error(`Invalid showroom bundle: ${path}`);
    return group;
  };
  void read().then(
    (group) => done(group),
    (error) => done(new Group(), error),
  );
};
