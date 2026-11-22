#!/usr/bin/env node
// Hallmark の sloplint は .js を読まないので、overlay.js の CSS と HTML の型を書き出して検査する。
//   node scripts/lint.mjs   (Hallmark が ~/.claude/skills/hallmark にあること)
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "overlay.js"), "utf8");
const css = /function CSS_TEXT\(\) \{\s*return `([\s\S]*?)`;/.exec(src)?.[1] ?? "";
const html = [...src.matchAll(/innerHTML = `([\s\S]*?)`;/g), ...src.matchAll(/return `(<(?:button|li|section|div)[\s\S]*?)`;/g)]
  .map((m) => m[1].replace(/\$\{[^}]*\}/g, ""))
  .join("\n");
const out = mkdtempSync(path.join(tmpdir(), "uic-lint-"));
writeFileSync(path.join(out, "overlay.css"), css.replace(":host { all: initial !important; }", "").replace(":host, :root", ":root"));
writeFileSync(path.join(out, "overlay.html"), `<!doctype html><html lang="ja"><head><title>ui-comments</title><meta name="description" content="lint"><link rel="stylesheet" href="overlay.css"></head><body>${html}</body></html>`);
const lint = path.join(process.env.HALLMARK_DIR ?? path.join(homedir(), ".claude", "skills", "hallmark"), "scripts", "sloplint.mjs");
const r = spawnSync(process.execPath, [lint, out, "--scope", "component"], { stdio: "inherit" });
process.exit(r.status ?? 1);
