import { useEffect, useRef } from 'react'
import { Circle, MapContainer, Marker, TileLayer, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

export interface MapProps {
  center: [number, number]
  radiusMeters: number
  position: [number, number] | null
  safe: boolean
  coarseOpponents?: Array<[number, number]>
}

const playerIcon = L.divIcon({
  className: 'player-marker',
  html: '<span aria-hidden="true">●</span>',
  iconSize: [24, 24]
})

function Recenter({ center }: { center: [number, number] }) {
  const map = useMap()
  useEffect(() => {
    map.setView(center)
  }, [center, map])
  return null
}

function LeafletMap({ center, radiusMeters, position, safe, coarseOpponents = [] }: MapProps) {
  return (
    <MapContainer center={center} zoom={16} zoomControl={false} aria-label="Game map">
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Recenter center={center} />
      <Circle
        center={center}
        radius={radiusMeters}
        pathOptions={{ color: safe ? '#33d17a' : '#ff5a52', weight: 4, fillOpacity: 0.08 }}
      />
      {position && <Marker position={position} icon={playerIcon} />}
      {coarseOpponents.map((point, index) => (
        <Circle key={index} center={point} radius={12} pathOptions={{ color: '#ffc857', fillOpacity: 0.7 }} />
      ))}
    </MapContainer>
  )
}

interface GoogleMapApi {
  maps: {
    Map: new (element: HTMLElement, options: object) => GoogleMap
    Circle: new (options: object) => void
    Marker: new (options: object) => void
  }
}

interface GoogleMap {
  setCenter(position: { lat: number; lng: number }): void
  setZoom(zoom: number): void
}

declare global {
  interface Window {
    google?: GoogleMapApi
  }
}

function GoogleMapView({ center, radiusMeters, position, safe }: MapProps) {
  const element = useRef<HTMLDivElement>(null)
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined

  useEffect(() => {
    if (!apiKey || !element.current) return
    const render = () => {
      if (!window.google || !element.current) return
      const map = new window.google.maps.Map(element.current, {
        center: { lat: center[0], lng: center[1] },
        zoom: 16,
        disableDefaultUI: true,
        gestureHandling: 'greedy'
      })
      map.setCenter({ lat: center[0], lng: center[1] })
      new window.google.maps.Circle({
        map,
        center: { lat: center[0], lng: center[1] },
        radius: radiusMeters,
        strokeColor: safe ? '#33d17a' : '#ff5a52',
        strokeWeight: 4,
        fillOpacity: 0.08
      })
      if (position) {
        new window.google.maps.Marker({
          map,
          position: { lat: position[0], lng: position[1] }
        })
      }
    }
    if (window.google) {
      render()
      return
    }
    const script = document.createElement('script')
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`
    script.async = true
    script.onload = render
    document.head.appendChild(script)
  }, [apiKey, center, position, radiusMeters, safe])

  return <div ref={element} className="google-map" aria-label="Game map" />
}

export function GameMap(props: MapProps) {
  const googleKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined
  return googleKey ? <GoogleMapView {...props} /> : <LeafletMap {...props} />
}
