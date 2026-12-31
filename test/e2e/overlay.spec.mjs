// 受け入れテスト P1〜P20(docs/test-cases/ui-comments.md)。境界: 試験用の素のページ + ブラウザ
import { test, expect } from "@playwright/test";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setup, thread, me, claude, SAVE } from "./setup.mjs";

let env;
test.beforeEach(async () => { env = await setup(); });
test.afterEach(async () => { await env.close(); });

const fab = (page) => page.getByRole("button", { name: "コメント", exact: true });
const panel = (page) => page.getByRole("complementary", { name: "コメントのパネル" });
const composer = (page) => page.getByRole("dialog", { name: "コメントを書く" });
const center = async (page, sel) => {
  const b = await page.locator(sel).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function openMode(page, url = env.url + "/") {
  await page.goto(url);
  await fab(page).click();
  await expect(panel(page)).toBeVisible();
}
async function writeOn(page, sel, text) {
  const c = await center(page, sel);
  await page.mouse.click(c.x, c.y);
  await composer(page).getByLabel("本文").fill(text);
  await composer(page).getByRole("button", { name: "書き込む" }).click();
}

test("P1 ユーザーはボタンでコメントの状態に入れる", async ({ page }) => {
  await openMode(page);
  await expect(page.getByText("コメントの状態 ― 要素をタップ / なぞって指す")).toBeVisible();
  const c = await center(page, "#save");
  await page.mouse.click(c.x, c.y);
  await expect(page.locator("#count")).toHaveText("0");
});

test("P2 ユーザーは要素を指して書ける", async ({ page }) => {
  await openMode(page);
  const c = await center(page, "#save");
  await page.mouse.move(c.x, c.y);
  await expect(page.getByText("button「保存」", { exact: true }).first()).toBeVisible();
  await writeOn(page, "#save", "右へ");
  const row = panel(page).getByRole("button", { name: /button「保存」/ });
  await expect(row).toContainText("1");
  const pin = page.locator("[data-pin='1']");
  await expect(pin).toBeVisible();
  const pb = await pin.boundingBox();
  const sb = await page.locator("#save").boundingBox();
  expect(pb.x + pb.width / 2).toBeGreaterThan(sb.x + sb.width / 2); // ボタンの右側
  expect(pb.y).toBeLessThan(sb.y + sb.height / 2); // ボタンの上側
});

test("P3 ユーザーはなぞってまとめて指せる", async ({ page }) => {
  await openMode(page);
  const a = await center(page, "#b1");
  const c = await center(page, "#b3");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(a.x + ((c.x - a.x) * i) / 20, a.y);
  await page.mouse.up();
  await expect(composer(page)).toContainText("3 つの要素");
  const chips = composer(page).locator(".chip");
  await expect(chips).toHaveText(["button「3D」", "button「平面図」", "button「視点を戻す」"]);
});

test("P4 少しだけ動いたドラッグは 1 つを指す", async ({ page }) => {
  await openMode(page);
  const c = await center(page, "#save");
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 5, c.y);
  await page.mouse.up();
  await expect(composer(page).locator(".chip")).toHaveText(["button「保存」"]);
});

test("P5 3D 表示は 1 つの要素として指せる", async ({ page }) => {
  await openMode(page);
  const c = await center(page, "canvas");
  await page.mouse.click(c.x, c.y);
  await expect(composer(page).locator(".chip")).toHaveText(["canvas「3D 表示」"]);
});

test("P6 ユーザーは発言ごとの時刻を見られる", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-19T01:52:00+09:00"));
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "昨日の発言"), me("m2", "2026-11-19T01:50:00+09:00", "今日の発言")]));
  await openMode(page);
  await panel(page).getByRole("button", { name: /button「保存」/ }).click();
  const view = page.getByRole("region", { name: "スレッド" });
  await expect(view.getByText("11/18 22:10")).toBeVisible();
  await expect(view.getByText("01:50", { exact: true })).toBeVisible();
});

test("P7 編集・削除は Claude の返事より後の自分の発言にだけ出る", async ({ page }) => {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "一つ目"), claude("m2", "2026-11-18T23:00:00+09:00", "返事"), me("m3", "2026-11-18T23:10:00+09:00", "三つ目")]));
  await openMode(page);
  await panel(page).getByRole("button", { name: /button「保存」/ }).click();
  const view = page.getByRole("region", { name: "スレッド" });
  await expect(view.getByRole("button", { name: "編集" })).toHaveCount(1);
  await expect(view.getByRole("button", { name: "削除" })).toHaveCount(1);
  await expect(view.locator("[data-mid='m3']").getByRole("button", { name: "編集" })).toBeVisible();
});

