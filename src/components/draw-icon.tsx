"use client"

import { useEffect, useRef, type ReactNode } from "react"

export interface DrawStep {
  /** 対象要素の data-path の値 */
  name: string
  /** 開始・終了(0〜1、全体時間に対する比率)。線の描画区間 / 線がなければ塗りのワイプ区間 */
  start: number
  end: number
  /** 線がある場合の塗りのフェード終了時刻(0〜1)。省略時は end + (end-start)*0.5 */
  fillEnd?: number
  /** 線がない場合の塗りのワイプ角度(度)。0 = 左→右、90 = 上→下。省略時は 0 */
  angle?: number
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
// 減速(ease-out cubic)
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3)
let uid = 0

/** svg 内の data-path 要素を steps に従ってアニメーションさせる。delay(秒)の間は初期状態(非表示)を保つ。戻り値は停止関数。 */
export function runIconDraw(svg: SVGSVGElement, steps: DrawStep[], duration: number, delay = 0): () => void {
  const NS = "http://www.w3.org/2000/svg"
  svg.querySelectorAll("defs[data-draw]").forEach((n) => n.remove())
  const defs = document.createElementNS(NS, "defs")
  defs.setAttribute("data-draw", "")
  svg.prepend(defs)

  const items = steps.flatMap((step) => {
    const el = svg.querySelector<SVGGraphicsElement>(`[data-path="${step.name}"]`)
    if (!el) return []
    el.removeAttribute("clip-path")
    el.style.strokeDasharray = ""
    el.style.strokeDashoffset = ""
    el.style.strokeOpacity = ""
    el.style.fillOpacity = ""
    const cs = getComputedStyle(el)
    const hasStroke = cs.stroke !== "none" && parseFloat(cs.strokeWidth) > 0
    const hasFill = cs.fill !== "none"
    let rect: SVGRectElement | null = null
    let length = 0
    if (hasStroke) {
      el.setAttribute("pathLength", "1") // 長さを1に正規化して 0〜1 で扱う
    } else if (hasFill) {
      // 塗りだけの要素: バウンディングボックスの中心で回した矩形クリップを、回転後の x 方向に伸ばす
      const box = el.getBBox()
      const cx = box.x + box.width / 2
      const cy = box.y + box.height / 2
      length = Math.hypot(box.width, box.height) + 2
      const id = `draw-clip-${++uid}`
      const clip = document.createElementNS(NS, "clipPath")
      clip.setAttribute("id", id)
      rect = document.createElementNS(NS, "rect")
      rect.setAttribute("x", String(cx - length / 2))
      rect.setAttribute("y", String(cy - length / 2))
      rect.setAttribute("height", String(length))
      rect.setAttribute("width", "0")
      rect.setAttribute("transform", `rotate(${step.angle ?? 0} ${cx} ${cy})`)
      clip.appendChild(rect)
      defs.appendChild(clip)
      el.setAttribute("clip-path", `url(#${id})`)
    }
    return [{ step, el, hasStroke, hasFill, rect, length }]
  })

  const frame = (t: number) => {
    for (const { step, el, hasStroke, hasFill, rect, length } of items) {
      const span = Math.max(1e-6, step.end - step.start)
      const p = easeOut((t - step.start) / span)
      if (hasStroke) {
        el.style.strokeDasharray = "1 1"
        el.style.strokeDashoffset = String(1 - p)
        el.style.strokeOpacity = p > 0 ? "1" : "0"
        if (hasFill) {
          const fillEnd = step.fillEnd ?? Math.min(1, step.end + span * 0.5)
          el.style.fillOpacity = String(easeOut((t - step.end) / Math.max(1e-6, fillEnd - step.end)))
        }
      } else if (hasFill && rect) {
        rect.setAttribute("width", String(length * p))
      }
    }
  }

  frame(0)
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    frame(1)
    return () => {}
  }
  const startedAt = performance.now()
  let raf = 0
  const tick = (now: number) => {
    const t = clamp01((now - startedAt - delay * 1000) / (duration * 1000))
    frame(t)
    if (t < 1) raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(raf)
}

interface DrawIconProps {
  viewBox: string
  /** data-path="名前" を付けた path / circle などを渡す */
  children: ReactNode
  /** useMemo か定数で渡すこと(変わるたびに再生される) */
  steps: DrawStep[]
  /** 総時間(秒) */
  duration: number
  /** この値が変わると再生し直す */
  playKey?: number | string
  className?: string
}

export default function DrawIcon({ viewBox, children, steps, duration, playKey, className }: DrawIconProps) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    return runIconDraw(svg, steps, duration)
  }, [steps, duration, playKey])
  return (
    <svg ref={ref} viewBox={viewBox} className={className} fill="none" aria-hidden="true">
      {children}
    </svg>
  )
}
