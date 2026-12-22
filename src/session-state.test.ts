import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readPersistedState, writePersistedState } from './session-state'

const storage = new Map<string, string>()

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('persisted session state', () => {
  it('round-trips a valid lobby session', () => {
    const state = {
      screen: 'lobby' as const,
      mode: 'server' as const,
      game: {
        id: 'game-1',
        code: '123456',
        creator_id: 'user-1',
        status: 'lobby' as const,
        duration_seconds: 300,
        lobby_started_at: new Date().toISOString(),
        lobby_paused: false,
        lobby_paused_at: null,
        started_at: null,
        center_lat: 51.5,
        center_lng: -0.1,
        initial_radius_m: 500,
        winner_player_id: null,
        finished_at: null,
        close_reason: null
      },
      player: {
        id: 'player-1',
        game_id: 'game-1',
        user_id: 'user-1',
        display_name: 'Player',
        status: 'active' as const,
        hits: 0,
        ammo: 25,
        last_tag_at: null,
        joined_at: new Date().toISOString(),
        left_at: null,
        distance_m: 0
      },
      players: [],
      code: '123456',
      name: 'Player',
      position: null
    }
    writePersistedState(state)
    expect(readPersistedState()).toEqual(state)
  })

  it('clears malformed and mismatched session data', () => {
    storage.set('boundary-tag-session-v1', JSON.stringify({
      screen: 'play',
      mode: 'server',
      game: { id: 'game-1' },
      player: null,
      players: [],
      code: '',
      name: 'Player',
      position: null
    }))
    expect(readPersistedState()).toBeNull()
    expect(storage.has('boundary-tag-session-v1')).toBe(false)
  })
})