test("P8 ユーザーは消した発言を元に戻せる", async ({ page }) => {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "一つ目"), me("m2", "2026-11-18T22:12:00+09:00", "二つ目"), me("m3", "2026-11-18T22:14:00+09:00", "三つ目")]));
  await openMode(page);
  await panel(page).getByRole("button", { name: /button「保存」/ }).click();
  const view = page.getByRole("region", { name: "スレッド" });
  await view.locator("[data-mid='m2']").getByRole("button", { name: "削除" }).click();
  await expect(page.getByText("発言を消しました")).toBeVisible();
  await expect(view.locator(".msg .text")).toHaveText(["一つ目", "三つ目"]);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(view.locator(".msg .text")).toHaveText(["一つ目", "二つ目", "三つ目"]);
});

test("P9 ユーザーは解決にして、解決済みにまとめられる", async ({ page }) => {
  await openMode(page);
  await writeOn(page, "#save", "右へ");
  await panel(page).getByRole("button", { name: /button「保存」/ }).click();
  await page.getByRole("button", { name: "解決にする" }).click();
  await page.getByRole("button", { name: "一覧へ" }).click();
  await expect(panel(page).getByRole("button", { name: /button「保存」/ })).toHaveCount(0);
  await expect(page.locator("[data-pin='1']")).toHaveCount(0);
  await panel(page).getByRole("button", { name: /解決済み 1/ }).click();
  await panel(page).getByRole("button", { name: /button「保存」/ }).click();
  await page.getByRole("button", { name: "取り消す" }).click();
  await page.getByRole("button", { name: "一覧へ" }).click();
  await expect(panel(page).getByRole("button", { name: /解決済み/ })).toHaveCount(0);
  await expect(page.locator("[data-pin='1']")).toBeVisible();
});

test("P10 まだ無いときは案内が出る", async ({ page }) => {
  await openMode(page);
  await expect(panel(page).getByText("このページのコメントはまだありません")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "要素を指す" })).toBeVisible();
});

test("P11 Claude の返事が届くとトーストとバッジで分かる", async ({ page }) => {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "右へ")]));
  await page.goto(env.url + "/");
  await expect(fab(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(env.cli("reply", "1", "右へ移しました").code).toBe(0);
  await expect(page.locator(".toast").getByText("Claude から返事")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".badge")).toHaveText("1", { timeout: 10_000 });
});

test("P12 直した返事は目立つトーストになる", async ({ page }) => {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "右へ")]));
  await page.goto(env.url + "/");
  await expect(fab(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(env.cli("reply", "1", "直しました", "--fixed", "--commit", "a3f9c21").code).toBe(0);
  const toast = page.locator(".toast.fixed");
  await expect(toast.getByText("直しました").first()).toBeVisible({ timeout: 10_000 });
});

test("P13 スレッドを開くとバッジが減る", async ({ page }) => {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "右へ"), claude("m2", "2026-11-18T23:00:00+09:00", "返事")]));
  await page.goto(env.url + "/");
  await expect(page.locator(".badge")).toHaveText("1");
  await fab(page).click();
  await panel(page).getByRole("button", { name: /button「保存」/ }).click();
  await expect(page.locator(".badge")).toBeHidden();
});

async function openOtherPageThread(page) {
  env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "別ページの話")], { page: "/other.html", target: [{ label: "button「別ページのボタン」", selector: "#other", text: "別ページのボタン" }] }));
  await openMode(page);
  return panel(page).getByRole("button", { name: /別ページのボタン/ });
}

