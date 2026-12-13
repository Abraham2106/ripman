import assert from "node:assert/strict";

// Pass a Playwright browser so the app itself needs no automation dependency.
// Use the Vite dev server. The production bundle intentionally has no samples.
export async function verifyMarket(browser, baseURL) {
  const sample = new URL("?sample", baseURL).href;
  const errors = [];
  async function openPage() {
    const page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(10_000);
    return page;
  }
  const page = await openPage();
  async function checkWidths() {
    for (const width of [390, 1400]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    }
  }
  try {
    await page.goto(sample);
    const evidence = page.locator("details.evidence").first();
    await evidence.locator("summary").click();
    assert.match(await evidence.innerText(), /Fee/);
    const paused = page.locator("section > details.evidence").first();
    await paused.locator("summary").click();
    assert.match(await paused.innerText(), /Purchase unavailable/);
    assert.equal(await paused.locator("button").count(), 0);
    await page.getByText("Review purchase", { exact: true }).first().click();
    const buy = page.getByRole("button", { name: "Buy", exact: true });
    assert.ok(await buy.first().isDisabled());
    await checkWidths();
    await page.clock.setFixedTime(new Date(Date.now() + 65_000));
    const renew = page.getByRole("button", { name: "Refresh offers" }).first();
    await renew.waitFor();
    assert.equal(await buy.count(), 0);
    await renew.click();
    await buy.first().waitFor();
    assert.ok(await buy.first().isDisabled());

    await page.getByRole("tab", { name: "Sell payouts" }).click();
    const blocked = page.locator("tr").filter({ hasText: "Oversight paused" }).first();
    await blocked.getByRole("button", { name: "Cancel" }).waitFor();
    await page.getByLabel("Asking price in ada").first().fill("100000");
    await page.locator(".quote").first().filter({ hasText: "price exceeds net" }).waitFor();
    await checkWidths();
  } finally {
    await page.close();
  }

  const offline = await openPage();
  try {
    // Only this page receives a sample provider that can simulate a failed tip.
    await offline.route(/\/src\/sample\.ts/, async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/tip:\s*async\s*\(\)\s*=>\s*\{/,
        '$& if (globalThis.__offline) throw Error("offline");');
      assert.ok(body.includes("__offline"));
      await route.fulfill({ response, body });
    });
    await offline.clock.install();
    await offline.goto(sample);
    const review = offline.getByText("Review purchase", { exact: true }).first();
    await review.waitFor();
    await offline.evaluate(() => { globalThis.__offline = true; });
    await offline.clock.fastForward(16_500);
    await offline.getByText(/Chain data unavailable/).first().waitFor();
    assert.equal(await review.count(), 0);
    assert.equal(await offline.getByText(/No verified offers/).count(), 0);
    await offline.evaluate(() => { globalThis.__offline = false; });
    await offline.clock.fastForward(16_500);
    await review.waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await offline.close();
  }
}
