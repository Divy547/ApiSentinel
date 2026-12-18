import { expect, test } from "@playwright/test";
import { addApi, signUp, verifyLink } from "./helpers";

test("the password can be shown, and says how long it has to be", async ({ page }) => {
  await page.goto("/signup");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("short");
  await expect(password).toHaveAttribute("type", "password");
  await expect(page.getByText("5 more characters")).toBeVisible();
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await password.fill("long enough now");
  await expect(page.getByText("Long enough", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("the account shows a name and initials, which settings can change", async ({ page }) => {
  await signUp(page, "Asha Menon");
  const menu = page.getByRole("button", { name: "Account menu for Asha Menon" });
  await expect(menu).toContainText("AM");

  await menu.click();
  await page.getByRole("menuitem", { name: "Profile and settings" }).click();
  await expect(page.getByLabel("Time zone")).toHaveValue(/^Asia\/(Kolkata|Calcutta)$/);
  await page.getByLabel("Full name").fill("Ravi Iyer");
  await page.getByLabel("Time zone").selectOption("Europe/Berlin");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Account menu for Ravi Iyer" })).toContainText("RI");
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Berlin");
});

test("the notice stays until the email address is confirmed, also from another tab", async ({ page, context }) => {
  const email = await signUp(page);
  const notice = page.getByRole("alert").filter({ hasText: "Confirm your email address" });
  await expect(notice).toContainText(email);

  const other = await context.newPage();
  await other.goto(await verifyLink(email));
  await expect(other.getByRole("heading", { name: "Your email is confirmed" })).toBeVisible();
  await other.close();

  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // coming back to the first tab
  await expect(notice).toBeHidden();
  await page.getByRole("link", { name: "Alerts" }).click();
  await expect(page.getByText("Address confirmed")).toBeVisible();
});

test("deleting asks first, in the app's own dialog, by keyboard alone", async ({ page }) => {
  page.on("dialog", () => {
    throw new Error("A browser dialog opened");
  });
  await signUp(page);
  await addApi(page, "Old API", "http://127.0.0.1:9/");
  const rowMenu = page.getByRole("button", { name: "Actions for Old API" });
  await rowMenu.press("Enter");
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(page.getByRole("dialog", { name: "Edit Old API" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rowMenu).toBeFocused();

  await page.getByRole("link", { name: "Old API" }).click();
  const remove = page.getByRole("button", { name: "Delete" });
  const dialog = page.getByRole("alertdialog", { name: "Delete Old API?" });

  await remove.press("Enter");
  await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();

  await remove.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Delete API" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Old API deleted")).toBeVisible();
  await expect(page.getByText("Add the first API you want watched")).toBeVisible();
});

test("a page that cannot load says so, and can try again", async ({ page }) => {
  await signUp(page);
  await page.route("**/api/configs/**", (route) => route.fulfill({ status: 500, json: { message: "Internal server error" } }));
  await page.reload();
  await expect(page.getByText("Could not load your APIs")).toBeVisible();
  await page.unrouteAll();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Add the first API you want watched")).toBeVisible();
  await expect(page.getByText("Could not load your APIs")).toBeHidden();
});