test("P14 別のページで書いたスレッドは灰色で、押すとその場で開く", async ({ page }) => {
  const row = await openOtherPageThread(page);
  await expect(row).toHaveAttribute("data-missing", "true");
  expect(Number(await row.evaluate((e) => getComputedStyle(e).opacity))).toBeLessThan(1);
  await expect(row.locator(".path")).toHaveCSS("text-decoration-line", "underline");
  await row.click();
  await expect(panel(page).getByRole("region", { name: "スレッド" })).toBeVisible();
  await expect(panel(page).getByText("/other.html で書いたコメント")).toBeVisible();
  await expect(panel(page).getByText("別ページの話")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
});

test("P21 ユーザーは「このページへ移る」で書いたページへ移れる", async ({ page }) => {
  const row = await openOtherPageThread(page);
  await row.click();
  await panel(page).getByRole("button", { name: "このページへ移る" }).click();
  await expect(page).toHaveURL(/\/other\.html$/);
});

test("P15 サーバーが止まっていても書きかけは残る", async ({ page }) => {
  await openMode(page);
  await env.stopApi();
  await writeOn(page, "#save", "止まっている間に書いた");
  await expect(panel(page).getByText("コメントのサーバーにつながりません")).toBeVisible({ timeout: 10_000 });
  await env.startApi();
  await panel(page).getByRole("button", { name: "もう一度つなぐ" }).click();
  await expect(panel(page).getByRole("button", { name: /button「保存」/ })).toBeVisible({ timeout: 10_000 });
  expect(readdirSync(path.join(env.dir, "threads")).length).toBe(1);
});

test("P16 ユーザーは Esc / 終了でコメントの状態を抜けられる", async ({ page }) => {
  await openMode(page);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(page.getByText("コメントの状態 ― 要素をタップ / なぞって指す")).toBeHidden();
  await page.locator("#save").click();
  await expect(page.locator("#count")).toHaveText("1");
});

test("P17 ユーザーはボタンを動かせて、位置が残る", async ({ page }) => {
  await page.goto(env.url + "/");
  const grip = page.getByRole("button", { name: "コメントボタンを動かす" });
  const g = await grip.boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(200, 300, { steps: 10 });
  await page.mouse.up();
  const before = await fab(page).boundingBox();
  await page.reload();
  const after = await fab(page).boundingBox();
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  expect(after.x).toBeLessThan(400);
});

test("丸いボタンをつかんで iframe の上を通しても動かせて、コメントの状態にはならない", async ({ page }) => {
  await page.goto(env.url + "/");
  await page.evaluate(() => {
    const f = document.createElement("iframe");
    f.srcdoc = "<body>x</body>";
    f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
    document.body.append(f);
  });
  const b = await fab(page).boundingBox();
  await page.mouse.move(b.x + 26, b.y + 26);
  await page.mouse.down();
  await page.mouse.move(326, 226, { steps: 3 });
  await page.mouse.up();
  const after = await fab(page).boundingBox();
  expect(Math.abs(after.x - 300)).toBeLessThan(2);
  expect(Math.abs(after.y - 200)).toBeLessThan(2);
  await expect(fab(page)).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(600, 500); // 離したあとは付いてこない
  expect((await fab(page).boundingBox()).x).toBe(after.x);
  await fab(page).click();
  await expect(fab(page)).toHaveAttribute("aria-pressed", "true");
});

test("P18 iPad 縦向きではパネルが全画面になり、三本線でたたむと指せる", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await openMode(page);
  const box = await panel(page).boundingBox();
  expect(Math.round(box.width)).toBe(820);
  await panel(page).getByRole("button", { name: "一覧をたたむ" }).click();
  await expect(panel(page)).toBeHidden();
  const c = await center(page, "#save");
  await page.mouse.click(c.x, c.y);
  await expect(composer(page).locator(".chip")).toHaveText(["button「保存」"]);
});

test("P22 たたんだパネルを、帯の「一覧」で開き直せる", async ({ page }) => {
  await page.goto(env.url + "/");
  await page.addStyleTag({ content: "#save { position: fixed; right: 40px; top: 300px; margin: 0; }" });
  await fab(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "画面で指す" })).toHaveCount(0);
  await panel(page).getByRole("button", { name: "一覧をたたむ" }).click();
  await expect(panel(page)).toBeHidden();
  const c = await center(page, "#save");
  await page.mouse.click(c.x, c.y);
  await expect(composer(page).locator(".chip")).toHaveText(["button「保存」"]);
  await composer(page).getByRole("button", { name: "やめる" }).click();
  await page.getByRole("button", { name: "一覧", exact: true }).click();
  await expect(panel(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "一覧", exact: true })).toBeHidden();
});

