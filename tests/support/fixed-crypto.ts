// 測試用：把安全亂數（secureRandomInt 讀的 crypto.getRandomValues）固定成 next()（0 ≤ x < 1），牌局每次跑都一樣。
// 只換 Uint32Array（洗牌、骰子、座位、房號用的），其他長度照真的；回傳還原函式。
export function fixCrypto(next: () => number): () => void {
  const c = globalThis.crypto;
  const real = c.getRandomValues.bind(c);
  const fake = (a: ArrayBufferView) => {
    if (!(a instanceof Uint32Array)) return real(a as Uint8Array<ArrayBuffer>);
    for (let i = 0; i < a.length; i++) a[i] = Math.floor(next() * 0x100000000);
    return a;
  };
  Object.defineProperty(c, "getRandomValues", { value: fake, configurable: true, writable: true });
  return () => { delete (c as { getRandomValues?: unknown }).getRandomValues; }; // 拿掉自己蓋的，露出原型上真的那個
}
