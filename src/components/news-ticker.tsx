"use client"

import Link from "next/link"
import { useEffect, useMemo, useState, type RefObject } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { Megaphone } from "lucide-react"
import newsData from "@/data/news.json"

interface News {
    title: string
    date: string
}

const TICKER_COUNT = 5
const TICKER_INTERVAL_MS = 4000

// ヒーロー下の円弧の帯に、最新ニュースのタイトルを順に表示する。
// タイトルは下から上へ移動しながら現れ、そのまま上へ抜けて退場する。
// 円弧(WebGL の canvas, z-30)より手前に出すため z-35 で固定配置する。
// 帯の中央の高さに合わせた位置は、ヒーローの円弧の形(cinematic-transition.tsx)に依存する。
export default function NewsTicker({ active, tickerRef }: { active: boolean; tickerRef: RefObject<HTMLDivElement | null> }) {
    const reducedMotion = useReducedMotion()
    const [index, setIndex] = useState(0)

    // /news#id の id は latest-news.tsx と同じ規則(古い順の連番)。
    const items = useMemo(
        () =>
            [...(newsData.news as News[])]
                .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
                .map((item, i) => ({ title: item.title, id: `news-${String(i + 1).padStart(3, "0")}` }))
                .reverse()
                .slice(0, TICKER_COUNT),
        [],
    )

    useEffect(() => {
        if (!active || items.length < 2) return
        const timer = window.setInterval(() => setIndex((current) => (current + 1) % items.length), TICKER_INTERVAL_MS)
        return () => window.clearInterval(timer)
    }, [active, items.length])

    const item = items[index]
    if (!item) return null

    return (
        <div
            ref={tickerRef}
            aria-hidden={!active}
            inert={!active}
            className="fixed inset-x-0 bottom-[calc(44px+4dvh)] z-35 flex justify-start ml-[max(2rem,calc((100vw-80rem)/2))] max-w-7xl md:bottom-[calc(20px+4dvh)]"
        >
            <div data-intro="ticker" className="relative h-10 w-full max-w-2xl overflow-hidden">
                <div className="flex h-full items-center gap-2 text-sm font-bold text-white!">
                    <Megaphone className="size-5 shrink-0" aria-hidden="true" />
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.div
                            key={item.id}
                            className="absolute left-7 right-0 top-0 flex h-full items-center"
                            initial={reducedMotion ? { opacity: 0 } : { y: "100%", opacity: 0 }}
                            animate={{ y: 0, opacity: 1 }}
                            exit={reducedMotion ? { opacity: 0 } : { y: "-100%", opacity: 0 }}
                            transition={{ duration: 0.5, ease: "easeOut" }}
                        >
                            <Link href={`/news#${item.id}`} className="max-w-full truncate">
                                {item.title}
                            </Link>
                        </motion.div>
                    </AnimatePresence>
                </div>
            </div>
        </div>
    )
}
