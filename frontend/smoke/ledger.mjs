import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const run = JSON.parse(readFileSync(new URL("../../deployments/preprod-run.json", import.meta.url)));

// Supply a Playwright browser. No wallet, API key or transaction submission.
export async function verifyLedger(browser, url = "https://ripman.vercel.app/") {
  for (const width of [390, 1024, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 920 } });
    try {
      const errors = [];
      page.on("pageerror", error => errors.push(error.name));
      await page.goto(url);
      await page.locator('[data-source="koios"]').waitFor({timeout:15000});
      console.log(width, await page.locator(".ledger .stamp").innerText());
      for (const [i, step] of ["fund", "issue", "buy", "settle", "exit"].entries()) {
        await page.locator(".ledger-controls button").nth(i).click();
        assert.equal(await page.locator(".ledger-detail a").getAttribute("href"),
          "https://preprod.cardanoscan.io/transaction/" + run.transactions[step]);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  const offline = await browser.newPage();
  try {
    await offline.route("**/ledger/**", route => route.abort());
    await offline.goto(url);
    await offline.getByText(/Recorded 13 Dec 2026 .*5524998/).waitFor();
    assert.equal(await offline.locator(".ledger .big").innerText().then(s => s.replace(/\s/g, "")), "90tADA");
    assert.equal(await offline.locator(".ledger-index a").count(), 3);
    console.log("Recorded fallback OK");
  } finally {
    await offline.close();
  }
}
