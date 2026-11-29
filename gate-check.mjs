// Fresh 8-check replica of the token-radar checks, run against a program
// output directory. Usage:
//   node gate-check.mjs --out out --input <snapshot.json> --repo .
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDossier } from "./vendor/makefun-board.ts";

const NODE = process.execPath;
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const outDir = arg("--out", "out");
const inputPath = arg("--input", "/input/snapshot.json");
const repo = arg("--repo", ".");

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} — ${detail}`);
}

const snap = JSON.parse(readFileSync(inputPath, "utf-8"));
const snapSlugs = new Set(snap.protocols.map((p) => p.slug));

// 1. dashboard_files
(function () {
  const dir = join(outDir, "dashboard");
  const files = [];
  (function walk(d) {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else files.push(p);
    }
  })(dir);
  const names = files.map((f) => f.slice(dir.length + 1));
  const badName = names.find((n) => !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(n) || n.split("/").some((part) => part.startsWith(".")));
  const totalBytes = files.reduce((s, f) => s + statSync(f).size, 0);
  let offender = "";
  for (const f of files) {
    const text = readFileSync(f, "utf-8");
    if (f.endsWith(".html") && /(?:href|src)\s*=\s*["']https?:\/\//i.test(text)) { offender = f; break; }
    if (f.endsWith(".css") && /url\(\s*["']?https?:\/\//i.test(text)) { offender = f; break; }
    if (f.endsWith(".js") && /(?:import\s+[^;]*from\s*["']|require\(\s*["']|import\(\s*["'])https?:\/\//i.test(text)) { offender = f; break; }
  }
  const ok = existsSync(join(dir, "index.html")) && files.some((f) => f.endsWith(".css")) && files.some((f) => f.endsWith(".js")) && files.length <= 400 && totalBytes <= 4 * 1024 * 1024 && !badName && !offender;
  check("dashboard_files", ok, `${files.length} files, ${totalBytes} B${badName ? ", bad name " + badName : ""}${offender ? ", network ref in " + offender : ""}`);
})();

// 2. board_file
const board = JSON.parse(readFileSync(join(outDir, "board.json"), "utf-8"));
(function () {
  const rows = board.rows;
  const bad = rows.find((r) => !snapSlugs.has(r.slug) || typeof r.name !== "string" || !r.name || !Number.isInteger(r.rank) || r.rank < 1 || !Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14 || !Array.isArray(r.farm_steps));
  const ok = Array.isArray(rows) && rows.length >= 100 && rows.length <= 4000 && !bad;
  check("board_file", ok, `${rows.length} rows${bad ? ", first bad: " + JSON.stringify(bad).slice(0, 120) : ""}`);
})();

// 3. sorted_by_value
(function () {
  const rows = [...board.rows].sort((a, b) => a.rank - b.rank);
  const ranksOk = rows.every((r, i) => r.rank === i + 1);
  let rising = false;
  for (let i = 1; i < rows.length; i++) if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) rising = true;
  const allSame = rows.every((r) => r.implied_value_usd === rows[0].implied_value_usd);
  check("sorted_by_value", ranksOk && !rising && !allSame, `ranks 1-${rows.length} ${ranksOk ? "exact" : "BROKEN"}, ${rising ? "rises" : "never rises"}, top ${rows[0].implied_value_usd}`);
})();

// 4. coverage
(function () {
  const have = new Set(board.rows.map((r) => r.slug));
  const missing = snap.watchlist.filter((s) => !have.has(s));
  check("coverage", missing.length === 0, `${snap.watchlist.length - missing.length}/${snap.watchlist.length} watchlist${missing.length ? ", missing " + missing.join(",") : ""}`);
})();

// 5. farm_steps
(function () {
  const bad = board.rows.find((r) => !Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12 || r.farm_steps.some((s) => typeof s !== "string" || s.trim().length < 20 || s.trim().length > 600));
  check("farm_steps", !bad, bad ? `bad steps on ${bad.slug}` : `${board.rows.length} rows x ${board.rows[0].farm_steps.length} steps, lengths ok`);
})();

// 6. screenshots
function pngSize(buf) {
  if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let off = 2;
  while (off < buf.length - 1) {
    if (buf[off] !== 0xff) return null;
    const marker = buf[off + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: buf.readUInt16BE(off + 5), w: buf.readUInt16BE(off + 7) };
    }
    const len = buf.readUInt16BE(off + 2);
    off += 2 + len;
  }
  return null;
}
(function () {
  const dir = join(outDir, "screenshots");
  const files = readdirSync(dir).filter((f) => !f.startsWith(".")).sort();
  let detail = `${files.length} files`;
  let ok = files.length >= 3 && files.length <= 4;
  for (const f of files) {
    const p = join(dir, f);
    const buf = readFileSync(p);
    const size = pngSize(buf) || jpegSize(buf);
    const kb = Math.round(buf.length / 1024);
    detail += `; ${f} ${kb} KiB ${size ? size.w + "x" + size.h : "UNREADABLE"}`;
    if (!size || buf.length > 512 * 1024 || Math.max(size.w, size.h) > 1440 || Math.min(size.w, size.h) < 800) ok = false;
  }
  check("screenshots", ok, detail);
})();

// 7. dossier_matches
(function () {
  const built = Buffer.from(buildDossier(outDir, { text_max_bytes: 65536 }));
  const onDisk = readFileSync(join(outDir, "dossier.json"));
  const same = built.equals(onDisk);
  check("dossier_matches", same && onDisk.length <= 1.5 * 1024 * 1024, `dossier ${onDisk.length} B, rebuilt ${built.length} B, ${same ? "byte-identical" : "DIFFERS"}`);
})();

// 8. determinism: two fresh runs, byte-identical trees
(function () {
  const nodeBin = process.env.NODE22 || NODE;
  const tmpA = "/tmp/chk-a";
  const tmpB = "/tmp/chk-b";
  for (const d of [tmpA, tmpB]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }
  const envA = { ...process.env, MAKEFUN_OUTPUT_DIR: tmpA };
  const envB = { ...process.env, MAKEFUN_OUTPUT_DIR: tmpB };
  execFileSync(nodeBin, ["main.ts", "--input", inputPath], { cwd: repo, env: envA, stdio: "pipe" });
  execFileSync(nodeBin, ["main.ts", "--input", inputPath], { cwd: repo, env: envB, stdio: "pipe" });
  const hashTree = (d) => {
    const out = [];
    (function walk(p, rel) {
      for (const f of readdirSync(p).sort()) {
        const fp = join(p, f);
        const rp = rel ? rel + "/" + f : f;
        if (statSync(fp).isDirectory()) walk(fp, rp);
        else out.push(rp + ":" + createHash("sha256").update(readFileSync(fp)).digest("hex"));
      }
    })(d, "");
    return createHash("sha256").update(out.join("\n")).digest("hex");
  };
  const ha = hashTree(tmpA);
  const hb = hashTree(tmpB);
  check("determinism", ha === hb, `run A ${ha.slice(0, 12)}… run B ${hb.slice(0, 12)}… ${ha === hb ? "identical" : "DIFFER"}`);
})();

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
