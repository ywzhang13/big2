// 十三支配音不能是整段靜音（決策 91：鬼五龍 cat16 v1 切壞成整段靜音 −91 dB，測試沒抓到）
//   V1 public/tiles/thirteen/voice 底下每個 th-voice-*.mp3：ffmpeg volumedetect 的 max_volume 要高於 −40 dB
//   V2 偵測本身會抓：故意做一個靜音 mp3，一定要被判成靜音（否則這個測試形同虛設）
//   V3 鬼牌兩段（鬼五龍、鬼衝三）：max_volume 高於 −10 dB、長度 0.6～1.2 秒
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const results: string[] = [];
const ok = (c: boolean, m: string) => results.push(`${c ? "✅" : "❌"} ${m}`);
/** ffmpeg 量一個檔：最大音量（dB）和長度（秒） */
function measure(file: string): { max: number; dur: number } {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  const max = Number(/max_volume: (-?[\d.]+|-inf) dB/.exec(out)?.[1]?.replace("-inf", "-999") ?? NaN);
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(out);
  return { max, dur: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : NaN };
}
const silent = (m: { max: number }) => !(m.max > -40);

const DIR = "public/tiles/thirteen/voice";
const files = readdirSync(DIR).filter((f) => /^th-voice-.*\.mp3$/.test(f)).sort();
const bad = files.filter((f) => silent(measure(join(DIR, f))));
ok(files.length >= 18 && bad.length === 0, `V1 ${files.length} 個配音都有聲音（max_volume > −40 dB）${bad.length ? `；靜音：${bad.join("、")}` : ""}`);

const tmp = mkdtempSync(join(tmpdir(), "th-voice-silence-"));
try {
  const f = join(tmp, "th-voice-silent.mp3");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "0.9", "-c:a", "libmp3lame", "-b:a", "192k", f]);
  ok(silent(measure(f)), `V2 故意做的靜音檔會被抓到（max ${measure(f).max} dB）`);
} finally { rmSync(tmp, { recursive: true, force: true }); }

const S = await import("../components/thirteen/sfx");
for (const u of S.ghostVoiceList()) {
  const m = measure(`public${u}`);
  ok(m.max > -10 && m.dur >= 0.6 && m.dur <= 1.2, `V3 ${u.split("/").pop()}：max ${m.max} dB、長 ${m.dur.toFixed(2)} 秒（要 > −10 dB、0.6～1.2 秒）`);
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("❌"))) process.exit(1);
