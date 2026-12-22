import type { Game, Player, Position } from './game'

export type Screen = 'home' | 'create' | 'join' | 'lobby' | 'play' | 'summary'
export type Mode = 'demo' | 'server'

export interface PersistedState {
  screen: Screen
  mode: Mode
  game: Game | null
  player: Player | null
  players: Player[]
  code: string
  name: string
  position: Position | null
}

const STORAGE_KEY = 'boundary-tag-session-v1'
const screens: Screen[] = ['home', 'create', 'join', 'lobby', 'play', 'summary']
const modes: Mode[] = ['demo', 'server']
const gameStatuses = ['lobby', 'active', 'finished']
const playerStatuses = ['active', 'eliminated', 'left']
const closeReasons = [
  'lobby_timeout_insufficient_players',
  'all_players_left',
  'time_expired',
  'winner_eliminated'
]

function isScreen(value: unknown): value is Screen {
  return typeof value === 'string' && screens.includes(value as Screen)
}

function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && modes.includes(value as Mode)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isGame(value: unknown): value is Game {
  if (!value || typeof value !== 'object') return false
  const game = value as Partial<Game>
  return typeof game.id === 'string' &&
    typeof game.code === 'string' &&
    typeof game.creator_id === 'string' &&
    typeof game.status === 'string' &&
    gameStatuses.includes(game.status) &&
    isFiniteNumber(game.duration_seconds) &&
    typeof game.lobby_started_at === 'string' &&
    typeof game.lobby_paused === 'boolean' &&
    (game.lobby_paused_at === null || typeof game.lobby_paused_at === 'string') &&
    (game.started_at === null || typeof game.started_at === 'string') &&
    isFiniteNumber(game.center_lat) &&
    isFiniteNumber(game.center_lng) &&
    isFiniteNumber(game.initial_radius_m) &&
    (game.winner_player_id === null || typeof game.winner_player_id === 'string') &&
    (game.finished_at === null || typeof game.finished_at === 'string') &&
    (game.close_reason === null || (typeof game.close_reason === 'string' &&
      closeReasons.includes(game.close_reason)))
}

function isPlayer(value: unknown): value is Player {
  if (!value || typeof value !== 'object') return false
  const player = value as Partial<Player>
  return typeof player.id === 'string' &&
    typeof player.game_id === 'string' &&
    typeof player.user_id === 'string' &&
    typeof player.display_name === 'string' &&
    typeof player.status === 'string' &&
    playerStatuses.includes(player.status) &&
    isFiniteNumber(player.hits) &&
    isFiniteNumber(player.ammo) &&
    (player.last_tag_at === null || typeof player.last_tag_at === 'string') &&
    typeof player.joined_at === 'string' &&
    (player.left_at === null || typeof player.left_at === 'string') &&
    isFiniteNumber(player.distance_m) &&
    (player.device_id === undefined || typeof player.device_id === 'string')
}

function isPosition(value: unknown): value is Position {
  if (!value || typeof value !== 'object') return false
  const position = value as Partial<Position>
  return isFiniteNumber(position.lat) &&
    isFiniteNumber(position.lng) &&
    isFiniteNumber(position.accuracy_m) &&
    (position.heading === null || isFiniteNumber(position.heading)) &&
    isFiniteNumber(position.observed_at)
}

function clearInvalidState(): null {
  clearPersistedState()
  return null
}

export function readPersistedState(): PersistedState | null {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return null

  try {
    const value = JSON.parse(raw) as Partial<PersistedState>
    if (!isScreen(value.screen) || !isMode(value.mode)) return clearInvalidState()
    if (value.game !== undefined && value.game !== null && !isGame(value.game)) return clearInvalidState()
    if (value.player !== undefined && value.player !== null && !isPlayer(value.player)) return clearInvalidState()
    if (value.position !== undefined && value.position !== null && !isPosition(value.position)) return clearInvalidState()
    if (value.players !== undefined && (!Array.isArray(value.players) || !value.players.every(isPlayer))) {
      return clearInvalidState()
    }
    const game = value.game ?? null
    const player = value.player ?? null
    const players = value.players ?? []
    if (game && (player?.game_id !== game.id || players.some((item) => item.game_id !== game.id))) {
      return clearInvalidState()
    }
    if (['lobby', 'play', 'summary'].includes(value.screen) && (!game || !player)) {
      return clearInvalidState()
    }
    return {
      screen: value.screen,
      mode: value.mode,
      game,
      player,
      players,
      code: typeof value.code === 'string' ? value.code : '',
      name: typeof value.name === 'string' ? value.name : 'Player',
      position: value.position ?? null
    }
  } catch (caught) {
    if (caught instanceof SyntaxError) {
      return clearInvalidState()
    }
    throw caught
  }
}

export function writePersistedState(state: PersistedState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}

export function clearPersistedState(): void {
  localStorage.removeItem(STORAGE_KEY)
}
