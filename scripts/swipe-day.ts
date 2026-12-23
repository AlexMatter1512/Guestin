import type { Page } from "@playwright/test";

export async function swipeDay(
  page: Page,
  direction: "left" | "right",
  peek?: () => Promise<void>,
) {
  await page.waitForFunction(
    () => document.elementFromPoint(260, 380)?.closest("main") != null,
  );
  const session = await page.context().newCDPSession(page);
  try {
    const start = direction === "left" ? 260 : 60;
    const step = direction === "left" ? -40 : 40;
    for (let i = 0; i <= 5; i++) {
      await session.send("Input.dispatchTouchEvent", {
        type: i === 0 ? "touchStart" : "touchMove",
        touchPoints: [{ x: start + i * step, y: 380 }],
      });
    }
    if (peek) await peek();
    await session.send("Input.dispatchTouchEvent", {
      type: peek ? "touchCancel" : "touchEnd",
      touchPoints: [],
    });
  } finally {
    await session.detach();
  }
}
