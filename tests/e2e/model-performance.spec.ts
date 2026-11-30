import { test, expect } from "@playwright/test";

const g1Pack = "/robots/g1/overview/g1-showroom.glb";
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

test("G1 showroom falls back to the source when the packed model is unavailable", async ({
  page,
}) => {
  await page.route(`**${g1Pack}`, (route) =>
    route.fulfill({ status: 404, body: "missing" }),
  );
  await page.goto("/");
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-mesh-detail",
    "full",
  );
  await expect(page.locator(".viewer")).toHaveAttribute(
    "data-model-bounds",
    /"meshCount":26/,
  );
  await expect(page.locator(".viewer-status")).toHaveCount(0);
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
  expect(packRequests).toBe(0);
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
  expect(compressed).toBe(26);
  expect(raw).toBe(0);
});
