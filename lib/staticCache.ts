// 靜態素材長期快取（2026-11-01 省量：原本 Vercel 預設 max-age=0，每次開頁每個檔案都要再問一次，10 月約占總請求 34%）。
// 瀏覽器下載過一次就一年內不再發請求。⚠️ 代價：同一個檔名換內容，老玩家會一直看到舊檔——
// 換素材一律改檔名或加版本號（見 README「靜態素材快取」）；scripts/asset-hashes.mjs 和 tests/_save-requests.ts 會擋下「同檔名換內容」。
// PWA 圖示（/mahjong-app）、manifest、頁面、API 都不加。
export const IMMUTABLE_ASSET_DIRS = ["tiles", "mahjong-fx", "fonts", "lobby"] as const; // lobby：中式賭坊大廳（2026-12-01）
export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

/**
 * next.config 的 headers() 用。files＝scripts/immutable-assets.json 登記的檔案路徑（建置時由 next.config 讀進來）。
 * 只對確實存在、登記過的檔案一條一條加（2026-12-26 改）：原本用 /<dir>/:path* 萬用規則，找不到的檔回 404 也帶一年 immutable，
 * 瀏覽器和 CDN 會把那個 404 記一年（「幹」圖示破圖的可能原因：無直接紀錄證據，Vercel 請求紀錄不含靜態檔）。沒登記的檔不加＝照 Vercel 預設，不會被長期記住。
 */
export function immutableHeaders(files: readonly string[]) {
  return files.filter((f) => IMMUTABLE_ASSET_DIRS.some((d) => f.startsWith(`/${d}/`))).map((f) => {
    // 路徑直接當 source 用：只允許英數和 / . _ -，避免檔名裡的符號被當成比對語法
    if (!/^[A-Za-z0-9/._-]+$/.test(f)) throw new Error(`長期快取檔名只能用英數和 / . _ -：${f}`);
    return { source: f, headers: [{ key: "Cache-Control", value: IMMUTABLE_CACHE }] };
  });
}
