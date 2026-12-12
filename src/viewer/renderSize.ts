import type { WebGLRenderer } from "three";

// A full-screen retina canvas can exceed five million pixels before MSAA.
// Keep small viewports crisp and cap large buffers independently of CSS size.
export function scenePixelRatio(width: number, height: number, dpr: number) {
  const area = Math.max(1, width * height);
  return Math.min(dpr, 2, Math.sqrt(2_400_000 / area));
}

export function resizeScene(
  renderer: WebGLRenderer,
  width: number,
  height: number,
  updateStyle = true,
) {
  const ratio = scenePixelRatio(width, height, window.devicePixelRatio || 1);
  renderer.setDrawingBufferSize(width, height, ratio);
  if (!updateStyle) return;
  renderer.domElement.style.width = width + "px";
  renderer.domElement.style.height = height + "px";
}
