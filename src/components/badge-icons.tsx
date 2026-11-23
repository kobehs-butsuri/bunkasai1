import type { DrawStep } from "./draw-icon"

// 線あり: stroke="#fff" fill="none"(線だけ) / 線+塗り: fill="#fff" を併記 / 塗りだけ: stroke="none"
const S = `stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"`
const line = (name: string, d: string) => `<path data-path="${name}" d="${d}" ${S} fill="none"/>`
const solid = (name: string, d: string, color = "#fff") => `<path data-path="${name}" d="${d}" stroke="none" fill="${color}"/>`

export const badgeIconDuration = 1.4 // 秒

export const badgeIcons: Record<number, { markup: (accent: string) => string; steps: DrawStep[] }> = {
  // 開催情報
  1: {
    markup: () => line("frame", "M8 12h32v28H8z") + line("bar", "M8 20h32") + line("ringL", "M16 7v8") + line("ringR", "M32 7v8") + solid("mark", "M15 27h8v8h-8z"),
    steps: [
      { name: "frame", start: 0, end: 0.5 },
      { name: "bar", start: 0.25, end: 0.55 },
      { name: "ringL", start: 0.35, end: 0.6 },
      { name: "ringR", start: 0.4, end: 0.65 },
      { name: "mark", start: 0.55, end: 1, angle: 45 },
    ],
  },
  // ニュース
  2: {
    markup: () => line("sheet", "M10 9h28v30H10z") + line("l1", "M16 17h16") + line("l2", "M16 24h16") + line("l3", "M16 31h8") + solid("block", "M28 28h5v5h-5z"),
    steps: [
      { name: "sheet", start: 0, end: 0.5 },
      { name: "l1", start: 0.3, end: 0.6 },
      { name: "l2", start: 0.4, end: 0.7 },
      { name: "l3", start: 0.5, end: 0.8 },
      { name: "block", start: 0.65, end: 1, angle: 0 },
    ],
  },
  // アクセス
  3: {
    markup: (accent) =>
      `<path data-path="pin" d="M24 43C24 43 10 29 10 19a14 14 0 0 1 28 0C38 29 24 43 24 43Z" ${S} fill="#fff"/>` +
      solid("dot", "M24 14a5 5 0 1 0 0.01 0Z", accent),
    steps: [
      { name: "pin", start: 0, end: 0.55, fillEnd: 0.85 },
      { name: "dot", start: 0.6, end: 1, angle: 90 },
    ],
  },
  // リンク
  4: {
    markup: () => line("shaft", "M13 35L35 13") + line("head", "M19 13h16v16") + line("base", "M10 41h28") + solid("dot", "M10 10h5v5h-5z"),
    steps: [
      { name: "shaft", start: 0, end: 0.5 },
      { name: "head", start: 0.35, end: 0.7 },
      { name: "base", start: 0.5, end: 0.85 },
      { name: "dot", start: 0.7, end: 1, angle: 45 },
    ],
  },
}