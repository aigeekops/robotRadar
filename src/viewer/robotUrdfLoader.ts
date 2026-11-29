import type URDFLoader from "urdf-loader";
import type { URDFRobot } from "urdf-loader";
import { readRobotSource } from "../robotSource";

export function loadRobotModel(
  loader: URDFLoader,
  path: string,
  active: () => boolean,
  onLoad: (robot: URDFRobot) => void,
  onError: (error: unknown) => void,
) {
  const manager = loader.manager;
  const url = manager.resolveURL(path);
  manager.itemStart(url);
  void readRobotSource(url)
    .then(({ xml }) => {
      if (active()) onLoad(loader.parse(xml));
    })
    .catch((error) => {
      if (active()) {
        onError(error);
        manager.itemError(url);
      }
    })
    .finally(() => manager.itemEnd(url));
}
