export type GameStatus = 'lobby' | 'active' | 'finished'
export type PlayerStatus = 'active' | 'eliminated' | 'left'
export type GameCloseReason =
  | 'lobby_timeout_insufficient_players'
  | 'all_players_left'
  | 'time_expired'
  | 'winner_eliminated'

export interface Game {
  id: string
  code: string
  creator_id: string
  status: GameStatus
  duration_seconds: number
  lobby_started_at: string
  lobby_paused: boolean
  lobby_paused_at: string | null
  started_at: string | null
  center_lat: number
  center_lng: number
  initial_radius_m: number
  winner_player_id: string | null
  finished_at: string | null
  close_reason: GameCloseReason | null
}

export interface Player {
  id: string
  game_id: string
  user_id: string
  display_name: string
  status: PlayerStatus
  hits: number
  ammo: number
  last_tag_at: string | null
  joined_at: string
  left_at: string | null
  distance_m: number
  device_id?: string
}

export interface Position {
  lat: number
  lng: number
  accuracy_m: number
  heading: number | null
  observed_at: number
}

export const MAX_PLAYERS = 50
export const STARTING_AMMO = 25
export const HITS_TO_ELIMINATE = 3
export const TAG_COOLDOWN_MS = 5_000
export const MAX_TAG_RANGE_M = 30
export const HEADING_CONE_DEG = 35

export function distanceMeters(a: Position, b: Position): number {
  const earthRadius = 6_371_000
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const deltaLat = ((b.lat - a.lat) * Math.PI) / 180
  const deltaLng = ((b.lng - a.lng) * Math.PI) / 180
  const h =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2
  return 2 * earthRadius * Math.asin(Math.sqrt(h))
}

export function bearingDegrees(a: Position, b: Position): number {
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const deltaLng = ((b.lng - a.lng) * Math.PI) / 180
  const y = Math.sin(deltaLng) * Math.cos(lat2)
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng)
  return (Math.atan2(y, x) * 180) / Math.PI + 360
}

export function headingDelta(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180)
}

export function isEligibleTag(
  shooter: Position,
  target: Position,
  rangeMeters = MAX_TAG_RANGE_M,
  coneDegrees = HEADING_CONE_DEG
): boolean {
  if (shooter.heading === null) return false
  if (shooter.accuracy_m > 30 || target.accuracy_m > 30) return false
  if (Date.now() - shooter.observed_at > 10_000 || Date.now() - target.observed_at > 10_000) {
    return false
  }
  const distance = distanceMeters(shooter, target)
  return distance <= rangeMeters && headingDelta(shooter.heading, bearingDegrees(shooter, target)) <= coneDegrees
}

export function safeZoneRadius(
  initialRadiusM: number,
  elapsedSeconds: number,
  durationSeconds: number,
  activePlayers: number
): number {
  const timeProgress = Math.min(1, Math.max(0, elapsedSeconds / durationSeconds))
  const playerFactor = Math.max(0.25, Math.min(1, activePlayers / 10))
  return Math.max(25, initialRadiusM * (1 - timeProgress * 0.75) * playerFactor)
}

export function ammoPickupSize(activePlayers: number): number {
  return activePlayers <= 10 ? 8 : activePlayers <= 25 ? 6 : 4
}

export function canJoin(currentPlayers: number): boolean {
  return currentPlayers < MAX_PLAYERS
}

export function rankPlayers(players: Player[]): Player[] {
  const statusRank = (status: PlayerStatus) => status === 'active' ? 0 : status === 'eliminated' ? 1 : 2
  return [...players].sort((a, b) =>
    statusRank(a.status) - statusRank(b.status) ||
    a.hits - b.hits ||
    b.ammo - a.ammo ||
    b.distance_m - a.distance_m ||
    a.id.localeCompare(b.id)
  )
}
