import { parsePartEvidence, type RobotEvidence } from "./core/partEvidence";
import { siteAsset } from "./siteAssets";

type RobotSource = {
  text: string;
  xml: Document;
  evidence: RobotEvidence;
  digest: Promise<string>;
};

// All callers use the pinned static catalog. In-flight requests are shared even
// when a panel unmounts, and a failed request leaves the source available to retry.
const sources = new Map<string, Promise<RobotSource>>();

export function readRobotSource(path: string): Promise<RobotSource> {
  const url = new URL(siteAsset(path), document.baseURI).href;
  const cached = sources.get(url);
  if (cached) return cached;

  const source = fetch(url)
    .then((response) => {
      if (!response.ok)
        throw new Error(`URDF unavailable (${response.status}): ${url}`);
      return response.text();
    })
    .then((text) => {
      const xml = new DOMParser().parseFromString(text, "application/xml");
      if (
        xml.documentElement.tagName !== "robot" ||
        xml.querySelector("parsererror")
      )
        throw new Error("Invalid robot XML");
      let evidence: RobotEvidence | undefined;
      let digest: Promise<string> | undefined;
      return {
        text,
        xml,
        get evidence() {
          return (evidence ??= parsePartEvidence(text));
        },
        get digest() {
          return (digest ??= crypto.subtle
            .digest("SHA-256", new TextEncoder().encode(text))
            .then((hash) =>
              Array.from(new Uint8Array(hash), (byte) =>
                byte.toString(16).padStart(2, "0"),
              ).join(""),
            ));
        },
      };
    })
    .catch((error) => {
      sources.delete(url);
      throw error;
    });
  sources.set(url, source);
  return source;
}
