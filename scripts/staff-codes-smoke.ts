import { chromium, expect } from "@playwright/test";
import { openDatabase } from "../server/db";

import { websocket } from "../server/realtime";
import { resolve, extname, join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

process.env.LOG_FILE = "-";
const { createApp } = await import("../server/app");

const origin = "http://localhost:3112";
const directory = mkdtempSync(join(tmpdir(), "guestin-staff-ui-"));
const db = openDatabase(":memory:");
let calls = 0;
const app = createApp(db, {
  origin,
  key: "b".repeat(64),
  setupToken: "staff-ui",
  device: async () => {
    calls++;
    return { status: "accepted", detail: "Fixture accepted" };
  },
});
app.get("*", async (c) => {
  const name = c.req.path.startsWith("/guest/") ? "guest" : "host";
  const root = resolve("apps", name, "build"),
    path = resolve(root, c.req.path.slice(name.length + 2));
  if (path !== root && !path.startsWith(root + "/")) return c.notFound();
  let file = Bun.file(path);
  if (path === root || !(await file.exists())) {
    if (extname(path)) return c.notFound();
    file = Bun.file(join(root, "200.html"));
  }
  return new Response(file);
});
const server = Bun.serve({
  port: 3112,
  hostname: "127.0.0.1",
  websocket,
  fetch: (request, server) =>
    app.fetch(request, { server, clientIP: "127.0.0.1" }),
});
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const response = await context.request.post(origin + "/api/v1/auth/setup", {
    headers: { Origin: origin },
    data: {
      setupToken: "staff-ui",
      name: "Owner",
      email: "owner@example.test",
      password: "fixture-password",
    },
  });
  expect(response.ok()).toBe(true);
  const auth = await response.json();
  async function api(
    path: string,
    data?: unknown,
    method = data === undefined ? "GET" : "POST",
  ) {
    const r = await context.request.fetch(origin + "/api/v1/" + path, {
      method,
      headers: { Origin: origin, "X-CSRF-Token": auth.csrf },
      data,
    });
    expect(r.ok()).toBe(true);
    return r.json();
  }
  await api("me/preferences", { language: "en", tour: "skipped" }, "PATCH");
  const property = await api("properties", {
    name: "Staff house",
    timezone: "UTC",
  });
  const door = await api("doors", {
    propertyId: property.id,
    name: "Entrance",
    common: true,
    integration: "ewelink",
    config: { webhook_code: "fixture-only" },
  });
  const grant = { doorId: door.id, singleUse: false };
  const guestDraft = {
    propertyId: property.id,
    grants: [
      {
        ...grant,
        start: new Date(Date.now() - 60000).toISOString(),
        end: new Date(Date.now() + 86400000).toISOString(),
      },
    ],
  };
  const active = await api("codes", { ...guestDraft, label: "Guest active" });
  const revoked = await api("codes", { ...guestDraft, label: "Guest revoked" });
  await api(`codes/${revoked.id}/revoke`, {});
  const cleaner = await api("codes", {
    propertyId: property.id,
    staff: true,
    label: "Cleaner",
    grants: [grant],
  });
  const laundry = await api("codes", {
    propertyId: property.id,
    staff: true,
    label: "Laundry",
    grants: [grant],
  });
  await api(`codes/${laundry.id}/revoke`, {});
  // Deliberately dated in the past: the staff flag must control both UI and server authorization.
  db.query("UPDATE grants SET start=?,end=? WHERE code_id=?").run(
    "2000-01-01T00:00:00.000Z",
    "2001-01-01T00:00:00.000Z",
    cleaner.id,
  );
  const page = await context.newPage(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  async function dismissToasts() {
    await page.mouse.move(0, 0);
    for (let n = 0; n < 5; n++) {
      const close = page.locator(
        '[data-sonner-toast][data-front="true"] [data-close-button]',
      );
      if (!(await close.count())) break;
      const button = await close.elementHandle();
      if (!button) break;
      await button.click();
      await expect
        .poll(() => button.evaluate((element) => element.isConnected))
        .toBe(false);
      await button.dispose();
    }
  }
  async function saveForm() {
    await dismissToasts();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    const save = page.getByRole("button", {
      name: "Save access code",
      exact: true,
    });
    await save.evaluate((button) => {
      (document.activeElement as HTMLElement)?.blur();
      button.scrollIntoView({ block: "center" });
    });
    await page.screenshot({ path: join(directory, "form-save-visible.png") });
    await save.click();
  }

  await page.goto(origin + "/host/#/codes");
  await expect(page.locator(".code-row")).toHaveCount(2);
  await page.locator('[data-tour="new-code"]').click();
  await page.getByRole("dialog").getByRole("button", { name: /Create access code/ }).click();
  await page.getByLabel("Guest name / label").fill("Guest active");
  const warning = page.getByRole("dialog", { name: "Access code conflict" });
  await saveForm();
  await expect(warning).toContainText("Same name");
  await expect(warning).toContainText("Created by Owner");
  await expect(warning).not.toContainText("Entrance");
  await warning.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Guest name / label")).toBeVisible();
  await saveForm();
  await warning.getByRole("button", { name: /View codes on/ }).click();
  await expect(page.locator(".code-row")).toHaveCount(2);
  await page.goBack();
  await expect(page.getByLabel("Guest name / label")).toHaveValue("Guest active");
  await page.reload();
  await expect(page).toHaveURL(origin + "/host/#/codes");
  await expect(page.locator(".code-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("Non revoked");
  await expect(page.locator(".code-row")).toHaveCount(1);
  await expect(page.locator(`[data-code-id="${active.id}"]`)).toBeVisible();
  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Staff codes", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".code-row")).toHaveCount(1);
  await expect(page.locator(`[data-code-id="${cleaner.id}"]`)).toContainText(
    "No time limit",
  );
  await expect(
    page.getByRole("button", { name: "Previous day", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Go to today", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Staff", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("Revoked");
  await expect(page.locator(".code-row")).toHaveCount(1);
  await expect(page.locator(".code-row")).toContainText("Laundry");
  await page
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("all");
  await expect(page.locator(".code-row")).toHaveCount(2);
  const guest = await context.newPage();
  guest.on("pageerror", (e) => errors.push(e.message));
  await guest.goto(cleaner.link + "&lang=en");
  await expect(guest.getByText("No time limit", { exact: true })).toBeVisible();
  await expect(
    guest.getByRole("button", { name: /Click here to open/ }),
  ).toBeEnabled();
  await guest.getByRole("button", { name: /Click here to open/ }).click();
  await expect(
    page
      .locator(`[data-code-id="${cleaner.id}"]`)
      .getByLabel("Successful requests: 1", { exact: true }),
  ).toBeVisible();
  expect(calls).toBe(1);
  await page.screenshot({ path: join(directory, "staff-list-mobile.png") });
  await page.locator(`[data-code-id="${cleaner.id}"] .code-summary`).click();
  const recap = page.locator(".code-detail");
  const timeline = recap.getByRole("region", { name: "Access code activity" });
  await expect(timeline.locator(".timeline-event")).toHaveCount(2);
  await expect(
    timeline.getByRole("link", { name: "View all", exact: true }),
  ).toBeVisible();
  await expect(timeline).toContainText("Door opened · Entrance");
  await expect(timeline).toContainText("Access code created");
  await expect(recap.getByText("Manage access", { exact: true })).toHaveCount(
    0,
  );
  await expect(recap.locator(".permission-row")).not.toBeVisible();
  expect(
    await recap.evaluate((element) => {
      const activity = element.querySelector(".code-timeline")!;
      const doors = element.querySelector(".code-doors")!;
      return !!(
        activity.compareDocumentPosition(doors) &
        Node.DOCUMENT_POSITION_FOLLOWING
      );
    }),
  ).toBe(true);
  await expect(
    recap.getByLabel("Guest link value", { exact: true }),
  ).toHaveValue(cleaner.link);
  await expect(
    recap.getByRole("button", { name: "Copy link", exact: true }),
  ).toBeVisible();
  await expect(
    recap.getByLabel("Access code value", { exact: true }),
  ).toHaveCount(0);
  await expect(
    recap.getByRole("button", { name: "Copy code", exact: true }),
  ).toHaveCount(0);
  await expect(
    recap.getByRole("button", { name: /Pause permission|Resume permission/ }),
  ).toHaveCount(0);

  await guest.getByRole("button", { name: /Click here to open/ }).click();
  await expect(timeline.locator(".timeline-event")).toHaveCount(3);
  expect(calls).toBe(2);
  await page.screenshot({
    path: join(directory, "code-timeline-mobile.png"),
    fullPage: true,
  });

  // The preview stays capped at ten; the dedicated page owns older-event pagination.
  const insertActivity = (count: number) => {
    for (let i = 0; i < count; i++)
      db.query("INSERT INTO events VALUES(?,?,?,?,?,?)").run(
        crypto.randomUUID(),
        property.id,
        cleaner.id,
        "code.updated",
        "Fixture update",
        new Date(Date.now() - (i + 1) * 86400000).toISOString(),
      );
  };
  const viewAll = timeline.getByRole("link", { name: "View all", exact: true });
  insertActivity(7);
  await page.reload();
  await expect(timeline.locator(".timeline-event")).toHaveCount(10);
  await expect(viewAll).toBeVisible();
  insertActivity(1);
  await page.reload();
  await expect(timeline.locator(".timeline-event")).toHaveCount(10);
  await expect(viewAll).toBeVisible();
  insertActivity(15);
  await page.reload();
  await expect(timeline.locator(".timeline-event")).toHaveCount(10);
  await viewAll.click();
  const activityURL = origin + `/host/#/codes/${cleaner.id}/activity`;
  await expect(page).toHaveURL(activityURL);
  const fullActivity = page.locator(".code-activity");
  await expect(fullActivity).toContainText("Cleaner");
  await expect(fullActivity.locator(".timeline-event")).toHaveCount(20);
  await page.reload();
  await expect(page).toHaveURL(activityURL);
  await expect(fullActivity.locator(".timeline-event")).toHaveCount(20);
  await fullActivity
    .getByRole("button", { name: "Load older events", exact: true })
    .click();
  await expect(fullActivity.locator(".timeline-event")).toHaveCount(26);
  const days = fullActivity.locator("details");
  await expect(fullActivity.locator("details[open]")).toHaveCount(1);
  await expect(days.first()).toHaveAttribute("open", "");
  await days.nth(1).locator("summary").click();
  await expect(days.nth(1).locator(".timeline-event").first()).toBeVisible();
  await days.nth(1).locator("summary").click();
  await expect(days.nth(1).locator(".timeline-event").first()).toBeHidden();
  await expect(
    fullActivity.getByRole("button", {
      name: "Load older events",
      exact: true,
    }),
  ).toHaveCount(0);
  const expectedActivity = await api(
    `events?codeId=${cleaner.id}&propertyId=${property.id}&pageSize=50`,
  );
  expect(
    await fullActivity
      .locator(".timeline-event")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-event-id")),
      ),
  ).toEqual(expectedActivity.events.map((event: any) => event.id));
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(origin + `/host/#/codes/${cleaner.id}`);
  await expect(timeline.locator(".timeline-event")).toHaveCount(10);
  await expect(viewAll).toBeVisible();

  // The edit toggle is the sole permission control and must retain usage.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByText("Manage access", { exact: true })).toBeVisible();
  await page.getByRole("switch", { name: /Entrance/ }).click();
  await saveForm();
  await page.locator(`[data-code-id="${cleaner.id}"] .code-summary`).click();
  await recap.locator(".code-doors > summary").click();
  await expect(recap.locator(".permission-row")).toContainText("Entrance");
  await expect(recap.locator(".permission-row")).toContainText("Door disabled");
  await expect(recap.locator(".permission-row")).toContainText(
    "Successful requests: 2",
  );
  await page.reload();
  await recap.locator(".code-doors > summary").click();
  await expect(recap.locator(".permission-row")).toContainText(
    "Successful requests: 2",
  );
  await page.screenshot({
    path: join(directory, "disabled-door-recap-mobile.png"),
  });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: /Entrance/ }),
  ).not.toBeChecked();
  await page.getByRole("switch", { name: /Entrance/ }).click();
  await saveForm();
  await page.locator(`[data-code-id="${cleaner.id}"] .code-summary`).click();
  await recap.locator(".code-doors > summary").click();
  await expect(recap.locator(".permission-row")).toContainText(
    "Successful requests: 2",
  );
  await expect(recap.locator(".permission-row")).not.toContainText(
    "Door disabled",
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: "Staff access code", exact: true }),
  ).toBeChecked();
  const validityFields = page.getByRole("button", {
    name: /^Valid (from|until)$/,
  });
  await expect(validityFields).toHaveCount(0);
  await page
    .getByRole("switch", { name: "Staff access code", exact: true })
    .click();
  await expect(validityFields).toHaveCount(2);
  await page
    .getByRole("switch", { name: "Staff access code", exact: true })
    .click();
  await saveForm();
  await expect(
    page.getByRole("heading", { name: "Staff codes", exact: true }),
  ).toBeVisible();
  await page.locator('[data-tour="new-code"]').click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Create access code/ })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("switch", { name: "Staff access code", exact: true }),
  ).toBeChecked();
  await page
    .getByLabel("Staff name / label", { exact: true })
    .fill("New cleaner");
  await expect(validityFields).toHaveCount(0);
  await expect(page.getByLabel("Notes", { exact: true })).toHaveCount(0);
  await dismissToasts();
  const additionalDetails = page.getByText("Additional details", {
    exact: true,
  });
  await additionalDetails.evaluate((summary) =>
    summary.scrollIntoView({ block: "center" }),
  );
  await additionalDetails.click();
  await page
    .getByRole("switch", { name: "Internal notes", exact: true })
    .click();
  await page
    .getByLabel("Notes", { exact: true })
    .fill("Laundry arrives at noon");
  await page
    .getByRole("switch", { name: "Internal notes", exact: true })
    .click();
  await expect(page.getByLabel("Notes", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: join(directory, "staff-form-mobile.png") });
  await saveForm();
  await expect(
    page.locator(".code-row").filter({ hasText: "New cleaner" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Guests", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Previous day", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".code-row")).toHaveCount(2);
  // Notes remain opt-in when editing, and a hidden form preserves stored notes.
  await page.getByRole("button", { name: "Staff", exact: true }).click();
  const newCleaner = (await api("codes")).find(
    (c: any) => c.label === "New cleaner",
  );
  await page.locator(`[data-code-id="${newCleaner.id}"]`).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByRole("switch", {
      name: "Internal notes",
      exact: true,
      includeHidden: true,
    }),
  ).not.toBeChecked();
  await expect(page.getByLabel("Notes", { exact: true })).toHaveCount(0);
  await saveForm();
  expect(
    (await api("codes")).find((c: any) => c.id === newCleaner.id).notes,
  ).toBe("Laundry arrives at noon");
  await page.locator(`[data-code-id="${newCleaner.id}"]`).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByText("Manage access", { exact: true }).click();
  await page
    .getByRole("button", { name: "Delete permanently", exact: true })
    .click();
  const deletion = page.getByRole("dialog");
  await expect(
    deletion.getByRole("button", { name: "Delete permanently", exact: true }),
  ).toBeDisabled();
  await deletion.getByLabel(/Type to confirm/).fill("DELETE CODE");
  await deletion
    .getByRole("button", { name: "Delete permanently", exact: true })
    .click();
  await expect(deletion).toHaveCount(0);
  expect((await api("codes")).some((c: any) => c.id === newCleaner.id)).toBe(
    false,
  );

  await page.goto(origin + "/host/#/settings/properties");
  await page.getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Reactivate", exact: true }),
  ).toBeVisible();
  expect(await api("properties")).toEqual([]);
  await page.screenshot({
    path: join(directory, "inactive-structure-mobile.png"),
  });
  await page.getByRole("button", { name: "Reactivate", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Deactivate", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Delete permanently", exact: true })
    .click();
  await expect(
    deletion.getByRole("button", { name: "Delete permanently", exact: true }),
  ).toBeDisabled();
  await deletion.getByLabel(/Type to confirm/).fill("DELETE STRUCTURE");
  await page.screenshot({
    path: join(directory, "delete-structure-mobile.png"),
  });
  await deletion
    .getByRole("button", { name: "Delete permanently", exact: true })
    .click();
  await expect(deletion).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Add your property first", exact: true }),
  ).toBeVisible();
  expect(await api("codes")).toEqual([]);
  expect(await api("doors")).toEqual([]);
  expect(errors).toEqual([]);
  console.log(`Staff code UI checks passed. Screenshots: ${directory}`);
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
}
