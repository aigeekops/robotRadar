import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/app.css";
import "./styles/immersive.css";
import { siteAsset } from "./siteAssets";

// Let the app entry and styles download first. Start the model before React
// mounts its lazy 3D scene, in parallel with Three.js and the decoder.
function preloadInitialModel() {
  const route = new URLSearchParams(location.search);
  const page = route.get("page");
  const model = route.get("robot") || "g1";
  const experience = route.get("experience");
  if (
    (page && page !== "lab") ||
    (experience && experience !== "drive" && experience !== "build") ||
    (model !== "g1" && model !== "go2")
  )
    return;
  for (const path of ["robot.urdf", `overview/${model}-showroom.glb`]) {
    const preload = document.createElement("link");
    preload.rel = "preload";
    preload.as = "fetch";
    if (path.endsWith(".glb")) preload.fetchPriority = "low";
    preload.crossOrigin = "anonymous";
    preload.href = siteAsset(`/robots/${model}/${path}`);
    document.head.append(preload);
  }
}

preloadInitialModel();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
