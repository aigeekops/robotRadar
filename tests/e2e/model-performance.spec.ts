import { test, expect } from "@playwright/test";

const g1Pack = "/robots/g1/overview/g1-showroom.glb";
const go2Pack = "/robots/go2/overview/go2-showroom.glb";
const go2Source = /\/go2\/dae\/[^/]+\.dae(?:\.gz)?$/;
const originals = (requests: string[]) =>
  requests.filter((path) =>
    /\/robots\/g1\/meshes\/.*\.stl(\.gz)?$/i.test(path),
  );

test("showroom loads visible WebP thumbnails and upgrades the G1 without replacing its viewer", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) =>
    requests.push(new URL(request.url()).pathname),
  );
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.goto("/?lang=zh");
  const viewer = page.locator(".viewer[data-mesh-detail]");
  await expect(viewer).toHaveAttribute("data-mesh-detail", "overview");
  await expect(viewer).toHaveAttribute("data-render-frames", /^[1-9]/);
  await expect(viewer).toHaveAttribute("data-model-bounds", /"meshCount":26/);
  const thumbs = page.locator(".fleet-thumbnail");
  await expect(thumbs.first()).toHaveJSProperty("naturalWidth", 256);
  expect(await thumbs.last().getAttribute("src")).toBeNull();
  expect(
    requests.filter((path) => path.endsWith("/g1/robot.urdf")),
  ).toHaveLength(1);
  expect(requests.filter((path) => path.endsWith(g1Pack))).toHaveLength(1);
  expect(originals(requests)).toHaveLength(0);
  const initiators = await page.evaluate(
    (path) =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.endsWith(path))
        .map((entry) => (entry as PerformanceResourceTiming).initiatorType),
    g1Pack,
  );
  expect(initiators).toEqual(["link"]);
  expect(
    requests.filter(
      (path) => path.startsWith("/previews/") && path.endsWith(".png"),
    ),
  ).toHaveLength(0);

  await thumbs.last().scrollIntoViewIfNeeded();
  await expect(thumbs.last()).toHaveJSProperty("naturalWidth", 256);
  const canvas = await viewer.locator("canvas").elementHandle();
  await page
    .getByRole("button", { name: "探索部件与系统", exact: true })
    .click();
  await expect(viewer).toHaveAttribute("data-mesh-detail", "full");
  expect(await canvas!.evaluate((element) => element.isConnected)).toBe(true);
  expect(originals(requests)).toHaveLength(26);
  expect(
    requests.filter((path) => path.endsWith("/g1/robot.urdf")),
  ).toHaveLength(1);
});

for (const [id, pack, count] of [
  ["g1", g1Pack, 26],
  ["go2", go2Pack, 17],
] as const) {
  test(`${id} showroom falls back to the source when its preview is unavailable`, async ({
    page,
  }) => {
    await page.route(`**${pack}`, (route) =>
      route.fulfill({ status: 404, body: "missing" }),
    );
    await page.goto(`/?robot=${id}&showroom=1`);
    const viewer = page.locator(".viewer");
    await expect(viewer).toHaveAttribute("data-mesh-detail", "full");
    await expect(viewer).toHaveAttribute(
      "data-model-bounds",
      new RegExp(`"meshCount":${count}`),
    );
    await expect(page.locator(".viewer-status")).toHaveCount(0);
  });
}

