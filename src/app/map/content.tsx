"use client"

import React, {Suspense, useCallback, useEffect, useMemo, useRef, useState} from "react"
import Link from "next/link"
import {MapSVG} from "@/components/map"
import festivalData from "@/data/festival.json"
import useMobile from "@/hooks/use-mobile"
import {ActionMenuButton} from "@/components/action-menu";
import { MapSearch } from "@/components/map-search"
import roomLabelsData from "@/data/map.json"
import { MapPin, ChevronUp, ChevronDown } from "lucide-react"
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
    const detailPanelRef = useRef<HTMLDivElement>(null)
    const lastTouchDistance = useRef<number | null>(null)
    const lastTouchCenter = useRef<{ x: number; y: number } | null>(null)
    const initialPinchScale = useRef<number | null>(null)
    const initialPinchPosition = useRef<{ x: number; y: number } | null>(null)
    const [isInitialized, setIsInitialized] = useState(false)
    const [isScreenModeChanged, setIsScreenModeChanged] = useState(false)

    const [activeLayer, setActiveLayer] = useState(5)
    const [floorSlideOffset, setFloorSlideOffset] = useState(0)
    const [floorSlideReady, setFloorSlideReady] = useState(false)
    const [showTopNavigationByViewport, setShowTopNavigation] = useState(true)
    const [showBottomNavigationByViewport, setShowBottomNavigation] = useState(true)
    // A detail panel temporarily hides floor navigation without changing
    // its viewport/zoom eligibility, so closing it restores the correct state.
    const showTopNavigation = showTopNavigationByViewport && !(showPopup && selectedRoomId)
    const showBottomNavigation = showBottomNavigationByViewport && !(showPopup && selectedRoomId)
    const [isZoomSnapping, setIsZoomSnapping] = useState(false)
    const [is3DTransitioning, setIs3DTransitioning] = useState(false)
    const zoomSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const overscrollSettledRef = useRef(false)
    const overscrollSettledAtRef = useRef(0)
    const pinchStartedAtMinimumRef = useRef(false)
    const pinchHadEffectiveZoomRef = useRef(false)
    const lastTouchAtRef = useRef(0)
    const zoomRequestRef = useRef(0)
    const pinAnimationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const pinAnimationActiveRef = useRef(false)
    const viewportResizePendingRef = useRef(false)
    const previousViewportSizeRef = useRef<{ width: number; height: number } | null>(null)
    const touchGestureRef = useRef({ mode: "idle" as "idle" | "pan" | "pinch", startX: 0, startY: 0, originX: 0, originY: 0, moved: false, initialScale: 1, initialX: 0, initialY: 0, initialDistance: 0, initialCenterX: 0, initialCenterY: 0 })
    const gestureActiveRef = useRef(false)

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
    const [searchResetKey, setSearchResetKey] = useState(0)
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
        cancelPinAnimation()
        setSearchResetKey(key => key + 1)
        setPinnedRoomId(null)
        setPinnedRoomMapPosition(null)
        setSelectedRoomId(null)
        setShowPopup(false)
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

    const cancelPinAnimation = useCallback(() => {
        zoomRequestRef.current++
        pinAnimationActiveRef.current = false
        if (pinAnimationTimerRef.current) { clearTimeout(pinAnimationTimerRef.current); pinAnimationTimerRef.current = null }
        if (mapRef.current) mapRef.current.style.transition = "none"
    }, [])

    // Give user input exclusive ownership of the map transform immediately.
    const stopMapTransformAnimation = (activateGesture = false) => {
        if (activateGesture) gestureActiveRef.current = true
        if (zoomSnapTimerRef.current) {
            clearTimeout(zoomSnapTimerRef.current)
            zoomSnapTimerRef.current = null
        }
        setIsZoomSnapping(false)
        if (pinAnimationActiveRef.current) cancelPinAnimation()
        if (mapRef.current) mapRef.current.style.transition = "none"
    }

    const zoomToRoomCached = useCallback(async (roomId: string, centerForPanel = false) => {
        const requestId = ++zoomRequestRef.current
        if (pinAnimationTimerRef.current) clearTimeout(pinAnimationTimerRef.current)
        pinAnimationActiveRef.current = true
        if (!mapRef.current || !containerRef.current) { pinAnimationActiveRef.current = false; return }

        const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

        await nextFrame()
        await nextFrame()
        await nextFrame()
        await nextFrame()
        await nextFrame()
        await nextFrame()
        if (requestId !== zoomRequestRef.current) return

        const targetLayer = roomLayerCache.get(roomId)
        if (targetLayer === undefined) {
            pinAnimationActiveRef.current = false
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
            if (requestId !== zoomRequestRef.current) return
        }

        if (centerForPanel) await new Promise(resolve => setTimeout(resolve, 350))
        if (requestId !== zoomRequestRef.current) return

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
                    } else if (requestId !== zoomRequestRef.current || Date.now() - startTime > timeout) {
                        clearInterval(checkInterval)
                        resolve(null)
                    }
                }, 50)
            })
        }

        const roomElement = await waitForElement(roomId)
        if (requestId !== zoomRequestRef.current) return

        if (!roomElement) {
            pinAnimationActiveRef.current = false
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
    								(containerRect.width * 0.28) / originalRoomWidth,
    								(containerRect.height * 0.28) / originalRoomHeight,
    								baseScaleRef.current * 2.2
    							))

        // The map viewport itself is resized around the open panel, so its own
        // center is the only coordinate system needed for pin placement.
        const targetCenterX = containerRect.width / 2
        const targetCenterY = containerRect.height / 2
        const newX = targetCenterX - pinMapX * targetScale
        const newY = targetCenterY - pinMapY * targetScale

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

        if (mapRef.current) mapRef.current.style.transition = "transform 420ms cubic-bezier(0.2, 0.75, 0.25, 1)"
        updateScale(targetScale)
        updatePosition({ x: constrainedX, y: constrainedY })
        pinAnimationTimerRef.current = setTimeout(() => {
            if (requestId !== zoomRequestRef.current) return
            pinAnimationActiveRef.current = false
            pinAnimationTimerRef.current = null
            if (mapRef.current) mapRef.current.style.transition = ""
        }, 440)
    }, [roomLayerCache, activeLayer, isMobile])

    const pinRoomWithoutOpeningDetails = useCallback(async (roomId: string) => {
        // Keep the current map viewport unchanged; only place a pin over the room.
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        const roomElement = document.getElementById(roomId)
        const container = containerRef.current
        if (!roomElement || !container) return

        const containerRect = container.getBoundingClientRect()
        const roomRect = roomElement.getBoundingClientRect()
        const pinX = roomRect.left + roomRect.width / 2 - containerRect.left
        const pinY = roomRect.top + roomRect.height / 2 - containerRect.top
        setPinnedRoomMapPosition({
            x: (pinX - positionRef.current.x) / scaleRef.current,
            y: (pinY - positionRef.current.y) / scaleRef.current,
        })
    }, [])

    const handleSearchSelect = useCallback((roomId: string) => {
        setPinnedRoomId(roomId)
        const hasDetails = getExhibitionsByRoomId(roomId).length > 0

        if (!hasDetails) {
            setSelectedRoomId(null)
            setShowPopup(false)
            pinRoomWithoutOpeningDetails(roomId)
            return
        }

        setSelectedRoomId(roomId)
        setShowPopup(true)
        zoomToRoomCached(roomId, true)
    }, [getExhibitionsByRoomId, pinRoomWithoutOpeningDetails, zoomToRoomCached])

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
            previousViewportSizeRef.current = { width: containerRect.width, height: containerRect.height }
            setIsInitialized(true)
            setIsScreenModeChanged(false)
            return
        }

        if (isScreenModeChanged) {
			const roomElement = pinRoomId
    			? document.getElementById(pinRoomId)
			    : null

            const currentZoomRatio = scaleRef.current / Math.max(baseScaleRef.current, 0.001)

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

            const newScale = activeLayer === 5
                ? newBaseScale
                : Math.max(newBaseScale * MIN_SCALE_RATIO, Math.min(newBaseScale * 4, newBaseScale * currentZoomRatio))

            const newMapWidth = mapOriginalWidth * newScale
            const newMapHeight = mapOriginalHeight * newScale
            const visibleCenterX = containerRect.width / 2
            const visibleCenterY = containerRect.height / 2
            const previousSize = previousViewportSizeRef.current
            const isViewportResize = viewportResizePendingRef.current && previousSize !== null

            // When the panel/browser viewport changes, preserve the map point
            // that was under the old viewport center instead of recentering
            // the whole map. This keeps both zoom and the user's focal area.
            const focalMapX = isViewportResize
                ? (previousSize!.width / 2 - positionRef.current.x) / scaleRef.current
                : mapOriginalWidth / 2
            const focalMapY = isViewportResize
                ? (previousSize!.height / 2 - positionRef.current.y) / scaleRef.current
                : mapOriginalHeight / 2
            const newX = visibleCenterX - focalMapX * newScale
            const newY = visibleCenterY - focalMapY * newScale

            const getAxisBounds = (viewportSize: number, mapSize: number) => {
                const overflow = Math.max(0, mapSize - viewportSize)
                const center = (viewportSize - mapSize) / 2
                const minimumPanRange = overflow / 2
                const easingDistance = viewportSize * 0.2
                const extraMargin = viewportSize * 0.1 * (overflow / (overflow + easingDistance))
                const range = minimumPanRange + extraMargin
                return { min: center - range, max: center + range }
            }
            const xBounds = getAxisBounds(containerRect.width, newMapWidth)
            const yBounds = getAxisBounds(containerRect.height, newMapHeight)
            const constrainedX = Math.max(xBounds.min, Math.min(xBounds.max, newX))
            const constrainedY = Math.max(yBounds.min, Math.min(yBounds.max, newY))

            updateBaseScale(newBaseScale)
            updateScale(newScale)
            updatePosition({ x: constrainedX, y: constrainedY })
            previousViewportSizeRef.current = { width: containerRect.width, height: containerRect.height }
            viewportResizePendingRef.current = false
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
    }, [isInitialized, isScreenModeChanged, activeLayer, pinnedRoomId, initialRoomId, showPopup, isMobile])

    // dvh changes as mobile browser chrome expands/collapses. Recalculate map
    // fitting whenever that changes the actual map viewport dimensions.
    useEffect(() => {
        const container = containerRef.current
        if (!container || typeof ResizeObserver === "undefined") return
        let resizeTimer: ReturnType<typeof setTimeout> | null = null
        const observer = new ResizeObserver(() => {
            if (!isInitialized) return
            // Ignore intermediate layout frames while the drawer/sheet animates;
            // use the final viewport size once the layout has settled.
            if (resizeTimer) clearTimeout(resizeTimer)
            resizeTimer = setTimeout(() => {
                const rect = container.getBoundingClientRect()
                const previous = previousViewportSizeRef.current
                if (!previous || Math.abs(rect.width - previous.width) > 1 || Math.abs(rect.height - previous.height) > 1) {
                    viewportResizePendingRef.current = true
                    setIsScreenModeChanged(true)
                }
            }, 100)
        })
        observer.observe(container)
        return () => {
            observer.disconnect()
            if (resizeTimer) clearTimeout(resizeTimer)
        }
    }, [isInitialized])

    useEffect(() => {
        if (activeLayer < 0 || activeLayer > 4 || !containerRef.current || !mapRef.current) {
            setShowTopNavigation(true)
            setShowBottomNavigation(true)
            return
        }

        const containerRect = containerRef.current.getBoundingClientRect()
        const mapRect = mapRef.current.getBoundingClientRect()
        const edgeThreshold = 64
        const isZoomedIn = scale / Math.max(baseScale, 0.001) >= 2.4

        setShowTopNavigation(!isZoomedIn && mapRect.top - containerRect.top > edgeThreshold)
        setShowBottomNavigation(!isZoomedIn && containerRect.bottom - mapRect.bottom > edgeThreshold)
    }, [activeLayer, position, scale, baseScale])

    useEffect(() => {
        const handleGlobalMouseUp = () => {
            if (isDragging) {
                setIsDragging(false)
                setHasMoved(false)
                setDragStart({ x: 0, y: 0 })
                gestureActiveRef.current = false
            }
        }

        if (isDragging) {
            window.addEventListener('mouseup', handleGlobalMouseUp)
            return () => window.removeEventListener('mouseup', handleGlobalMouseUp)
        }
    }, [isMobile, isDragging])

    const clearRoomSelection = useCallback(() => {
        cancelPinAnimation()
        touchGestureRef.current.mode = "idle"
        touchGestureRef.current.moved = false
        setIsDragging(false); setHasMoved(false); setDragStart({ x: 0, y: 0 })
        setShowPopup(false); setSelectedRoomId(null); setPinnedRoomId(null)
        setPinnedRoomMapPosition(null); setSearchResetKey(k => k + 1); clearUrlParams()
    }, [clearUrlParams, cancelPinAnimation])



    const isKnownRoom = useCallback((roomId: string) => (
        roomLayerCache.has(roomId) && Object.prototype.hasOwnProperty.call(roomLabels, roomId)
    ), [roomLayerCache, roomLabels])

    const handleRoomClick = useCallback((roomId: string) => {
        if (!isKnownRoom(roomId)) return
        const exhs = getExhibitionsByRoomId(roomId)
        setPinnedRoomId(roomId)

        if (exhs.length === 0) {
            setSelectedRoomId(null)
            setShowPopup(false)
            pinRoomWithoutOpeningDetails(roomId)
            return
        }

        setSelectedRoomId(roomId)
        setShowPopup(true)
        zoomToRoomCached(roomId, true)
    }, [getExhibitionsByRoomId, isKnownRoom, pinRoomWithoutOpeningDetails, zoomToRoomCached])



    useEffect(() => {
        const container = containerRef.current
        if (!container) return

        const handleWheel = (e: WheelEvent) => {
            e.preventDefault()
            stopMapTransformAnimation()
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
    }, [activeLayer, cancelPinAnimation])

    const handleMouseDown = (e: React.MouseEvent) => {
        if (Date.now() - lastTouchAtRef.current < 800) return
        stopMapTransformAnimation(true)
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
                    if (element.id && isKnownRoom(element.id)) {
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
        if (Date.now() - lastTouchAtRef.current < 800) return
        if (!hasMoved) {
            let element: Element | null = document.elementFromPoint(e.clientX, e.clientY)
            while (element && element !== containerRef.current) {
                if (element.id && isKnownRoom(element.id)) {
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
        gestureActiveRef.current = false
    }

    useEffect(() => {
        const container = containerRef.current
        if (!container) return
        const point = (touch: Touch) => {
            const rect = container.getBoundingClientRect()
            return { x: touch.clientX - rect.left, y: touch.clientY - rect.top }
        }
        const handleTouchStart = (e: TouchEvent) => {
            lastTouchAtRef.current = Date.now()
            stopMapTransformAnimation(true)
            const g = touchGestureRef.current
            if (e.touches.length === 1) {
                const t = e.touches[0]
                g.mode = "pan"; g.startX = t.clientX; g.startY = t.clientY
                g.originX = positionRef.current.x; g.originY = positionRef.current.y; g.moved = false
            } else if (e.touches.length === 2) {
                const a=e.touches[0], b=e.touches[1], pa=point(a), pb=point(b)
                g.mode="pinch"; g.initialScale=scaleRef.current
                g.initialX=positionRef.current.x; g.initialY=positionRef.current.y
                g.initialDistance=Math.max(1,Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY))
                g.initialCenterX=(pa.x+pb.x)/2; g.initialCenterY=(pa.y+pb.y)/2; g.moved=true
                pinchStartedAtMinimumRef.current=activeLayer<=4 && activeLayer>=0 && overscrollSettledRef.current && scaleRef.current<=baseScaleRef.current*MIN_SCALE_RATIO*1.001
                pinchHadEffectiveZoomRef.current=false
            } else g.mode="idle"
        }
        const handleTouchMove = (e: TouchEvent) => {
            const g=touchGestureRef.current
            if(g.mode==="pinch" && e.touches.length>=2) {
                const a=e.touches[0], b=e.touches[1], pa=point(a), pb=point(b)
                const cx=(pa.x+pb.x)/2, cy=(pa.y+pb.y)/2
                const distance=Math.max(1,Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY))
                const min=baseScaleRef.current*MIN_SCALE_RATIO
                const raw=Math.min(baseScaleRef.current*4,g.initialScale*distance/g.initialDistance)
                if(raw>min*1.001){pinchHadEffectiveZoomRef.current=true;overscrollSettledRef.current=false}
                if(activeLayer>=0&&activeLayer<=4&&pinchStartedAtMinimumRef.current&&!pinchHadEffectiveZoomRef.current&&raw<min*0.999){enter3D();e.preventDefault();return}
                const next=activeLayer>=0&&activeLayer<=4?rubberBandScale(raw,min):Math.max(min,raw)
                const ax=(g.initialCenterX-g.initialX)/g.initialScale, ay=(g.initialCenterY-g.initialY)/g.initialScale
                updatePosition(constrainPosition(cx-ax*next,cy-ay*next));updateScale(next);g.moved=true;setIsDragging(true);e.preventDefault();return
            }
            if(g.mode==="pan"&&e.touches.length===1){
                const t=e.touches[0],dx=t.clientX-g.startX,dy=t.clientY-g.startY
                if(Math.hypot(dx,dy)>5){g.moved=true;setIsDragging(true);updatePosition(constrainPosition(g.originX+dx,g.originY+dy));e.preventDefault()}
            }
        }
        const handleTouchEnd = (e: TouchEvent) => {
            const g=touchGestureRef.current
            if (e.type === "touchcancel") { g.mode="idle"; g.moved=false; pinchStartedAtMinimumRef.current=false; pinchHadEffectiveZoomRef.current=false; setIsDragging(false); gestureActiveRef.current=false; return }
            if(e.touches.length===1){
                const t=e.touches[0];g.mode="pan";g.startX=t.clientX;g.startY=t.clientY
                g.originX=positionRef.current.x;g.originY=positionRef.current.y;g.moved=true
                return
            }
            if(e.touches.length>1)return
            if(activeLayer>=0&&activeLayer<=4&&scaleRef.current<baseScaleRef.current*MIN_SCALE_RATIO)snapZoomToMinimum()
            if(!g.moved&&e.changedTouches.length){
                const t=e.changedTouches[0];let el:Element|null=document.elementFromPoint(t.clientX,t.clientY)
                while(el&&el!==container){if(el.id&&isKnownRoom(el.id)){handleRoomClick(el.id);break}el=el.parentElement}
            }
            g.mode="idle";g.moved=false;setIsDragging(false);gestureActiveRef.current=false
            pinchStartedAtMinimumRef.current=false;pinchHadEffectiveZoomRef.current=false
        }
        container.addEventListener("touchstart",handleTouchStart,{passive:false})
        container.addEventListener("touchmove",handleTouchMove,{passive:false})
        container.addEventListener("touchend",handleTouchEnd,{passive:false})
        container.addEventListener("touchcancel",handleTouchEnd,{passive:false})
        return()=>{container.removeEventListener("touchstart",handleTouchStart);container.removeEventListener("touchmove",handleTouchMove);container.removeEventListener("touchend",handleTouchEnd);container.removeEventListener("touchcancel",handleTouchEnd)}
    },[activeLayer,getExhibitionByRoomId,isKnownRoom,handleRoomClick,zoomToRoomCached,cancelPinAnimation])
    const selectedExhibitions = selectedRoomId ? getExhibitionsByRoomId(selectedRoomId) : []
    const selectedRoomLabelData = selectedRoomId ? roomLabels[selectedRoomId] : undefined
    const selectedRoomLabel = typeof selectedRoomLabelData === "string"
        ? selectedRoomLabelData
        : selectedRoomLabelData?.label || selectedRoomId || ""
    const hoveredExhibitions  = hoveredRoomId  ? getExhibitionsByRoomId(hoveredRoomId)  : []

    return (
        <div className="relative isolate w-full max-w-7xl mx-auto h-[calc(100dvh-128px)] md:h-[calc(100dvh-84px)] flex flex-col overflow-hidden">
            <div className="relative z-50 w-full px-4 py-3 h-16 shrink-0 flex items-center gap-3">
                <div className="flex-1 min-w-0"><MapSearch
                    onSelectRoom={handleSearchSelect}
                    onRemoveSelect={clearRoomSelection}
                    roomLabels={availableRoomLabels}
                    resetKey={searchResetKey}
                    exhibitions={nonePerformanceEvents}
                /></div>
                <div className="shrink-0">
                    <ActionMenuButton index={activeLayer} items={[
                        { label: "本館地階", icon: <><code>0F</code></>, onClick: () => selectFloor(0) },
                        { label: "本館1階", icon: <><code>1F</code></>, onClick: () => selectFloor(1) },
                        { label: "本館2階(別館1階)", icon: <><code>2F</code></>, onClick: () => selectFloor(2) },
                        { label: "本館3階(別館2階)", icon: <><code>3F</code></>, onClick: () => selectFloor(3) },
                        { label: "本館4階(別館3階)", icon: <><code>4F</code></>, onClick: () => selectFloor(4) },
                        { label: "広域図", icon: <></>, onClick: () => selectFloor(5) },
                    ]} buttonLabel={"Layers"}/>
                </div>
            </div>

            <div
                className="w-full flex-1 min-h-0 overflow-hidden relative bg-card touch-none"
                ref={containerRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={() => {
                    setIsDragging(false)
                    gestureActiveRef.current = false
                    setHasMoved(false)
                    if (!isMobile)
                        setHoveredRoomId(null)
                }}
                style={{
                    touchAction: 'none',
                    flex: isMobile && showPopup && selectedRoomId ? "0 0 calc(100% - 58dvh - 64px)" : "1 1 0%",
                    width: !isMobile && showPopup && selectedRoomId ? "calc(100% - min(24rem, 40vw))" : "100%",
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
                    className="w-fit h-fit"
                    style={{
                        userSelect: 'none',
                        transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
                        transformOrigin: '0 0',
                        transition: gestureActiveRef.current || isDragging ? "none" : (isZoomSnapping || is3DTransitioning ? "transform 400ms ease-out" : "none"),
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
                        className="relative w-fit h-fit p-10"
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
                            <button type="button" onClick={() => selectFloor(activeLayer + 1)}
                                className="pointer-events-auto absolute left-1/2 top-3 -translate-x-1/2 inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-foreground shadow-md backdrop-blur-sm whitespace-nowrap"
                                style={{ transform: showTopNavigation ? "translate(-50%, 0)" : "translate(-50%, -150%)", transition: "transform 180ms ease-out" }}
                                aria-label={`上の階（${activeLayer + 1}F）へ`}>
                                <ChevronUp className="h-4 w-4" />
                                <span>上の階へ</span>
                                <span className="opacity-60">{activeLayer + 1}F</span>
                            </button>
                        )}
                        {activeLayer > 0 && (
                            <button type="button" onClick={() => selectFloor(activeLayer - 1)}
                                className="pointer-events-auto absolute left-1/2 bottom-3 -translate-x-1/2 inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-foreground shadow-md backdrop-blur-sm whitespace-nowrap"
                                style={{ transform: showBottomNavigation ? "translate(-50%, 0)" : "translate(-50%, 150%)", transition: "transform 180ms ease-out" }}
                                aria-label={`下の階（${activeLayer - 1}F）へ`}>
                                <ChevronDown className="h-4 w-4" />
                                <span>下の階へ</span>
                                <span className="opacity-60">{activeLayer - 1}F</span>
                            </button>
                        )}
                    </div>
                )}

            </div>
{/*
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
*/}

            <div
                ref={detailPanelRef}
                className={`map-detail-panel absolute z-[70] bg-card shadow-2xl overflow-y-auto overscroll-contain transition-transform duration-300 ease-out
                    left-0 right-0 bottom-0 h-[58dvh] max-h-[58dvh] rounded-t-2xl border-t border-accent-light
                    md:left-auto md:top-16 md:bottom-0 md:h-[calc(100%-4rem)] md:max-h-none md:w-[min(24rem,40vw)] md:rounded-none md:rounded-l-2xl md:border-t-0 md:border-l
                    ${showPopup && selectedRoomId ? 'visible translate-y-0 md:translate-x-0' : 'translate-y-full md:translate-y-0 md:translate-x-full pointer-events-none'}`}
                aria-hidden={!showPopup || !selectedRoomId}
                onTouchStart={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
                onTouchEnd={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
            >
                {selectedRoomId && (
                    <div className="p-5 md:p-6">
                        <div className="flex justify-between items-start gap-4 mb-5">
                            <h2 className="text-xl md:text-2xl font-bold">{selectedExhibitions.length === 1 ? selectedExhibitions[0].name : selectedExhibitions.length > 1 ? "詳細" : selectedRoomLabel}</h2>
                            <button onClick={clearRoomSelection} className="shrink-0 text-2xl font-bold opacity-50 hover:opacity-100" aria-label="閉じる">×</button>
                        </div>
                        {selectedExhibitions.length === 1 ? (
                            <>
                                <p className="text-muted-foreground mb-6 whitespace-pre-wrap">{selectedExhibitions[0].description}</p>
                                {selectedExhibitions[0].id !== "" && <Link href={`/event/${selectedExhibitions[0].id}`} className="w-full bg-primary text-background py-3 font-bold hover:opacity-90 transition-opacity text-center block">詳細を見る</Link>}
                            </>
                        ) : (
                            <div className="space-y-3">
                                {selectedExhibitions.map(exh => exh.id !== "" ? (
                                    <Link key={exh.id} href={`/event/${exh.id}`} className="w-full bg-primary text-background px-5 py-3 font-bold hover:opacity-90 transition-opacity block">
                                        <p className="font-bold mb-1">{exh.name}</p><p className="text-sm font-normal whitespace-pre-wrap">{exh.description}</p>
                                    </Link>
                                ) : (
                                    <div key={"no-id" + exh.roomId} className="bg-card border border-accent-light px-5 py-4">
                                        <p className="font-bold mb-1">{exh.name}</p><p className="text-sm text-muted-foreground whitespace-pre-wrap">{exh.description}</p>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    )
}
