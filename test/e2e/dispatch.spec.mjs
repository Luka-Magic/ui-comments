// 受け入れテスト E1〜E6(docs/test-cases/ui-comments-dispatch.md)。境界: 試験用の素のページ + ブラウザ
// 送る先は偽のコマンド(本物の claude は動かさない)
import { test, expect } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setup, thread, me, claude } from "./setup.mjs";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "fake-dispatch.mjs");

let env;
let logDir;
let log;
test.beforeEach(async () => {
  logDir = mkdtempSync(path.join(tmpdir(), "uic-e2e-log-"));
  log = path.join(logDir, "dispatch.jsonl");
});
test.afterEach(async () => {
  await env?.close();
  rmSync(logDir, { recursive: true, force: true });
});

const withDispatch = () => setup({ dispatch: [process.execPath, FAKE, log, "0", "0"] });
const readLog = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const panel = (page) => page.getByRole("complementary", { name: "コメントのパネル" });
const foot = (page) => panel(page).locator(".p-foot");
const sendBtn = (page) => foot(page).getByRole("button", { name: "送信" });
const row = (page, n) => panel(page).locator(`.row[data-id="t-${String(n).padStart(4, "0")}"]`);
const AT = "2026-12-01T22:10:00+09:00";
const AT2 = "2026-12-01T22:20:00+09:00";

async function openPanel(page) {
  await page.goto(env.url + "/");
  await page.getByRole("button", { name: "コメント", exact: true }).click();
  await expect(panel(page)).toBeVisible();
}

test("E1 一覧の下の帯に Open の数と「送信」", async ({ page }) => {
  env = await withDispatch();
  env.seed(thread(1, [me("m1", AT, "右へ")]));
  env.seed(thread(2, [me("m2", AT, "色を変えて")]));
  env.seed(thread(3, [me("m3", AT, "大きく"), claude("m4", AT2, "大きくしました")]));
  await openPanel(page);
  await expect(foot(page)).toContainText("Open 2");
  await expect(sendBtn(page)).toHaveAttribute("aria-disabled", "false");
});

test("E2 一覧で「送信」すると Open が全部「実行中」になる", async ({ page }) => {
  env = await withDispatch();
  env.seed(thread(1, [me("m1", AT, "右へ")]));
  env.seed(thread(2, [me("m2", AT, "色を変えて")]));
  env.seed(thread(3, [me("m3", AT, "大きく"), claude("m4", AT2, "大きくしました")]));
  await openPanel(page);
  await sendBtn(page).click();
  for (const n of [1, 2]) {
    await expect(row(page, n)).toContainText("実行中");
    await expect(row(page, n).locator(".spin")).toBeVisible();
  }
  await expect(row(page, 3)).not.toContainText("実行中");
  await expect(foot(page)).toContainText("Running 2");
  await expect(sendBtn(page)).toHaveAttribute("aria-disabled", "true");
  await expect.poll(() => readLog().map((r) => r.env.UI_COMMENTS_NUMBERS)).toEqual(["1,2"]);
});

test("E3 スレッドの帯はそのスレッドの状態", async ({ page }) => {
  env = await withDispatch();
  env.seed(thread(1, [me("m1", AT, "右へ")]));
  env.seed(thread(2, [me("m2", AT, "色を変えて")]));
  await openPanel(page);
  await row(page, 1).click();
  await expect(foot(page)).toContainText("Open");
  await sendBtn(page).click();
  await expect(foot(page)).toContainText("Running");
  await expect(foot(page)).toContainText("実行中");
  await expect(foot(page).locator(".spin")).toBeVisible();
  // スレッドの画面から押しても、まだ送っていない Open はすべて送る(新しいスレッドの番号が知らせから漏れないように)
  await expect.poll(() => readLog().map((r) => r.env.UI_COMMENTS_NUMBERS)).toEqual(["1,2"]);
});

test("E4 Claude が返事をしたら Replied、書き足したら Open", async ({ page }) => {
  env = await withDispatch();
  env.seed(thread(1, [me("m1", AT, "右へ")]));
  await openPanel(page);
  await row(page, 1).click();
  await sendBtn(page).click();
  await expect(foot(page)).toContainText("Running");
  expect(env.cli("reply", "1", "右へ移しました").code).toBe(0);
  await expect(foot(page)).toContainText("Replied", { timeout: 10_000 });
  await expect(sendBtn(page)).toHaveAttribute("aria-disabled", "true");
  await panel(page).getByLabel("続けて書く").fill("あと色も");
  await panel(page).getByRole("button", { name: "書き込む" }).click();
  await expect(foot(page)).toContainText("Open");
  await expect(sendBtn(page)).toHaveAttribute("aria-disabled", "false");
});

test("E5 設定が無ければ「送信」を出さない", async ({ page }) => {
  env = await setup();
  env.seed(thread(1, [me("m1", AT, "右へ")]));
  await openPanel(page);
  await expect(foot(page)).toContainText("Open 1");
  await expect(foot(page).getByRole("button")).toHaveCount(0);
});

test("E6 動きを減らす設定では回さない", async ({ page }) => {
  env = await withDispatch();
  await page.emulateMedia({ reducedMotion: "reduce" });
  env.seed(thread(1, [me("m1", AT, "右へ")], { dispatchedAt: AT2 }));
  await openPanel(page);
  const spin = row(page, 1).locator(".spin");
  await expect(spin).toBeVisible();
  await expect(spin).toHaveCSS("animation-name", "none");
});
