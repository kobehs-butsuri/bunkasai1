import type { ReactNode } from "react"

interface FixedHomeSlideProps {
    title: string
    active: boolean
    // 縦の帯(page.tsx)に続けて並ぶスライド。位置と濃さは cinematic-transition 側が管理する。
    windowed?: boolean
    setRef: (element: HTMLDivElement | null) => void
    children: ReactNode
}

export default function FixedHomeSlide({ title, active, windowed = false, setRef, children }: FixedHomeSlideProps) {
    return (
        <section
            ref={setRef}
            aria-label={title}
            aria-hidden={!active}
            inert={!active}
            className={windowed ? "relative mt-6 flow-root first:mt-0" : "absolute inset-0 overflow-hidden bg-background"}
            style={windowed ? { pointerEvents: active ? "auto" : "none" } : { opacity: active ? 1 : 0, pointerEvents: active ? "auto" : "none" }}
        >
            {children}
        </section>
    )
}
