// 牌桌角落的局數標籤「1/8」（各款共用；從十三支抽出來）。className 給位置
import "./handsTag.css";

export default function HandsTag({ handNo, totalHands, className }: { handNo: number; totalHands: number; className: string }) {
  return <div className={`gl-hands ${className}`} aria-label={`第 ${handNo} 局，共 ${totalHands} 局`}>{handNo}/{totalHands}</div>;
}