test("P19 キーボードで選んだとき枠が見える", async ({ page }) => {
  await page.goto(env.url + "/");
  let focused = false;
  for (let i = 0; i < 12 && !focused; i++) {
    await page.keyboard.press("Tab");
    focused = await fab(page).evaluate((el) => el.matches(":focus-visible"));
  }
  expect(focused).toBe(true);
  await expect(fab(page)).toHaveCSS("outline-width", "2px");
});

test("P20 ページ側のスタイルに影響されない", async ({ page }) => {
  await page.goto(env.url + "/");
  await page.addStyleTag({ content: "* { color: red !important; font-size: 40px !important; }" });
  await fab(page).click();
  const title = panel(page).getByText("コメント", { exact: true });
  await expect(title).not.toHaveCSS("color", "rgb(255, 0, 0)");
  await expect(title).not.toHaveCSS("font-size", "40px");
});

// スマホでは、キーボードが開くと resize が起き、3 秒ごとの読み込みも走る。そのたびに欄が入れ替わるとキーボードが閉じる
test.describe("P23 スマホで書いている欄は、画面の大きさの変化や読み込みで入れ替わらない", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  async function mark(page, sel) {
    // 欄の要素に印を付け、あとで同じ要素かを確かめる
    await page.locator(sel).first().evaluate((n) => { n.dataset.p23 = "same"; });
  }
  async function same(page, sel) {
    return page.locator(sel).first().evaluate((n) => n.dataset.p23 === "same");
  }

  test("返事の欄は、resize のあとも同じ要素でフォーカスが残る", async ({ page }) => {
    env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "一つ目")]));
    await openMode(page);
    await panel(page).getByRole("button", { name: /button「保存」/ }).tap();
    const reply = panel(page).locator(".reply-box");
    await reply.tap();
    await reply.pressSequentially("書きかけ");
    await mark(page, ".reply-box");
    await page.setViewportSize({ width: 390, height: 500 });
    await page.waitForTimeout(300);
    expect(await same(page, ".reply-box")).toBe(true);
    await expect(reply).toBeFocused();
  });

  test("返事の欄は、読み込みで中身が変わっても書いている間は入れ替わらず、離れたら新しい発言が出る", async ({ page }) => {
    env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "一つ目")]));
    await openMode(page);
    await panel(page).getByRole("button", { name: /button「保存」/ }).tap();
    const reply = panel(page).locator(".reply-box");
    await reply.tap();
    await reply.pressSequentially("書きかけ");
    await mark(page, ".reply-box");
    env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "一つ目"), claude("m2", "2026-11-18T23:00:00+09:00", "届いた返事")]));
    await page.waitForTimeout(3600);
    expect(await same(page, ".reply-box")).toBe(true);
    await expect(reply).toBeFocused();
    await expect(reply).toHaveValue("書きかけ");
    await reply.blur();
    await expect(panel(page).getByText("届いた返事")).toBeVisible();
    await expect(reply).toHaveValue("書きかけ");
  });

  test("編集の欄も、resize のあと同じ要素のまま", async ({ page }) => {
    env.seed(thread(1, [me("m1", "2026-11-18T22:10:00+09:00", "一つ目"), claude("m2", "2026-11-18T23:00:00+09:00", "返事"), me("m3", "2026-11-18T23:10:00+09:00", "三つ目")]));
    await openMode(page);
    await panel(page).getByRole("button", { name: /button「保存」/ }).tap();
    await panel(page).getByRole("button", { name: "編集" }).tap();
    const edit = panel(page).locator(".edit-box");
    await edit.tap();
    await mark(page, ".edit-box");
    await page.setViewportSize({ width: 390, height: 500 });
    await page.waitForTimeout(300);
    expect(await same(page, ".edit-box")).toBe(true);
    await expect(edit).toBeFocused();
  });

  test("新しく書く欄も、resize と読み込みのあと同じ要素のまま", async ({ page }) => {
    await openMode(page);
    await panel(page).getByRole("button", { name: "一覧をたたむ" }).tap();
    const c = await center(page, "#save");
    await page.touchscreen.tap(c.x, c.y);
    const body = composer(page).getByLabel("本文");
    await body.tap();
    await mark(page, ".composer textarea");
    await page.setViewportSize({ width: 390, height: 500 });
    await page.waitForTimeout(3600);
    expect(await same(page, ".composer textarea")).toBe(true);
    await expect(body).toBeFocused();
  });
});