test("Go2 shows seventeen link visuals from one preview and promotes all seven sources on the same canvas", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await page.goto("/?robot=go2&showroom=1&lang=zh");
  const viewer = page.locator(".viewer");
  await expect(viewer).toHaveAttribute("data-mesh-detail", "overview");
  await expect(viewer).toHaveAttribute("data-render-frames", /^[1-9]/);
  const bounds = JSON.parse((await viewer.getAttribute("data-model-bounds"))!);
  expect(bounds.meshCount).toBe(17);
  // Source bounds in metres; allow 1 mm for the showroom simplification.
  [0.573825, 0.537749, 0.324026].forEach((value, i) =>
    expect(Math.abs(bounds.size[i] - value)).toBeLessThan(0.001),
  );
  expect(requests.filter((path) => path.endsWith(go2Pack))).toHaveLength(1);
  expect(requests.filter((path) => go2Source.test(path))).toHaveLength(0);
  const canvas = await viewer.locator("canvas").elementHandle();
  await page
    .getByRole("button", { name: "探索部件与系统", exact: true })
    .click();
  await expect(viewer).toHaveAttribute("data-mesh-detail", "full");
  expect(await canvas!.evaluate((element) => element.isConnected)).toBe(true);
  expect(requests.filter((path) => go2Source.test(path))).toHaveLength(7);
});

test("zooming into Go2 in the showroom upgrades the visible model", async ({
  page,
}) => {
  await page.goto("/?robot=go2&showroom=1");
  const viewer = page.locator(".viewer");
  await expect(viewer).toHaveAttribute("data-mesh-detail", "overview");
  const canvas = viewer.locator("canvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.5);
  await page.mouse.wheel(0, -1600);
  await expect(viewer).toHaveAttribute("data-mesh-detail", "full");
  await expect(page.locator(".hero-briefing")).toBeVisible();
});

test("Go2 can recover model detail while its workbench preview stays interactive", async ({
  page,
}) => {
  await page.route(go2Source, (route) =>
    route.fulfill({ status: 503, body: "temporarily unavailable" }),
  );
  await page.goto("/?robot=go2&mode=parts&lang=zh");
  const viewer = page.locator(".viewer");
  await expect(viewer).toHaveAttribute("data-render-frames", /^[1-9]/);
  await expect(viewer).toHaveAttribute("data-mesh-detail", "overview");
  const canvas = await viewer.locator("canvas").elementHandle();
  const retry = viewer.getByRole("button", { name: "重试", exact: true });
  await expect(retry).toBeVisible();
  await page.unroute(go2Source);
  await retry.click();
  await expect(viewer).toHaveAttribute("data-mesh-detail", "full");
  expect(await canvas!.evaluate((element) => element.isConnected)).toBe(true);
  await expect(retry).toHaveCount(0);
});

test("parsed mesh cache survives explicit reload without new mesh requests and keeps source bounds", async ({
  page,
}) => {
  let meshRequests = 0,
    packRequests = 0;
  page.on("request", (r) => {
    if (/\.(stl|dae|obj)(\.gz)?(?:\?|$)/i.test(r.url())) meshRequests++;
    if (new URL(r.url()).pathname.endsWith(g1Pack)) packRequests++;
  });
  await page.goto("/?robot=g1&lang=zh");
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-model-bounds",
    /meshCount/,
  );
  await expect(page.locator(".viewer-status")).toHaveCount(0);
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-mesh-detail",
    "full",
  );
  expect(packRequests).toBe(1);
  expect(meshRequests).toBe(26);
  const viewer = page.locator(".viewer"),
    before = JSON.parse((await viewer.getAttribute("data-mesh-cache"))!);
  const bounds = await viewer.getAttribute("data-model-bounds");
  const requests = meshRequests;
  await page.locator(".reload-model").click();
  await expect
    .poll(
      async () =>
        JSON.parse((await viewer.getAttribute("data-mesh-cache")) || "{}").hits,
    )
    .toBeGreaterThan(before.hits);
  await expect(page.locator(".viewer-status")).toHaveCount(0);
  await expect(viewer).toHaveAttribute("data-mesh-detail", "full");
  expect(packRequests).toBe(1);
  expect(meshRequests).toBe(requests);
  expect(await viewer.getAttribute("data-model-bounds")).toBe(bounds);
  const after = JSON.parse((await viewer.getAttribute("data-mesh-cache"))!);
  expect(after.bytes).toBeLessThanOrEqual(after.maxBytes);
});
test("missing compressed sidecars fall back to the source without hiding a real resource error", async ({
  page,
}) => {
  await page.route("**/*.gz", (route) =>
    route.fulfill({ status: 404, body: "missing" }),
  );
  await page.goto("/?robot=go2&lang=zh");
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-mesh-detail",
    "full",
  );
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-model-bounds",
    /meshCount/,
  );
  await expect(page.locator(".viewer-status")).toHaveCount(0);
});

