import { describe, expect, it } from 'vitest'
import {
  ammoPickupSize,
  bearingDegrees,
  canJoin,
  distanceMeters,
  headingDelta,
  isEligibleTag,
  rankPlayers,
  safeZoneRadius
} from './game'

describe('game rules', () => {
  it('enforces the 50-player cap', () => {
    expect(canJoin(49)).toBe(true)
    expect(canJoin(50)).toBe(false)
  })

  it('calculates a deterministic safe-zone schedule', () => {
    expect(safeZoneRadius(500, 0, 600, 10)).toBe(500)
    expect(safeZoneRadius(500, 300, 600, 10)).toBe(312.5)
    expect(safeZoneRadius(500, 600, 600, 10)).toBe(125)
  })

  it('requires fresh, accurate heading to accept a tag', () => {
    const shooter = { lat: 0, lng: 0, accuracy_m: 10, heading: 0, observed_at: Date.now() }
    const target = { lat: 0.0001, lng: 0, accuracy_m: 10, heading: null, observed_at: Date.now() }
    expect(bearingDegrees(shooter, target)).toBeGreaterThan(0)
    expect(headingDelta(359, 1)).toBe(2)
    expect(isEligibleTag(shooter, target)).toBe(true)
    expect(isEligibleTag({ ...shooter, heading: null }, target)).toBe(false)
  })

  it('balances ammo pickup size by player count', () => {
    expect(ammoPickupSize(5)).toBe(8)
    expect(ammoPickupSize(20)).toBe(6)
    expect(ammoPickupSize(40)).toBe(4)
  })

  it('measures nearby positions', () => {
    expect(distanceMeters(
      { lat: 0, lng: 0, accuracy_m: 1, heading: null, observed_at: 0 },
      { lat: 0.0001, lng: 0, accuracy_m: 1, heading: null, observed_at: 0 }
    )).toBeGreaterThan(10)
  })

  it('ranks players by status, hits, ammo, and distance', () => {
    const base = {
      id: 'a',
      game_id: 'game',
      user_id: 'user',
      display_name: 'A',
      status: 'active' as const,
      hits: 1,
      ammo: 10,
      last_tag_at: null,
      joined_at: '2026-01-01',
      left_at: null,
      distance_m: 100
    }
    const ranked = rankPlayers([
      { ...base, id: 'd', status: 'left', distance_m: 500 },
      { ...base, id: 'c', ammo: 10, distance_m: 200 },
      { ...base, id: 'b', ammo: 11, distance_m: 100 },
      { ...base, id: 'a', ammo: 10, distance_m: 300 }
    ])
    expect(ranked.map((player) => player.id)).toEqual(['b', 'a', 'c', 'd'])
  })
})
