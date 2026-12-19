import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("a visitor opens the demo, can look at everything, and cannot change it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Look around the demo" }).click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByText("You are looking at the demo")).toBeVisible();
  await expect(page.getByText("Confirm your email address")).toBeHidden();
  await expect(page.getByRole("button", { name: "Add API" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Payments API" }).first()).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Changing something gets an explanation, and nothing happens
  await page.getByRole("button", { name: "Actions for Payments API" }).click();
  await page.getByRole("menuitem", { name: "Pause" }).click();
  await expect(page.getByText("The demo is read-only. Create an account to make changes.")).toBeVisible();

  await page.getByRole("link", { name: "Incidents" }).click();
  await expect(page.getByRole("link", { name: /Sandbox/ }).first()).toBeVisible();
  await page.getByRole("link", { name: /Sandbox/ }).first().click();
  await expect(page.getByText("3 checks in a row failed")).toBeVisible();
  await expect(page.getByText("Team webhook: down alert sent")).toBeVisible();

  await page.getByRole("button", { name: "Create an account" }).click();
  await page.waitForURL("**/signup");
  await signUp(page); // an own, empty account
  await expect(page.getByText("You are looking at the demo")).toBeHidden();
});
