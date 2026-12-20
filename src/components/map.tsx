import MapGF from "@/map/map-gf.svg"
import Map1F from "@/map/map-1f.svg"
import Map2F from "@/map/map-2f.svg"
import Map3F from "@/map/map-3f.svg"
import Map4F from "@/map/map-4f.svg"
import Map3D from "@/map/map-3d.svg"

interface MapProps {
    layer?: number
}
export function MapSVG({ layer = 0 }: MapProps) {
    return (
        <>
            <div className={"w-100"} >
                { layer === 0 && (
                    <MapGF className={"w-100"} />
                )}
                { layer === 1 && (
                    <Map1F className={"w-100"} />
                )}
                { layer === 2 && (
                    <Map2F className={"w-100"} />
                )}
                { layer === 3 && (
                    <Map3F className={"w-100"} />
                )}
                { layer === 4 && (
                    <Map4F className={"w-100"} />
                )}
                { layer === 5 && (
                    <Map3D className={"w-100"} />
                )}
            </div>
        </>
    )
}