import { test, expect } from "@playwright/test";

test("catalog identifies and filters only challenges supported by each model", async ({
  page,
}) => {
  await page.goto("/?page=catalog&lang=zh");
  const catalog = await (
    await page.request.get("/robots/manifest.json")
  ).json();

  const mobility = page.getByTestId("catalog-play-drive");
  await mobility.click();
  const mobilityCards = page.locator(".catalog-grid article");
  const mobilityCount = await mobilityCards.count();
  expect(mobilityCount).toBeGreaterThan(0);
  expect(mobilityCount).toBeLessThan(catalog.length);
  for (const card of await mobilityCards.all())
    await expect(card.locator(".catalog-capabilities .mobility")).toBeVisible();

  await page.getByTestId("catalog-play-manipulation").click();
  const manipulationCards = page.locator(".catalog-grid article");
  const manipulationCount = await manipulationCards.count();
  expect(manipulationCount).toBeGreaterThan(0);
  for (const card of await manipulationCards.all()) {
    const capabilities = card.locator(
      ".catalog-capabilities .grasp, .catalog-capabilities .reach",
    );
    await expect(capabilities).toHaveCount(1);
  }

  await page.getByRole("button", { name: "四足", exact: true }).click();
  await expect(page.locator(".catalog-grid article")).toHaveCount(0);
  await expect(page.locator(".catalog-empty")).toBeVisible();

  await page.getByTestId("catalog-play-all").click();
  await expect(page.locator(".catalog-grid article")).toHaveCount(
    catalog.filter((robot: { form: string }) => robot.form === "quadruped")
      .length,
  );
  await expect(page.locator(".catalog-empty")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await expect(mobility).toBeVisible();
  await page.screenshot({ path: "qa/catalog-challenge-filters-390.png" });
});
