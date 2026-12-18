import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { API_LOG } from "./ports.mjs";

export const PASSWORD = "correct-horse-battery";
let count = 0;

/** A new account, made through the sign-up page. Returns its email address. */
export async function signUp(page: Page, name = "Asha Menon"): Promise<string> {
  const email = `user-${process.pid}-${Date.now()}-${++count}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByText("Add the first API you want watched")).toBeVisible();
  return email;
}

export async function addApi(page: Page, name: string, url: string, more?: () => Promise<void>) {
  await page.getByRole("button", { name: "Add API" }).first().click(); // the one in the top bar
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Address").fill(url);
  await more?.();
  await dialog.getByRole("button", { name: "Add API" }).click();
  await expect(dialog).toBeHidden();
}

/** Picks from one of the app's own menus (they are not native select elements). */
export async function choose(page: Page, label: string, option: string) {
  await page.getByLabel(label).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** The confirmation link mailed to this address. The test server writes emails to its log. */
export async function verifyLink(email: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(() => {
      const mail = readFileSync(API_LOG, "utf8").split("[email to ").findLast((m) => m.startsWith(`${email}]`));
      link = mail?.match(/https?:\/\/\S+(\/verify-email\?token=[\w-]+)/)?.[1];
      return link;
    })
    .toBeTruthy();
  return link!;
}
