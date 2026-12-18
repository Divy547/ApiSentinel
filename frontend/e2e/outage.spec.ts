import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { addApi, choose, signUp } from "./helpers";

// The main promise of the product, from sign-up to "it has recovered", with a real API that breaks
// and a real webhook receiver. Pausing and resuming starts a check at once, so nobody waits a minute.
test("an outage opens an incident, sends an alert and closes by itself", async ({ page }) => {
  test.setTimeout(240_000);
  let healthy = true;
  const hooks: { event: string; signed: string; body: string }[] = [];
  const server = createServer((req, res) => {
    if (req.url === "/health") return void res.writeHead(healthy ? 200 : 503).end("{}");
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      hooks.push({ event: String(req.headers["x-sentinel-event"]), signed: `${req.headers["x-sentinel-timestamp"]} ${req.headers["x-sentinel-signature"]}`, body });
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const target = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    await signUp(page);

    await page.getByRole("link", { name: "Alerts" }).click();
    await choose(page, "Type", "Webhook");
    await page.getByLabel("Name", { exact: true }).fill("Ops webhook");
    await page.getByLabel("Webhook address").fill(`${target}/hook`);
    await page.getByRole("button", { name: "Add channel" }).click();
    const secretCard = page.getByRole("status").filter({ hasText: "Signing secret for Ops webhook" });
    const secret = (await secretCard.locator("code").first().innerText()).trim();
    await secretCard.getByRole("button", { name: "I saved it" }).click();

    await page.getByRole("link", { name: "Dashboard" }).click();
    await addApi(page, "Payments API", `${target}/health`, async () => {
      await choose(page, "Check it", "Every minute");
      await page.getByRole("button", { name: "Incidents and alerts" }).click();
      await choose(page, "Open an incident after", "1 failed check");
      await choose(page, "Close it after", "1 good check");
    });
    await page.getByRole("link", { name: "Payments API" }).click();
    await expect(page.getByRole("heading", { name: "Payments API" })).toBeVisible();
    await expect(page.getByText("Healthy")).toBeVisible({ timeout: 80_000 });

    const checkNow = async () => {
      await page.getByRole("button", { name: "Pause" }).click();
      await page.getByRole("button", { name: "Resume" }).click();
    };

    healthy = false;
    await checkNow();
    await expect(page.getByText(/^Down for/)).toBeVisible({ timeout: 80_000 });
    await expect.poll(() => hooks.map((h) => h.event), { timeout: 30_000 }).toEqual(["incident.opened"]);
    expect(hooks[0].body).toContain("Payments API");
    const [timestamp, signature] = hooks[0].signed.split(" ");
    expect(signature).toContain(createHmac("sha256", secret).update(`${timestamp}.${hooks[0].body}`).digest("hex"));

    await page.getByRole("link", { name: "Status 503 counts as down" }).click();
    await expect(page.getByRole("heading", { name: "Payments API is down" })).toBeVisible();
    await expect(page.getByText("Down alert to Ops webhook")).toBeVisible();
    await page.goBack();

    healthy = true;
    await checkNow();
    await expect(page.getByText("Healthy")).toBeVisible({ timeout: 80_000 });
    await expect.poll(() => hooks.map((h) => h.event), { timeout: 30_000 }).toEqual(["incident.opened", "incident.resolved"]);
    await page.getByRole("link", { name: "Status 503 counts as down" }).click();
    await expect(page.getByRole("heading", { name: "Payments API was down" })).toBeVisible();
    await expect(page.getByText("Recovery alert to Ops webhook")).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
