// レビュー指摘の再発防止(承認済み 47 件とは別に足したもの)
import { test, expect } from "@playwright/test";
import { setup, thread, me } from "./setup.mjs";

let env;
test.beforeEach(async () => { env = await setup(); });
test.afterEach(async () => { await env.close(); });

test("道具の入力欄で打った文字はアプリのキー操作に届かない", async ({ page }) => {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "右へ")]));
  await page.goto(env.url + "/");
  await page.evaluate(() => { window.keys = 0; window.addEventListener("keydown", () => { window.keys += 1; }); });
  await page.getByRole("button", { name: "コメント", exact: true }).click();
  await page.getByRole("complementary", { name: "コメントのパネル" }).getByRole("button", { name: /button「保存」/ }).click();
  await page.getByLabel("続けて書く").pressSequentially("wasd");
  await expect(page.getByLabel("続けて書く")).toHaveValue("wasd");
  expect(await page.evaluate(() => window.keys)).toBe(0);
});

test("書きかけの返事は、新着の確認で消えない", async ({ page }) => {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "右へ")]));
  await page.goto(env.url + "/");
  await page.getByRole("button", { name: "コメント", exact: true }).click();
  await page.getByRole("complementary", { name: "コメントのパネル" }).getByRole("button", { name: /button「保存」/ }).click();
  await page.getByLabel("続けて書く").fill("書きかけ");
  await page.getByRole("region", { name: "スレッド" }).locator(".msgs").click();
  expect(env.cli("reply", "1", "見ました").code).toBe(0);
  await expect(page.getByText("見ました")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel("続けて書く")).toHaveValue("書きかけ");
});

test("4000 字を超える本文は書き込む前に止まり、道具はオフラインにならない", async ({ page }) => {
  await page.goto(env.url + "/");
  await page.getByRole("button", { name: "コメント", exact: true }).click();
  const b = await page.locator("#save").boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const composer = page.getByRole("dialog", { name: "コメントを書く" });
  await composer.getByLabel("本文").fill("あ".repeat(4001));
  await composer.getByRole("button", { name: "書き込む" }).click();
  await expect(composer.getByRole("alert")).toContainText("4000 字まで");
  await expect(page.getByText("コメントのサーバーにつながりません")).toHaveCount(0);
});

test("書き込み欄は透けず、タッチの端末では見えている範囲の下端に出る", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false });
  const page = await ctx.newPage();
  await page.goto(env.url + "/");
  await page.getByRole("button", { name: "コメント", exact: true }).click();
  const b = await page.locator("#save").boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const composer = page.getByRole("dialog", { name: "コメントを書く" });
  await expect(composer).toBeVisible();
  const bg = await composer.evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");
  const box = await composer.boundingBox();
  expect(box.y + box.height).toBeGreaterThan(820 - 40);
  await ctx.close();
});
