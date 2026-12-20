"use client"

import React, {Suspense, useCallback, useEffect, useMemo, useRef, useState} from "react"
import Link from "next/link"
import {MapSVG} from "@/components/map"
import festivalData from "@/data/festival.json"
import useMobile from "@/hooks/use-mobile"
import {ActionMenuButton} from "@/components/action-menu";
import { MapSearch } from "@/components/map-search"
import roomLabelsData from "@/data/map.json"
import { MapPin } from "lucide-react"
import {useSearchParams} from "next/dist/client/components/navigation";
import {Garden, Volunteer} from "@/data/types";

interface Exhibition {
    id: string
    name: string
    organization: string
    type: string
    description: string
    roomId: string
}

export default function Content() {
    return (
        <Suspense>
            <MapContent/>
        </Suspense>
    )
}
function MapContent() {
    const MIN_SCALE_RATIO = 0.6

    const searchParams = useSearchParams()
    const initialRoomId = searchParams.get('id') || undefined
    const [hoveredRoomId, setHoveredRoomId] = useState<string | null>(null)
    const [mousePos, setMousePos] = useState({ x: 0, y: 0 })
    const [showPopup, setShowPopup] = useState(false)
    const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
    const isMobile = useMobile()

    const [scale, setScale] = useState(1)
    const [baseScale, setBaseScale] = useState(1)
    const [position, setPosition] = useState({ x: 0, y: 0 })
    const scaleRef = useRef(1)
    const baseScaleRef = useRef(1)
    const positionRef = useRef({ x: 0, y: 0 })
    const [isDragging, setIsDragging] = useState(false)
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 })
    const [touchStartPos, setTouchStartPos] = useState({ x: 0, y: 0 })
    const [hasMoved, setHasMoved] = useState(false)
    const [possibleToDrag, setPossibleToDrag] = useState(false)
    const containerRef = useRef<HTMLDivElement>(null)
    const mapRef = useRef<HTMLDivElement>(null)
    const lastTouchDistance = useRef<number | null>(null)
    const lastTouchCenter = useRef<{ x: number; y: number } | null>(null)
    const initialPinchScale = useRef<number | null>(null)
    const initialPinchPosition = useRef<{ x: number; y: number } | null>(null)
    const [isInitialized, setIsInitialized] = useState(false)
    const [isScreenModeChanged, setIsScreenModeChanged] = useState(false)

    const [activeLayer, setActiveLayer] = useState(5)
    const [floorSlideOffset, setFloorSlideOffset] = useState(0)
    const [floorSlideReady, setFloorSlideReady] = useState(false)
    const [showTopPreview, setShowTopPreview] = useState(true)
    const [showBottomPreview, setShowBottomPreview] = useState(true)
    const [isZoomSnapping, setIsZoomSnapping] = useState(false)
    const [is3DTransitioning, setIs3DTransitioning] = useState(false)
    const zoomSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const overscrollSettledRef = useRef(false)
    const overscrollSettledAtRef = useRef(0)
    const pinchStartedAtMinimumRef = useRef(false)
    const pinchHadEffectiveZoomRef = useRef(false)

    const nonePerformanceEvents = useMemo(() => {
        return [
            ...(festivalData.exhibitions as Exhibition[]),
            ...(festivalData.gardens as Garden[]),
            ...(festivalData.volunteers as Volunteer[])
        ]
    }, [])

    const [isLoadingCache, setIsLoadingCache] = useState(true)
    const [roomLayerCache, setRoomLayerCache] = useState<Map<string, number>>(new Map())
    const [pinnedRoomId, setPinnedRoomId] = useState<string | null>(null)
    const roomLabels = roomLabelsData as Record<string, string | { label: string; keywords?: string[] }>
    // Only expose rooms that exist on one of the retained floor maps.
    const availableRoomLabels = useMemo(
        () => Object.fromEntries(Object.entries(roomLabels).filter(([roomId]) => roomLayerCache.has(roomId))),
        [roomLabels, roomLayerCache]
    )
    const [pinnedRoomMapPosition, setPinnedRoomMapPosition] = useState<{ x: number; y: number } | null>(null)

    const getExhibitionsByRoomId = useCallback((roomId: string): Exhibition[] | Garden[] | Volunteer[] => {
        return activeLayer != 5 ? nonePerformanceEvents.filter(exh => exh.roomId === roomId) : []
    }, [activeLayer, nonePerformanceEvents])

    const getExhibitionByRoomId = useCallback((roomId: string): Exhibition | Garden | Volunteer | undefined => {
        return activeLayer != 5 ? getExhibitionsByRoomId(roomId)[0] : undefined
    }, [activeLayer, getExhibitionsByRoomId])

    const updateScale = (v: number) => { scaleRef.current = v; setScale(v) }
    const updateBaseScale = (v: number) => { baseScaleRef.current = v; setBaseScale(v) }
    const updatePosition = (v: { x: number; y: number }) => { positionRef.current = v; setPosition(v) }
    const rubberBandScale = (candidate: number, minimum: number) => candidate >= minimum
        ? candidate
        : minimum - minimum * 0.8 * (1 - Math.exp(-(minimum - candidate) / minimum))
    const snapZoomToMinimum = () => {
        const minimum = baseScaleRef.current * MIN_SCALE_RATIO
        overscrollSettledRef.current = false
        setIsZoomSnapping(true)
        updateScale(minimum)
        if (zoomSnapTimerRef.current) clearTimeout(zoomSnapTimerRef.current)
        zoomSnapTimerRef.current = setTimeout(() => {
            setIsZoomSnapping(false)
            overscrollSettledRef.current = true
            overscrollSettledAtRef.current = Date.now()
        }, 400)
    }
    const enter3D = () => {
        if (zoomSnapTimerRef.current) clearTimeout(zoomSnapTimerRef.current)
        overscrollSettledRef.current = false
        setIsZoomSnapping(false)
        setIs3DTransitioning(true)
        setActiveLayer(5)
        setIsScreenModeChanged(true)
        setFloorSlideReady(false)
        setFloorSlideOffset(0)
        setTimeout(() => setIs3DTransitioning(false), 450)
    }

    const selectFloor = (layer: number) => {
        setPinnedRoomId(null)
        setPinnedRoomMapPosition(null)
        clearUrlParams()
        if (zoomSnapTimerRef.current) clearTimeout(zoomSnapTimerRef.current)
        overscrollSettledRef.current = false
        setIsZoomSnapping(false)
        if (layer >= 0 && layer <= 4) updateScale(baseScaleRef.current)
        if (layer !== activeLayer && layer >= 0 && layer <= 4) {
            const direction = activeLayer === 5 ? (layer >= 3 ? -1 : 1) : (layer > activeLayer ? -1 : 1)
            setFloorSlideReady(false)
            setFloorSlideOffset(direction * 28)
            requestAnimationFrame(() => requestAnimationFrame(() => {
                setFloorSlideReady(true)
                setFloorSlideOffset(0)
            }))
        } else {
            setFloorSlideReady(false)
            setFloorSlideOffset(0)
        }
        setActiveLayer(layer)
        setIsScreenModeChanged(true)
    }

    const constrainPosition = (x: number, y: number) => {
        if (!containerRef.current || !mapRef.current) return { x, y }

        const containerRect = containerRef.current.getBoundingClientRect()
        const currentScale = scaleRef.current

        const mapRect = mapRef.current.getBoundingClientRect()
        const mapOriginalWidth = mapRect.width / currentScale
        const mapOriginalHeight = mapRect.height / currentScale

        const mapWidth = mapOriginalWidth * currentScale
        const mapHeight = mapOriginalHeight * currentScale

        // Calculate each axis independently. Always preserve enough pan range
        // to reveal every part of the map that extends beyond the viewport.
        // Add a small extra margin that grows smoothly with the overflow.
        const getAxisBounds = (containerSize: number, mapSize: number) => {
            const overflow = Math.max(0, mapSize - containerSize)
            const center = (containerSize - mapSize) / 2
            const minimumPanRange = overflow / 2
            const easingDistance = containerSize * 0.2
            const maximumExtraMargin = containerSize * 0.1
            const extraMargin = maximumExtraMargin * (overflow / (overflow + easingDistance))
            const panRange = minimumPanRange + extraMargin

            return {
                min: center - panRange,
                max: center + panRange,
            }
        }

        const xBounds = getAxisBounds(containerRect.width, mapWidth)
        const yBounds = getAxisBounds(containerRect.height, mapHeight)

        return {
            x: Math.max(xBounds.min, Math.min(xBounds.max, x)),
            y: Math.max(yBounds.min, Math.min(yBounds.max, y)),
        }
    }

    const zoomToRoomCached = useCallback(async (roomId: string) => {
        if (!mapRef.current || !containerRef.current) return

        const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

        await nextFrame()
        await nextFrame()
        await nextFrame()
        await nextFrame()
        await nextFrame()
        await nextFrame()

        const targetLayer = roomLayerCache.get(roomId)
        if (targetLayer === undefined) {
            console.error(`Room ${roomId} not found in cache`)
            return
        }

        if (activeLayer !== targetLayer) {
            setActiveLayer(targetLayer)
            setIsScreenModeChanged(true)
            await nextFrame()
            await nextFrame()
            await nextFrame()
            await nextFrame()
        }

        const waitForElement = async (id: string, timeout = 3000): Promise<HTMLElement | null> => {
            const startTime = Date.now()

            let element = document.getElementById(id)
            if (element) return element

            return new Promise((resolve) => {
                const checkInterval = setInterval(() => {
                    element = document.getElementById(id)

                    if (element) {
                        clearInterval(checkInterval)
                        resolve(element)
                    } else if (Date.now() - startTime > timeout) {
                        clearInterval(checkInterval)
                        resolve(null)
                    }
                }, 50)
            })
        }

        const roomElement = await waitForElement(roomId)

        if (!roomElement) {
            console.error(`Room element ${roomId} not found in DOM after waiting`)
            return
        }

        const container = containerRef.current
        const containerRect = container.getBoundingClientRect()

        const roomRect = roomElement.getBoundingClientRect()
        const pinX = roomRect.left + roomRect.width / 2 - containerRect.left
        const pinY = roomRect.top + roomRect.height / 2 - containerRect.top

        const pinMapX = (pinX - positionRef.current.x) / scaleRef.current
        const pinMapY = (pinY - positionRef.current.y) / scaleRef.current

        setPinnedRoomMapPosition({ x: pinMapX, y: pinMapY })

        const currentRoomWidth = roomRect.width
        const currentRoomHeight = roomRect.height
        const originalRoomWidth = currentRoomWidth / scaleRef.current
        const originalRoomHeight = currentRoomHeight / scaleRef.current

        const minScale = baseScaleRef.current * MIN_SCALE_RATIO

        const targetScale = Math.max(minScale, Math.min(
    								(containerRect.width * 0.4) / originalRoomWidth,
    								(containerRect.height * 0.4) / originalRoomHeight,
    								baseScaleRef.current * 3
    							))

        const newX = containerRect.width / 2 - pinMapX * targetScale
        const newY = containerRect.height / 2 - pinMapY * targetScale

        const map = mapRef.current
        const mapRect = map.getBoundingClientRect()

        const mapWidthOriginal = mapRect.width / scaleRef.current
        const mapHeightOriginal = mapRect.height / scaleRef.current

        const newMapWidth = mapWidthOriginal * targetScale
        const newMapHeight = mapHeightOriginal * targetScale

        const constrainedX =
            newMapWidth > containerRect.width
                ? Math.max(containerRect.width - newMapWidth, Math.min(0, newX))
                : newX

        const constrainedY =
            newMapHeight > containerRect.height
                ? Math.max(containerRect.height - newMapHeight, Math.min(0, newY))
                : newY

        if (mapRef.current) {
            mapRef.current.style.transition = 'transform 0.5s ease-in-out'
        }

        updateScale(targetScale)
        updatePosition({ x: constrainedX, y: constrainedY })

        setTimeout(() => {
            if (mapRef.current) {
                mapRef.current.style.transition = ''
            }
        }, 500)
    }, [roomLayerCache, activeLayer])

    const handleSearchSelect = useCallback((roomId: string) => {
        setPinnedRoomId(roomId)
        zoomToRoomCached(roomId)
    }, [zoomToRoomCached])

    const clearUrlParams = useCallback(() => {
        if (typeof window !== 'undefined') {
            const url = new URL(window.location.href)
            url.searchParams.delete('id')
            window.history.replaceState({}, '', url.pathname)
        }
    }, [])

    useEffect(() => {
        if (!pinnedRoomId && hasProcessedInitialRoom.current) {
            clearUrlParams()
        }
    }, [pinnedRoomId, clearUrlParams])

    useEffect(() => {
        if (!isInitialized) return
        if (roomLayerCache.size > 0) return

        const buildCache = async () => {
            const cache = new Map<string, number>()

            for (let layer = 0; layer <= 4; layer++) {
                setActiveLayer(layer)
                await new Promise(resolve => setTimeout(resolve, 100))

                const elements = mapRef.current?.querySelectorAll('[id]')
                elements?.forEach(el => {
                    const id = el.id
                    if (id && !cache.has(id)) {
                        cache.set(id, layer)
                    }
                })
            }

            setRoomLayerCache(cache)
            setActiveLayer(5)
            setIsScreenModeChanged(true)

            await new Promise(resolve => setTimeout(resolve, 100))
            setIsLoadingCache(false)
        }

        buildCache()
    }, [isInitialized, roomLayerCache.size])

    const hasProcessedInitialRoom = useRef(false)
    useEffect(() => {
    if (!isInitialized) return
    if (isLoadingCache) return
    if (roomLayerCache.size === 0) return
    if (!initialRoomId) return
    if (hasProcessedInitialRoom.current) return
    if (pinnedRoomId === initialRoomId) return
    if (!roomLayerCache.has(initialRoomId)) return

    hasProcessedInitialRoom.current = true
    handleSearchSelect(initialRoomId)
}, [isInitialized, isLoadingCache, roomLayerCache, initialRoomId, pinnedRoomId, handleSearchSelect])

    useEffect(() => {
        if (!containerRef.current || !mapRef.current) return

        const container = containerRef.current
        const map = mapRef.current

        const mapRect = map.getBoundingClientRect()
		const pinRoomId = pinnedRoomId ?? initialRoomId
        const containerRect = container.getBoundingClientRect()

        if (containerRect.width === 0 || containerRect.height === 0) return

        if (!isInitialized) {
            const MARGIN_RATIO_X = 0.1
            const MARGIN_RATIO_Y = 0.15
            const effectiveWidth = containerRect.width * (1 - MARGIN_RATIO_X * 2)
            const effectiveHeight = containerRect.height * (1 - MARGIN_RATIO_Y * 2)

            const scaleX = (activeLayer === 5 ? containerRect.width : effectiveWidth) / mapRect.width
            const scaleY = (activeLayer === 5 ? containerRect.height : effectiveHeight) / mapRect.height
            const newScale = activeLayer === 5
                ? (containerRect.width >= containerRect.height ? scaleY : scaleX)
                : Math.min(scaleX, scaleY)

            updateBaseScale(newScale)
            updateScale(newScale)
            updatePosition({
                x: (containerRect.width - mapRect.width * newScale) / 2,
                y: (containerRect.height - mapRect.height * newScale) / 2,
            })
            setIsInitialized(true)
            setIsScreenModeChanged(false)
            return
        }

        if (isScreenModeChanged) {
			const roomElement = pinRoomId
    			? document.getElementById(pinRoomId)
			    : null

            const currentZoomRatio = scaleRef.current / baseScaleRef.current

            const MARGIN_RATIO_X = 0.1
            const MARGIN_RATIO_Y = 0.15
            const effectiveWidth = containerRect.width * (1 - MARGIN_RATIO_X * 2)
            const effectiveHeight = containerRect.height * (1 - MARGIN_RATIO_Y * 2)

            const mapOriginalWidth = mapRect.width / scaleRef.current
            const mapOriginalHeight = mapRect.height / scaleRef.current

            const scaleX = (activeLayer === 5 ? containerRect.width : effectiveWidth) / mapOriginalWidth
            const scaleY = (activeLayer === 5 ? containerRect.height : effectiveHeight) / mapOriginalHeight
            const newBaseScale = activeLayer === 5
                ? (containerRect.width >= containerRect.height ? scaleY : scaleX)
                : Math.min(scaleX, scaleY)

            const newScale = activeLayer === 5 ? newBaseScale : newBaseScale * currentZoomRatio

            const newMapWidth = mapOriginalWidth * newScale
            const newMapHeight = mapOriginalHeight * newScale

            const newX = (containerRect.width - newMapWidth) / 2
            const newY = (containerRect.height - newMapHeight) / 2

            const left = containerRect.width / 2
            const top = containerRect.height / 2
            const bottom = containerRect.height / 2 - newMapHeight
            const right = containerRect.width / 2 - newMapWidth

            const constrainedX = activeLayer === 5 ? (containerRect.width - newMapWidth) / 2 : (newMapWidth > containerRect.width
                ? Math.max(right, Math.min(left, newX))
                : (containerRect.width - newMapWidth) / 2)
            const constrainedY = activeLayer === 5 ? (containerRect.height - newMapHeight) / 2 : (newMapHeight > containerRect.height
                ? Math.max(bottom, Math.min(top, newY))
                : (containerRect.height - newMapHeight) / 2)

            updateBaseScale(newBaseScale)
            updateScale(newScale)
            updatePosition({ x: constrainedX, y: constrainedY })
            setIsScreenModeChanged(false)

			let pinMapPosition: { x: number; y: number } | null = null

			if (roomElement) {
				const finalX = constrainedX
				const finalY = constrainedY
				const finalScale = newScale
    			const rect = roomElement.getBoundingClientRect()

    			const pinX = rect.left + rect.width / 2 - containerRect.left
    			const pinY = rect.top + rect.height / 2 - containerRect.top

    			pinMapPosition = {
        			x: (pinX - finalX) / finalScale,
        			y: (pinY - finalY) / finalScale,
    			}
			}

			if (pinMapPosition) {
    			setPinnedRoomMapPosition(pinMapPosition)
			}
        }
    }, [isInitialized, isScreenModeChanged])

    useEffect(() => {
        if (activeLayer < 0 || activeLayer > 4 || !containerRef.current || !mapRef.current) {
            setShowTopPreview(true)
            setShowBottomPreview(true)
            return
        }

        const containerRect = containerRef.current.getBoundingClientRect()
        const mapRect = mapRef.current.getBoundingClientRect()
        const edgeThreshold = 64
        const isZoomedIn = scale / Math.max(baseScale, 0.001) >= 2.4

        setShowTopPreview(!isZoomedIn && mapRect.top - containerRect.top > edgeThreshold)
        setShowBottomPreview(!isZoomedIn && containerRect.bottom - mapRect.bottom > edgeThreshold)
    }, [activeLayer, position, scale, baseScale])

    useEffect(() => {
        const handleGlobalMouseUp = () => {
            if (isDragging) {
                setIsDragging(false)
                setHasMoved(false)
                setDragStart({ x: 0, y: 0 })
            }
        }

        if (isDragging) {
            window.addEventListener('mouseup', handleGlobalMouseUp)
            return () => window.removeEventListener('mouseup', handleGlobalMouseUp)
        }
    }, [isMobile, isDragging])

    const handleRoomClick = useCallback((roomId: string) => {
        const exhs = getExhibitionsByRoomId(roomId)
        if (exhs.length === 0) return

        if (exhs.length === 1 && !isMobile) {
            window.location.href = `/event/${exhs[0].id}`
        } else {
            setSelectedRoomId(roomId)
            setShowPopup(true)
        }
    }, [getExhibitionsByRoomId, isMobile])

    const handleRoomTouch = useCallback((roomId: string) => {
        const exhs = getExhibitionsByRoomId(roomId)
        if (exhs.length === 0) return

        setSelectedRoomId(roomId)
        setShowPopup(true)
    }, [getExhibitionsByRoomId])

    useEffect(() => {
        const container = containerRef.current
        if (!container) return

        const handleWheel = (e: WheelEvent) => {
            e.preventDefault()
            if (activeLayer === 5) return
            const now = Date.now()
            const isFloor = activeLayer >= 0 && activeLayer <= 4
            const bs = baseScaleRef.current
            const minScale = bs * MIN_SCALE_RATIO
            if (isFloor && e.deltaY > 0 && overscrollSettledRef.current && now - overscrollSettledAtRef.current >= 1000) {
                enter3D()
                return
            }
            overscrollSettledRef.current = false
            setIsZoomSnapping(false)
            if (zoomSnapTimerRef.current) clearTimeout(zoomSnapTimerRef.current)
            const rect = container.getBoundingClientRect()
            const mouseX = e.clientX - rect.left
            const mouseY = e.clientY - rect.top
            const pos = positionRef.current
            const sc = scaleRef.current
            const beforeX = (mouseX - pos.x) / sc
            const beforeY = (mouseY - pos.y) / sc
            const maxScale = bs * 4
            const delta = e.deltaY > 0 ? 0.9 : 1.1
            const rawScale = Math.min(maxScale, sc * delta)
            const newScale = isFloor ? rubberBandScale(rawScale, minScale) : Math.max(minScale, rawScale)
            updatePosition(constrainPosition(mouseX - beforeX * newScale, mouseY - beforeY * newScale))
            updateScale(newScale)
            if (isFloor && rawScale < minScale) {
                zoomSnapTimerRef.current = setTimeout(() => snapZoomToMinimum(), 300)
            } else {
                overscrollSettledRef.current = false
            }
        }

        container.addEventListener('wheel', handleWheel, { passive: false })

        return () => {
            container.removeEventListener('wheel', handleWheel)
        }
    }, [activeLayer])

    const handleMouseDown = (e: React.MouseEvent) => {
        e.preventDefault()
        const pos = positionRef.current
        setDragStart({
            x: e.clientX - pos.x,
            y: e.clientY - pos.y,
        })
        setTouchStartPos({ x: e.clientX, y: e.clientY })
        setHasMoved(false)
    }

    const handleMouseMove = (e: React.MouseEvent) => {
        if (e.buttons === 0) {
            setIsDragging(false)
            setHasMoved(false)
            setDragStart({ x: 0, y: 0 })
            if (!isMobile) {
                setMousePos({ x: e.clientX, y: e.clientY })
                let element: Element | null = e.target as SVGElement
                while (element && element !== (e.currentTarget as Element)) {
                    if (element.id && getExhibitionByRoomId(element.id)) {
                        setHoveredRoomId(element.id)
                        return
                    }
                    element = element.parentElement
                }
                setHoveredRoomId(null)
            }
            return
        }

        if (dragStart.x !== 0 || dragStart.y !== 0 || isDragging) {
            const moveDistance = Math.hypot(
                e.clientX - touchStartPos.x,
                e.clientY - touchStartPos.y
            )
            if (moveDistance > 5) {
                if (!isDragging) {
                    setIsDragging(true)
                }
                setHasMoved(true)
                const newX = e.clientX - dragStart.x
                const newY = e.clientY - dragStart.y

                const constrained = constrainPosition(newX, newY)
                updatePosition(constrained)
            }
        }
    }

    const handleMouseUp = (e: React.MouseEvent) => {
        if (!hasMoved) {
            let element: Element | null = document.elementFromPoint(e.clientX, e.clientY)
            while (element && element !== containerRef.current) {
                if (element.id && getExhibitionByRoomId(element.id)) {
                    e.preventDefault()
                    e.stopPropagation()
                    handleRoomClick(element.id)
                    break
                }
                element = element.parentElement
            }
        }

        setIsDragging(false)
        setHasMoved(false)
        setDragStart({ x: 0, y: 0 })
    }

    useEffect(() => {
        const container = containerRef.current
        if (!container) return

        let centerHistory: Array<{ x: number; y: number }> = []
        const HISTORY_SIZE = 10

        const handleTouchStart = (e: TouchEvent) => {
            if (e.touches.length === 1 || e.touches.length === 2) {
                const pos = positionRef.current
                setDragStart({
                    x: e.touches[0].clientX - pos.x,
                    y: e.touches[0].clientY - pos.y,
                })
                setTouchStartPos({
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY
                })
                setIsDragging(false)
                setHasMoved(false)
                setPossibleToDrag(true)
                if (e.touches.length === 1) return

                const touch1 = e.touches[0]
                const touch2 = e.touches[1]
                lastTouchDistance.current = Math.hypot(
                    touch2.clientX - touch1.clientX,
                    touch2.clientY - touch1.clientY
                )

                const rect = container.getBoundingClientRect()

                const centerX = (touch1.clientX + touch2.clientX) / 2 - rect.left
                const centerY = (touch1.clientY + touch2.clientY) / 2 - rect.top
                lastTouchCenter.current = {x: centerX, y: centerY}

                centerHistory = [{x: centerX, y: centerY}]

                initialPinchScale.current = scaleRef.current
                initialPinchPosition.current = { x: pos.x, y: pos.y }
                const pinchMinimum = baseScaleRef.current * MIN_SCALE_RATIO
                pinchStartedAtMinimumRef.current =
                    activeLayer >= 0 && activeLayer <= 4 &&
                    overscrollSettledRef.current &&
                    scaleRef.current <= pinchMinimum * 1.001
                pinchHadEffectiveZoomRef.current = false
            }
        }

        const handleTouchMove = (e: TouchEvent) => {
            if (e.touches.length === 2 && lastTouchDistance.current !== null && lastTouchCenter.current && initialPinchScale.current !== null && initialPinchPosition.current !== null) {
                if (activeLayer === 5) { e.preventDefault(); return }
                const touch1 = e.touches[0]
                const touch2 = e.touches[1]
                const distance = Math.hypot(
                    touch2.clientX - touch1.clientX,
                    touch2.clientY - touch1.clientY
                )

                const rect = container.getBoundingClientRect()

                const currentCenterX = (touch1.clientX + touch2.clientX) / 2 - rect.left
                const currentCenterY = (touch1.clientY + touch2.clientY) / 2 - rect.top

                centerHistory.push({ x: currentCenterX, y: currentCenterY })
                if (centerHistory.length > HISTORY_SIZE) {
                    centerHistory.shift()
                }

                const avgCenterX = centerHistory.reduce((sum, c) => sum + c.x, 0) / centerHistory.length
                const avgCenterY = centerHistory.reduce((sum, c) => sum + c.y, 0) / centerHistory.length

                const minScale = baseScaleRef.current * MIN_SCALE_RATIO
                const maxScale = baseScaleRef.current * 4

                const scaleRatio = distance / lastTouchDistance.current
                const rawScale = Math.min(maxScale, initialPinchScale.current * scaleRatio)
                if (rawScale > minScale * 1.001) {
                    pinchHadEffectiveZoomRef.current = true
                    overscrollSettledRef.current = false
                }
                if (
                    activeLayer >= 0 && activeLayer <= 4 &&
                    pinchStartedAtMinimumRef.current &&
                    !pinchHadEffectiveZoomRef.current &&
                    rawScale < minScale * 0.999
                ) {
                    enter3D()
                    e.preventDefault()
                    return
                }
                const newScale = activeLayer >= 0 && activeLayer <= 4
                    ? rubberBandScale(rawScale, minScale)
                    : Math.max(minScale, rawScale)

                const centerDeltaX = avgCenterX - lastTouchCenter.current.x
                const centerDeltaY = avgCenterY - lastTouchCenter.current.y

                const beforeX = (lastTouchCenter.current.x - initialPinchPosition.current.x) / initialPinchScale.current
                const beforeY = (lastTouchCenter.current.y - initialPinchPosition.current.y) / initialPinchScale.current

                const newX = lastTouchCenter.current.x - beforeX * newScale + centerDeltaX
                const newY = lastTouchCenter.current.y - beforeY * newScale + centerDeltaY

                const constrained = constrainPosition(newX, newY)

                setIsDragging(true)
                updatePosition(constrained)
                updateScale(newScale)
                e.preventDefault();
            } else if (e.touches.length === 1 && (dragStart.x !== 0 || dragStart.y !== 0 || isDragging)) {
                const moveDistance = Math.hypot(
                    e.touches[0].clientX - touchStartPos.x,
                    e.touches[0].clientY - touchStartPos.y
                )
                if (moveDistance > 5) {
                    setIsDragging(true)
                    e.preventDefault();
                    setHasMoved(true)
                    const newX = e.touches[0].clientX - dragStart.x
                    const newY = e.touches[0].clientY - dragStart.y

                    const constrained = constrainPosition(newX, newY)
                    updatePosition(constrained)
                }
            }
        }

        const handleTouchEnd = (e: TouchEvent) => {
            if (e.touches.length < 2) {
                lastTouchDistance.current = null
                lastTouchCenter.current = null
                initialPinchScale.current = null
                initialPinchPosition.current = null
                pinchStartedAtMinimumRef.current = false
                pinchHadEffectiveZoomRef.current = false
                centerHistory = []

                if (e.touches.length === 1) {
                    const pos = positionRef.current
                    setDragStart({
                        x: e.touches[0].clientX - pos.x,
                        y: e.touches[0].clientY - pos.y,
                    })
                    setTouchStartPos({
                        x: e.touches[0].clientX,
                        y: e.touches[0].clientY
                    })
                    setIsDragging(true)
                    setHasMoved(true)
                    setPossibleToDrag(true)
                } else {
                    setPossibleToDrag(false)
                }
            }

            if (e.touches.length === 0) {
                if (activeLayer >= 0 && activeLayer <= 4 && scaleRef.current < baseScaleRef.current * MIN_SCALE_RATIO) {
                    snapZoomToMinimum()
                }
                if (!hasMoved && possibleToDrag) {
                    const touch = e.changedTouches[0]
                    let current: Element | null = document.elementFromPoint(touch.clientX, touch.clientY)
                    while (current && current !== containerRef.current) {
                        if (current.id && getExhibitionByRoomId(current.id)) {
                            e.preventDefault()
                            e.stopPropagation()
                            handleRoomTouch(current.id)
                            break
                        }
                        current = current.parentElement
                    }
                }
                setIsDragging(false)
                setHasMoved(false)
                setDragStart({ x: 0, y: 0 })
                setPossibleToDrag(false)
            }
        }

        container.addEventListener('touchstart', handleTouchStart, { passive: false })
        container.addEventListener('touchmove', handleTouchMove, { passive: false })
        container.addEventListener('touchend', handleTouchEnd, { passive: false })

        return () => {
            container.removeEventListener('touchstart', handleTouchStart)
            container.removeEventListener('touchmove', handleTouchMove)
            container.removeEventListener('touchend', handleTouchEnd)
        }
    }, [isDragging, dragStart, touchStartPos, hasMoved, possibleToDrag, getExhibitionByRoomId, handleRoomClick, handleRoomTouch, activeLayer])

    const selectedExhibitions = selectedRoomId ? getExhibitionsByRoomId(selectedRoomId) : []
    const hoveredExhibitions  = hoveredRoomId  ? getExhibitionsByRoomId(hoveredRoomId)  : []

    return (
        <div className="w-full max-w-7xl mx-auto h-[calc(100dvh-100px)] md:h-[calc(100dvh-84px)] flex flex-col">
            <div className="w-full px-4 py-3 bg-card border-b h-16 border-accent-light shrink-0 flex items-center gap-3">
                <div className="flex-1 min-w-0"><MapSearch
                    onSelectRoom={handleSearchSelect}
                    onRemoveSelect={() => {
                        setPinnedRoomId(null)
                        setPinnedRoomMapPosition(null)
                        clearUrlParams()
                    }}
                    roomLabels={availableRoomLabels}
                    pinnedRoomId={pinnedRoomId}
                    exhibitions={nonePerformanceEvents}
                /></div>
                <div className="shrink-0">
                    <ActionMenuButton index={activeLayer} items={[
                        { label: "本館地階", icon: <><code>0F</code></>, onClick: () => selectFloor(0) },
                        { label: "本館1階", icon: <><code>1F</code></>, onClick: () => selectFloor(1) },
                        { label: "本館2階(別館1階)", icon: <><code>2F</code></>, onClick: () => selectFloor(2) },
                        { label: "本館3階(別館2階)", icon: <><code>3F</code></>, onClick: () => selectFloor(3) },
                        { label: "本館4階(別館3階)", icon: <><code>4F</code></>, onClick: () => selectFloor(4) },
                        { label: "立体図", icon: <>3D</>, onClick: () => selectFloor(5) },
                    ]} buttonLabel={"Layers"}/>
                </div>
            </div>

            <div
                className="w-full flex-1 min-h-0 overflow-hidden relative bg-card border-y border-accent-light"
                ref={containerRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={() => {
                    setIsDragging(false)
                    setHasMoved(false)
                    if (!isMobile)
                        setHoveredRoomId(null)
                }}
                style={{
                    touchAction: isDragging ? 'none' : 'pan-x pan-y',
                    cursor: !isMobile && hoveredRoomId && hoveredExhibitions.length > 0 ? "pointer" : (isDragging ? 'grabbing' : 'default'),
                }}
            >
                {isLoadingCache && (
                    <div className="absolute inset-0 bg-card/90 backdrop-blur-sm flex items-center justify-center z-30">
                        <div className="flex flex-col items-center gap-4">
                            <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
                            <p className="text-lg font-medium">マップを読み込んでいます...</p>
                        </div>
                    </div>
                )}

                <div
                    ref={mapRef}
                    className="transition-all w-fit h-fit"
                    style={{
                        userSelect: 'none',
                        transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
                        transformOrigin: '0 0',
                        transition: isDragging ? "none" : (isZoomSnapping || is3DTransitioning ? "transform 400ms ease-out" : "none"),
                        opacity: isLoadingCache ? 0.3 : 1,
                    }}
                    onClick={(e) => {
                        if (activeLayer !== 5) return
                        let group: Element | null = e.target as Element
                        while (group && group !== e.currentTarget) {
                            const match = group.id.match(/^_([0-4])$/)
                            if (group.tagName.toLowerCase() === "g" && match) {
                                selectFloor(Number(match[1]))
                                return
                            }
                            group = group.parentElement
                        }
                    }}
                >
                    <div
                        className="relative w-fit h-fit"
                        style={{ transform: `translateY(${floorSlideOffset}px)`, transition: floorSlideReady ? "transform 260ms ease-out" : "none" }}
                    >
                        {activeLayer === 5 ? (
                            <div className="relative w-fit h-fit">
                                <MapSVG layer={5} />
                            </div>
                        ) : (
                            <div style={{ transform: activeLayer >= 0 && activeLayer <= 4 ? "skewX(-10deg)" : "none", transformOrigin: "center center" }}>
                                <MapSVG layer={activeLayer} />
                            </div>
                        )}
                    </div>

                    {pinnedRoomId && pinnedRoomMapPosition && (
                        <div
                            className="absolute pointer-events-none z-20"
                            style={{
                                left: `${pinnedRoomMapPosition.x}px`,
                                top: `${pinnedRoomMapPosition.y}px`,
                                transform: `translate(-50%, -100%) scale(${1 / scale})`,
                                transformOrigin: 'center bottom',
                            }}
                        >
                            <MapPin
                                className="h-8 w-8 text-red-500 drop-shadow-lg"
                                fill="currentColor"
                                style={{
                                    filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))',
                                }}
                            />
                        </div>
                    )}
                </div>

                {activeLayer >= 0 && activeLayer <= 4 && (
                    <div className="absolute inset-0 z-20 overflow-hidden pointer-events-none">
                        {activeLayer < 4 && (
                            <div
                                className="absolute inset-x-0 top-0 h-16 overflow-hidden flex justify-center"
                                style={{ transform: showTopPreview ? "translateY(0)" : "translateY(-100%)", transition: "transform 180ms ease-out" }}
                            >
                                <div className="w-56 h-28" style={{ transform: "translateY(-40px) skewX(-10deg)", transformOrigin: "center", filter: "grayscale(1) brightness(1.6) contrast(0.4)" }}>
                                    <MapSVG layer={activeLayer + 1} />
                                </div>
                            </div>
                        )}
                        {activeLayer > 0 && (
                            <div
                                className="absolute inset-x-0 bottom-0 h-16 overflow-hidden flex justify-center"
                                style={{ transform: showBottomPreview ? "translateY(0)" : "translateY(100%)", transition: "transform 180ms ease-out" }}
                            >
                                <div className="w-56 h-28" style={{ transform: "translateY(40px) skewX(-10deg)", transformOrigin: "center", filter: "grayscale(1) brightness(1.6) contrast(0.4)" }}>
                                    <MapSVG layer={activeLayer - 1} />
                                </div>
                            </div>
                        )}
                        {activeLayer < 4 && (
                            <button type="button" onClick={() => selectFloor(activeLayer + 1)}
                                className="pointer-events-auto absolute inset-x-0 top-0 h-16 bg-transparent text-xs font-bold text-foreground"
                                style={{ transform: showTopPreview ? "translateY(0)" : "translateY(-100%)", transition: "transform 180ms ease-out" }}
                                aria-label="上の階へ">{activeLayer + 1}F</button>
                        )}
                        {activeLayer > 0 && (
                            <button type="button" onClick={() => selectFloor(activeLayer - 1)}
                                className="pointer-events-auto absolute inset-x-0 bottom-0 h-16 bg-transparent text-xs font-bold text-foreground"
                                style={{ transform: showBottomPreview ? "translateY(0)" : "translateY(100%)", transition: "transform 180ms ease-out" }}
                                aria-label="下の階へ">{activeLayer - 1}F</button>
                        )}
                    </div>
                )}

            </div>

            {!isMobile && hoveredRoomId && hoveredExhibitions.length > 0 && (
                <div
                    className="fixed p-6 bg-card border border-accent-light z-60 pointer-events-none"
                    style={{
                        left: `${mousePos.x}px`,
                        top: `${mousePos.y - 20}px`,
                        transform: 'translate(-50%, -100%)',
                    }}
                >
                    <div
                        className="absolute w-0 h-0 border-l-8 border-r-8 border-t-8 border-l-transparent border-r-transparent border-t-accent-light"
                        style={{ bottom: '-8px', left: '50%', transform: 'translateX(-50%)' }}
                    />
                    <div
                        className="absolute w-0 h-0 border-l-8 border-r-8 border-t-8 border-l-transparent border-r-transparent border-t-card"
                        style={{ bottom: '-7px', left: '50%', transform: 'translateX(-50%)' }}
                    />
                    {hoveredExhibitions.length === 1 ? (
                        <>
                            <h3 className="font-bold text-lg mb-2 wrap-normal whitespace-pre-wrap">{hoveredExhibitions[0].name}</h3>
                            <p className="text-muted-foreground wrap-normal whitespace-pre-wrap">{hoveredExhibitions[0].description.split('\n').map((line, index)=>(
                                <span key={`${line}-${index}`}>
                                {line}
                                <br/>
                            </span>
                            ))}</p>
                        </>
                    ) : (
                        <div className="space-y-2">
                            {hoveredExhibitions.map(exh => (
                                <h3 key={exh.id} className="font-bold text-lg wrap-normal whitespace-pre-wrap">{exh.name}</h3>
                            ))}
                        </div>
                    )}
                </div>
            )}

            <div
                className={`fixed inset-0 backdrop-blur-xs bg-black/75 flex items-center justify-center z-60 p-4 transition-opacity
                ${showPopup && selectedExhibitions.length > 0
                    ? 'opacity-100'
                    : 'opacity-0 pointer-events-none'}`}
                onClick={(e) => {
                    if (e.target === e.currentTarget) {
                        setShowPopup(false)
                        setSelectedRoomId(null)
                    }
                }}
                onTouchEnd={(e) => { e.stopPropagation() }}
            >
                <div
                    className="bg-card border border-accent-light p-8 max-w-md w-full"
                    onClick={(e) => e.stopPropagation()}
                >
                    {selectedExhibitions.length === 1 ? (
                        <>
                            <div className="flex justify-between items-start mb-6">
                                <h2 className="text-2xl font-bold">{selectedExhibitions[0].name}</h2>
                                <button
                                    onClick={() => { setShowPopup(false); setSelectedRoomId(null) }}
                                    className="text-2xl font-bold opacity-50 hover:opacity-100"
                                >×</button>
                            </div>
                            <p className="text-muted-foreground mb-8">{selectedExhibitions[0].description.split('\n').map((line, index)=>(
                                <span key={`${line}-${index}`}>
                                    {line}
                                    <br/>
                                </span>
                            ))}</p>
                            {selectedExhibitions[0].id != "" && (
                                <Link
                                    href={`/event/${selectedExhibitions[0].id}`}
                                    className="w-full bg-primary text-background py-3 font-bold hover:opacity-90 transition-opacity text-center block mb-4"
                                >
                                    詳細を見る
                                </Link>
                            )}
                            <button
                                onClick={() => { setShowPopup(false); setSelectedRoomId(null) }}
                                className="w-full bg-card border border-accent-light py-3 font-bold hover:bg-accent-light transition-colors text-center"
                            >
                                閉じる
                            </button>
                        </>
                    ) : (
                        <>
                            <div className="flex justify-between items-start mb-6">
                                <h2 className="text-xl font-bold">この部屋のイベント</h2>
                                <button
                                    onClick={() => { setShowPopup(false); setSelectedRoomId(null) }}
                                    className="text-2xl font-bold opacity-50 hover:opacity-100"
                                >×</button>
                            </div>
                            <div className="space-y-3 mb-4">
                                {selectedExhibitions.map(exh => exh.id != "" && (
                                    <Link
                                        key={exh.id}
                                        href={`/event/${exh.id}`}
                                        className="w-full bg-primary text-background px-5 py-3 font-bold hover:opacity-90 transition-opacity block mb-4"
                                    >
                                        <p className="font-bold mb-1">{exh.name}</p>
                                        <p className="text-sm">{exh.description.split('\n').map((line, index)=>(
                                            <span key={`${line}-${index}`}>
                                                {line}
                                                <br/>
                                            </span>
                                        ))}</p>
                                    </Link>
                                ))}
                                {selectedExhibitions.map(exh => exh.id == "" && (
                                    <div
                                        key={"no-id" + exh.roomId}
                                        className="block bg-card border border-accent-light px-5 py-4 transition-colors"
                                    >
                                        <p className="font-bold mb-1">{exh.name}</p>
                                        <p className="text-sm text-muted-foreground">{exh.description.split('\n').map((line, index)=>(
                                            <span key={`${line}-${index}`}>
                                                {line}
                                                <br/>
                                            </span>
                                        ))}</p>
                                    </div>
                                ))}
                            </div>
                            <button
                                onClick={() => { setShowPopup(false); setSelectedRoomId(null) }}
                                className="w-full bg-card border border-accent-light py-3 font-bold hover:bg-accent-light transition-colors text-center"
                            >
                                閉じる
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    )
}
