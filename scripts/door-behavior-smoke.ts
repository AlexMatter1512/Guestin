import { chromium, expect } from "@playwright/test";
import { openDatabase } from "../server/db";

import { websocket } from "../server/realtime";
import { resolve, extname, join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

process.env.LOG_FILE = "-";
const { createApp } = await import("../server/app");

const origin = "http://localhost:3116";
const directory = mkdtempSync(join(tmpdir(), "guestin-door-ui-"));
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
  port: 3116,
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
  context.setDefaultTimeout(15000);
  const setup = await context.request.post(origin + "/api/v1/auth/setup", {
    headers: { Origin: origin },
    data: {
      setupToken: "staff-ui",
      name: "Owner",
      email: "owner@example.test",
      password: "fixture-password",
    },
  });
  expect(setup.ok()).toBe(true);
  const auth = await setup.json();
  async function api(
    path: string,
    data?: any,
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
    name: "Transfer house",
    timezone: "UTC",
  });
  const page = await context.newPage(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const config = {
    url: "https://example.test/unlock?id=fixture-only",
    method: "POST",
    headers: JSON.stringify({ Authorization: "Bearer fixture-only" }),
    body: "relay=1",
    response_mode: "http",
  };
  const door = await api("doors", {
    propertyId: property.id,
    name: "Disabled entrance",
    enabled: false,
    integration: "webhook",
    config,
  });
  await page.goto(origin + "/host/#/doors/" + door.id);
  const saved = page.getByRole("region", {
    name: "Saved device configuration",
    exact: true,
  });
  await expect(saved).toContainText(config.url);
  await expect(saved).toContainText("Bearer fixture-only");
  await expect(saved).toContainText("relay=1");
  await expect(
    page.getByRole("button", { name: "Test opening", exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: join(directory, "disabled-door-config-mobile.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Test opening", exact: true }).click();
  const confirm = page.getByRole("region", { name: "Confirm door action" });
  await confirm
    .getByRole("switch", { name: "I understand and confirm" })
    .click();
  await confirm.getByRole("button", { name: "Send unlock request" }).click();
  await expect(
    page.getByText("Fixture accepted", { exact: true }),
  ).toBeVisible();
  expect(calls).toBe(1);
  expect((await api("doors"))[0].enabled).toBe(false);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByText("Default", { exact: true })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Updated entrance");
  await page.getByRole("button", { name: "Save door", exact: true }).click();
  await expect(page.locator(".door-row")).toHaveCount(1);
  expect((await api(`doors/${door.id}/config`)).config).toEqual(config);
  await page
    .getByRole("button", { name: "Notifications", exact: true })
    .click();
  await page.getByRole("tab", { name: "Staff", exact: true }).click();
  await expect(
    page.getByText("Owner updated door Updated entrance.", { exact: true }),
  ).toBeVisible();
  const updated = (await api("events")).events.find(
    (e: any) => e.type === "door.updated",
  );
  expect(updated.context.actor).toBe("Owner");
  expect(updated.href).toBe("/host/#/doors/" + door.id);
  await api(`doors/${door.id}`, { enabled: true, config: {} }, "PUT");
  const code = await api("codes", {
    propertyId: property.id,
    label: "Door browser fixture",
    grants: [
      {
        doorId: door.id,
        singleUse: false,
        start: new Date(Date.now() - 60000).toISOString(),
        end: new Date(Date.now() + 600000).toISOString(),
      },
    ],
  });
  const guest = await context.newPage();
  guest.on("pageerror", (e) => errors.push(e.message));
  await guest.goto(code.link + "&lang=en");
  await guest
    .getByRole("button", { name: "Click here to open 🔓", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await api("events")).events.filter(
          (e: any) => e.type === "access.accepted",
        ).length,
    )
    .toBe(1);
  const opened = (await api("events")).events.find(
    (e: any) => e.type === "access.accepted",
  );
  expect(opened.context.actor).toBe("Owner");
  expect(calls).toBe(2);
  await page.reload();
  await page.getByRole("tab", { name: "Staff", exact: true }).click();
  await expect(
    page.getByText(
      "Door browser fixture · Door opened · Updated entrance",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await page.screenshot({
    path: join(directory, "door-notifications-mobile.png"),
    fullPage: true,
  });
  const editor = origin + "/host/#/doors/" + door.id + "/edit";
  const profileName = page.getByLabel("Configuration name", { exact: true });
  const saveDoor = page.getByRole("button", { name: "Save door", exact: true });
  await page.goto(editor);
  await page.getByText("Default", { exact: true }).click();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await profileName.fill("Relay");
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(copied)).toEqual({ name: "Relay", integration: "webhook", config });
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const apply = dialog.getByRole("button", { name: "Import", exact: true });
  await dialog.getByLabel("JSON").fill('{"name":"Bad","integration":"webhook","config":{"url":"invalid"}}');
  await apply.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("JSON").fill(copied);
  await apply.click();
  await expect(profileName).toHaveValue("Relay");
  await expect(page.getByLabel("Webhook URL", { exact: true })).toHaveValue(config.url.split("?")[0]);
  await profileName.fill("Second relay");
  await page.getByLabel("Webhook URL", { exact: true }).fill("https://example.test/second");
  await page.getByRole("button", { name: "Make active" }).click();
  await saveDoor.click();
  await expect(page.locator(".door-row")).toHaveCount(1);
  const stored = (await api(`doors/${door.id}/config`)).config;
  expect(stored.active).toBe(1);
  expect(stored.profiles[0]).toEqual({ name: "Relay", integration: "webhook", config });
  await page.goto(editor);
  await page.getByText("Second relay", { exact: true }).click();
  await profileName.fill("Renamed");
  await page.getByText("Relay", { exact: true }).click();
  await page.getByRole("button", { name: "Delete configuration" }).click();
  await page.getByText("Renamed", { exact: true }).click();
  await saveDoor.click();
  await expect(page.locator(".door-row")).toHaveCount(1);
  const updatedConfig = (await api(`doors/${door.id}/config`)).config;
  expect(updatedConfig.active).toBe(0);
  expect(updatedConfig.profiles).toHaveLength(1);
  expect(updatedConfig.profiles[0].name).toBe("Renamed");
  expect(updatedConfig.profiles[0].config).toEqual({
    ...config,
    url: "https://example.test/second?id=fixture-only",
  });
  expect(calls).toBe(2);
  await page.goto(editor);
  await page.getByText("Renamed", { exact: true }).click();
  await page.getByRole("button", { name: "Delete configuration" }).click();
  await saveDoor.click();
  await expect(page.locator(".door-row")).toContainText("Example door");
  expect((await api(`doors/${door.id}/config`)).config).toEqual({});
  expect(errors).toEqual([]);
  console.log(`Door behavior UI passed. Screenshots: ${directory}`);
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
}
