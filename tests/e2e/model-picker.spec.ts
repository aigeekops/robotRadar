import { test, expect } from "@playwright/test";
test("full-name model picker exposes every actual model and keeps selection visible", async ({
  page,
}) => {
  await page.goto("/?robot=g1&view=explore&lang=zh");
  const catalog = await (
    await page.request.get("/robots/manifest.json")
  ).json();
  const select = page.locator(".model-picker select");
  await expect(select.locator("option")).toHaveCount(catalog.length);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of ["svh_hand", "open-duck-mini", "g1"]) {
      await select.selectOption(id);
      await expect(select).toHaveValue(id);
      await expect(page.locator(".viewer-status")).toHaveCount(0);
      const chip = page.locator(".robot-chip.selected");
      await expect(chip).toBeVisible();
      expect(
        await chip.evaluate((el) => {
          const r = el.getBoundingClientRect(),
            p = el.parentElement!.getBoundingClientRect();
          return r.left >= p.left - 2 && r.right <= p.right + 2;
        }),
      ).toBe(true);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
  }
});

test("showroom keeps a compact model picker visible on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 667 });
  await page.goto("/?robot=g1&showroom=1&lang=zh");
  const select = page.getByLabel("切换机型", { exact: true });
  await expect(select).toBeVisible();
  await select.selectOption("go2");
  await expect(page.locator(".hero-briefing h1")).toHaveText("GO2");
  await expect(page.locator(".viewer-status")).toHaveCount(0);
  await expect(page.locator('.robot-chip[aria-pressed="true"]')).toContainText(
    "宇树 Go2",
  );
  await expect(page.getByTestId("home-game-drive")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await page
      .locator(".topbar nav")
      .evaluate((nav) => nav.scrollWidth <= nav.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({ path: "qa/home-picker-390x667.png" });
});
