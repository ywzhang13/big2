// 中式賭坊大廳的素材（老闆 2026-12-01 生圖、小宜〈賭坊大廳v2／v3〉排版）。
// 換高解析度背景（大廳 3840×2160、大老二／麻將 3832×1642、十三支 3548×1774）：放新檔（檔名換成 .v2，長期快取規則不准同名換內容），
// 改這裡的 src 和 ar（寬÷高）就好；版面全部照比例算，招牌座標用圖片比例定位，不用改 CSS。
export type LobbyBg = {
  src: string;
  /** 圖片寬÷高 */
  ar: number;
  /** 桌機左右最多共裁掉的比例（超過就縮小圖、下方補底色） */
  cap: number;
  /** 填滿時多出來的高度，上方裁掉的比例（0＝靠上、0.8＝主要裁天空） */
  ay: number;
  /** 補底和載入前的底色（同色系，不閃白） */
  base: string;
  /** 招牌內框（圖片座標比例：左、上、右、下） */
  sign?: readonly [number, number, number, number];
  /** 招牌（匾額）外框，不含上方吊鏈、下方垂飾（圖片座標比例：左、上、右、下；決策 308 右上帳號列要讓開它） */
  frame?: readonly [number, number, number, number];
};

const box = (w: number, h: number, l: number, t: number, r: number, b: number) => [l / w, t / h, r / w, b / h] as const;

export const LOBBY_BG = {
  casino: { src: "/lobby/lobby-casino.v1.webp", ar: 1633 / 911, cap: 0.06, ay: 0.8, base: "#1b1716" },
  big2: { src: "/lobby/lobby-big2.v1.webp", ar: 1916 / 821, cap: 0.16, ay: 0, base: "#1c1814", sign: box(1916, 821, 832, 50, 1098, 120), frame: box(1916, 821, 817, 37, 1111, 132) },
  mahjong: { src: "/lobby/lobby-mahjong.v1.webp", ar: 1916 / 821, cap: 0.16, ay: 0, base: "#1c1713", sign: box(1916, 821, 836, 45, 1098, 116), frame: box(1916, 821, 821, 32, 1110, 127) },
  thirteen: { src: "/lobby/lobby-thirteen.v1.webp", ar: 1774 / 887, cap: 0.16, ay: 0, base: "#171413", sign: box(1774, 887, 730, 32, 1044, 95), frame: box(1774, 887, 714, 19, 1060, 105) },
  // 撿紅點（2026-12-09）：v2＝老闆新圖「古風酒館牌局與五張公牌」縮成 1774×879；招牌內框從原圖金框量（內框 702～1082、10～96）、
  // 四邊各縮 9／7／9／6 px（和 v1 同樣的內縮）再照 1774/1782 換算。v1 檔案保留（長期快取不刪）
  pickred: { src: "/lobby/lobby-pickred.v2.webp", ar: 1774 / 879, cap: 0.16, ay: 0, base: "#1b1614", sign: box(1774, 879, 707, 16, 1068, 90), frame: box(1774, 879, 691, 3, 1084, 102) },
} satisfies Record<string, LobbyBg>;

/** 標題字圖（老闆的書法字，小宜去背、做金色）：金色用在娛樂城大廳，墨色寫在遊戲大廳招牌上 */
export const TITLE = {
  casino: { gold: "/lobby/title-gold-casino.v1.webp", alt: "阿瑋娛樂城" },
  big2: { gold: "/lobby/title-gold-big2.v1.webp", ink: "/lobby/title-ink-big2.v1.webp", alt: "大老二" },
  mahjong: { gold: "/lobby/title-gold-mahjong.v1.webp", ink: "/lobby/title-ink-mahjong.v1.webp", alt: "台灣麻將" },
  thirteen: { gold: "/lobby/title-gold-thirteen.v1.webp", ink: "/lobby/title-ink-thirteen.v1.webp", alt: "十三支" },
  pickred: { gold: "/lobby/title-gold-pickred.v1.webp", ink: "/lobby/title-ink-pickred.v1.webp", alt: "撿紅點" },
} as const;