test("production sidecars decode when the static host does not set Content-Encoding", async ({
  page,
}) => {
  test.skip(
    !process.env.TEST_PRODUCTION,
    "Sidecars are generated only by the production build",
  );
  const { readFile } = await import("node:fs/promises");
  const { gzipSync } = await import("node:zlib");
  let compressed = 0,
    raw = 0;
  page.on("request", (r) => {
    if (/\.(stl|dae|obj)$/.test(r.url())) raw++;
  });
  await page.route("**/*.gz", async (route) => {
    const original = new URL(route.request().url()).pathname.replace(
      /\.gz$/,
      "",
    );
    const bytes = await readFile(`${process.cwd()}/public${original}`);
    compressed++;
    await route.fulfill({
      status: 200,
      contentType: "application/gzip",
      body: gzipSync(bytes),
    });
  });
  await page.goto("/?robot=g1&lang=zh");
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-model-bounds",
    /meshCount/,
  );
  await expect(page.locator(".viewer-status")).toHaveCount(0);
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-mesh-detail",
    "full",
  );
  expect(compressed).toBe(26);
  expect(raw).toBe(0);
});

test("G1 parts can be separated before detail arrives, then return to full detail after movement", async ({
  page,
}) => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = 0;
  await page.route(/\/robots\/g1\/meshes\/.*\.stl(\.gz)?$/i, async (route) => {
    started++;
    await blocked;
    await route.continue();
  });
  const viewer = page.locator(".viewer");
  try {
    await page.goto("/?robot=g1&mode=parts&lang=zh");
    await expect(viewer).toHaveAttribute("data-mesh-detail", "overview");
    await expect(viewer).toHaveAttribute("data-render-frames", /^[1-9]/);
    await page.locator(".stage-separation button").click();
    await expect(viewer).toHaveAttribute(
      "data-explode-evidence",
      /"amount":0.7/,
    );
    await expect.poll(() => started).toBe(4);
  } finally {
    release();
  }
  await expect(viewer).toHaveAttribute("data-render-detail", "full");
  await page.evaluate(() => {
    const viewer = document.querySelector(".viewer")!;
    const observer = new MutationObserver(() => {
      if (viewer.getAttribute("data-render-detail") === "motion") {
        viewer.setAttribute("data-observed-motion", "yes");
        observer.disconnect();
      }
    });
    observer.observe(viewer, {
      attributes: true,
      attributeFilter: ["data-render-detail"],
    });
  });
  await page.locator(".stage-separation button").click();
  await expect(viewer).toHaveAttribute("data-observed-motion", "yes");
  await expect(viewer).toHaveAttribute("data-render-detail", "full");
  await expect(viewer).toHaveAttribute("data-explode-evidence", /"amount":0,/);
  await expect(viewer.locator("canvas")).toHaveCount(1);
});

test("G1 showroom, drive and assembly share one decoded download, even without HTTP caching", async ({
  page,
}) => {
  let downloads = 0;
  await page.route("**" + g1Pack, async (route) => {
    downloads++;
    await route.continue();
  });
  await page.goto("/?lang=zh");
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-mesh-detail",
    "overview",
  );
  await page.getByTestId("home-game-drive").click();
  await expect(page.locator(".drive-scene")).toHaveAttribute(
    "data-drive-state",
    /"gate":0/,
  );
  await page.getByRole("button", { name: "退出试驾", exact: true }).click();
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-mesh-detail",
    "overview",
  );
  await page.getByTestId("home-game-build").click();
  await expect(page.getByTestId("assembly-canvas")).toHaveAttribute(
    "data-source-mesh-count",
    "26",
  );
  expect(downloads).toBe(1);
});
