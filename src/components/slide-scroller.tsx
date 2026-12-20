import type { ReactNode } from "react"

// ホームの開催情報〜フッターの本体。円(章バッジ)を避けて置く。
// 内容が長いときは、帯ごと縦に動いて読み進める(cinematic-transition.tsx がスクロールを制御する)。
// --fx-pad-left は円の右側から始めるための余白で、cinematic-transition.tsx が窓に設定する。
export default function SlideScroller({ children }: { children: ReactNode }) {
    return <div style={{ marginLeft: "var(--fx-pad-left, 0px)" }}>{children}</div>
}
