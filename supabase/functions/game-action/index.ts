import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
}

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

interface Body {
  action: string
  game_id?: string
  code?: string
  display_name?: string
  duration_seconds?: number
  initial_radius_m?: number
  lat?: number
  lng?: number
  accuracy_m?: number
  heading?: number
  observed_at?: number
  center_lat?: number
  center_lng?: number
  device_id?: string
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' }
  })
}

function distance(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = 6_371_000
  const p1 = aLat * Math.PI / 180
  const p2 = bLat * Math.PI / 180
  const dp = (bLat - aLat) * Math.PI / 180
  const dl = (bLng - aLng) * Math.PI / 180
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(h))
}

function bearing(aLat: number, aLng: number, bLat: number, bLng: number) {
  const p1 = aLat * Math.PI / 180
  const p2 = bLat * Math.PI / 180
  const dl = (bLng - aLng) * Math.PI / 180
  const y = Math.sin(dl) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
}

function headingDelta(a: number, b: number) {
  return Math.abs(((a - b + 540) % 360) - 180)
}

function safeRadius(initial: number, elapsed: number, duration: number, active: number) {
  const timeProgress = Math.min(1, Math.max(0, elapsed / duration))
  const playerFactor = Math.max(0.25, Math.min(1, active / 10))
  return Math.max(25, initial * (1 - timeProgress * 0.75) * playerFactor)
}

function code() {
  const digits = '0123456789'
  return Array.from({ length: 6 }, () => digits[Math.floor(Math.random() * digits.length)]).join('')
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader) return json({ error: 'Missing authorization' }, 401)
    const token = authHeader.replace('Bearer ', '')
    const { data: auth, error: authError } = await supabase.auth.getUser(token)
    if (authError || !auth.user) return json({ error: 'Invalid auth' }, 401)
    const body = await request.json() as Body
    const userId = auth.user.id

    if (body.action === 'restore') {
      if (!body.game_id) return json({ error: 'game_id required' }, 400)
      const { data: game } = await supabase.from('games').select('*')
        .eq('id', body.game_id).maybeSingle()
      if (!game) return json({ error: 'The saved game could not be restored' }, 404)
      const { data: players, error } = await supabase.from('game_players').select('*')
        .eq('game_id', body.game_id).order('joined_at')
      if (error) return json({ error: error.message }, 500)
      let player = (players ?? []).find((item) => item.user_id === userId)
      if (!player && body.device_id) {
        const devicePlayer = (players ?? []).find((item) => item.device_id === body.device_id)
        if (devicePlayer && devicePlayer.status !== 'left') {
          const { data: updated, error: updateError } = await supabase.from('game_players').update({
            user_id: userId
          }).eq('id', devicePlayer.id).select().maybeSingle()
          if (updateError || !updated) {
            return json({ error: 'Could not restore this device session' }, 409)
          }
          player = updated
        }
      }
      if (!player) return json({ error: 'Your saved player session could not be restored' }, 403)
      const { data: ammo } = await supabase.from('ammo_packages').select('id,lat,lng')
        .eq('game_id', body.game_id).is('claimed_by', null)
      return json({ game, player, players: players ?? [], ammo: ammo ?? [] })
    }

    if (body.action === 'create') {
      const duration = body.duration_seconds ?? 900
      const radius = body.initial_radius_m ?? 500
      if (duration < 300 || duration > 3600 || radius < 200 || radius > 1500) {
        return json({ error: 'Invalid game settings' }, 400)
      }
      if (body.center_lat !== undefined && (body.center_lat < -90 || body.center_lat > 90)) {
        return json({ error: 'Invalid latitude' }, 400)
      }
      if (body.center_lng !== undefined && (body.center_lng < -180 || body.center_lng > 180)) {
        return json({ error: 'Invalid longitude' }, 400)
      }
      const gameCode = code()
      const { data: game, error } = await supabase.from('games').insert({
        code: gameCode,
        creator_id: userId,
        duration_seconds: duration,
        initial_radius_m: radius,
        center_lat: body.center_lat ?? 51.5074,
        center_lng: body.center_lng ?? -0.1278
      }).select().single()
      if (error || !game) return json({ error: error?.message ?? 'Could not create game' }, 400)
      const { data: player, error: playerError } = await supabase.from('game_players').insert({
        game_id: game.id,
        user_id: userId,
        display_name: body.display_name ?? 'Player',
        device_id: body.device_id ?? null
      }).select().single()
      if (playerError || !player) return json({ error: playerError?.message ?? 'Could not add player' }, 400)
      return json({ game, player })
    }

    if (body.action === 'join') {
      if (!body.code) return json({ error: 'Game code is required' }, 400)
      const { data: game, error } = await supabase.from('games').select('*').eq('code', body.code).eq('status', 'lobby').maybeSingle()
      if (error || !game) return json({ error: 'Game not found or already closed' }, 404)
      if (!game.lobby_paused && Date.now() - Date.parse(game.lobby_started_at) >= 120_000) {
        return json({ error: 'Lobby has closed' }, 410)
      }
      if (body.device_id) {
        const { data: existing } = await supabase.from('game_players').select('*')
          .eq('game_id', game.id).eq('device_id', body.device_id).maybeSingle()
        if (existing) {
          if (existing.status === 'left') return json({ error: 'This device already left the game' }, 409)
          const { data: player, error } = await supabase.from('game_players').update({
            user_id: userId,
            display_name: body.display_name ?? existing.display_name
          }).eq('id', existing.id).select().maybeSingle()
          if (error || !player) return json({ error: 'Could not restore this device' }, 409)
          return json({ game, player })
        }
      }
      const { count } = await supabase.from('game_players').select('*', { count: 'exact', head: true }).eq('game_id', game.id)
      if ((count ?? 0) >= 50) return json({ error: 'Game is full (50 players)' }, 409)
      const { data: player, error: playerError } = await supabase.from('game_players').insert({
        game_id: game.id,
        user_id: userId,
        display_name: body.display_name ?? 'Player',
        device_id: body.device_id ?? null
      }).select().single()
      if (playerError || !player) return json({ error: playerError?.message ?? 'Could not join' }, 409)
      return json({ game, player })
    }

    if (body.action === 'start') {
      if (!body.game_id) return json({ error: 'game_id required' }, 400)
      const { data: game } = await supabase.from('games').select('*').eq('id', body.game_id).maybeSingle()
      if (!game) return json({ error: 'Game not found' }, 404)
      const timeout = !game.lobby_paused && Date.now() - Date.parse(game.lobby_started_at) >= 120_000
      if (game.creator_id !== userId && !timeout) return json({ error: 'Only creator can start early' }, 403)
      const { count } = await supabase.from('game_players').select('*', { count: 'exact', head: true }).eq('game_id', game.id)
      if ((count ?? 0) < 2) return json({ error: 'At least 2 players are required' }, 409)
      const { data: started, error } = await supabase.from('games').update({
        status: 'active',
        started_at: new Date().toISOString()
      }).eq('id', game.id).eq('status', 'lobby').select().maybeSingle()
      if (error || !started) return json({ error: 'Game could not be started' }, 409)
      const packageCount = (count ?? 0) <= 10 ? 4 : (count ?? 0) <= 25 ? 6 : 8
      const packages = Array.from({ length: packageCount }, (_, index) => ({
        game_id: game.id,
        lat: game.center_lat + Math.sin(index * 2.4) * (12 / 111_000),
        lng: game.center_lng + Math.cos(index * 2.4) * (12 / 82_000),
        amount: (count ?? 0) <= 10 ? 8 : (count ?? 0) <= 25 ? 6 : 4,
        expires_at: new Date(Date.now() + game.duration_seconds * 1000).toISOString()
      }))
      await supabase.from('ammo_packages').insert(packages)
      return json({ game: started })
    }

    if (body.action === 'pause_lobby' || body.action === 'resume_lobby') {
      if (!body.game_id) return json({ error: 'game_id required' }, 400)
      const { data: game } = await supabase.from('games').select('*').eq('id', body.game_id).maybeSingle()
      if (!game || game.creator_id !== userId) return json({ error: 'Only creator can pause lobby' }, 403)
      if (body.action === 'pause_lobby') {
        const { data: updated } = await supabase.from('games').update({
          lobby_paused: true,
          lobby_paused_at: new Date().toISOString()
        }).eq('id', game.id).select().maybeSingle()
        return json({ game: updated })
      }
      const elapsed = game.lobby_paused_at
        ? Date.parse(game.lobby_paused_at) - Date.parse(game.lobby_started_at)
        : 0
      const { data: updated } = await supabase.from('games').update({
        lobby_paused: false,
        lobby_paused_at: null,
        lobby_started_at: new Date(Date.now() - elapsed).toISOString()
      }).eq('id', game.id).select().maybeSingle()
      return json({ game: updated })
    }

    if (body.action === 'leave') {
      if (!body.game_id) return json({ error: 'game_id required' }, 400)
      const { data: game } = await supabase.from('games').select('*')
        .eq('id', body.game_id).maybeSingle()
      if (!game) return json({ error: 'Game not found' }, 404)
      const { data: player } = await supabase.from('game_players').select('*')
        .eq('game_id', body.game_id).eq('user_id', userId).maybeSingle()
      if (!player) return json({ error: 'Player not found' }, 403)
      const now = new Date().toISOString()
      const { data: updatedPlayer, error: leaveError } = await supabase.from('game_players').update({
        status: 'left',
        left_at: now
      }).eq('id', player.id).select().maybeSingle()
      if (leaveError || !updatedPlayer) return json({ error: 'Could not leave game' }, 409)

      if (game.status !== 'finished') {
        const { count } = await supabase.from('game_players').select('*', { count: 'exact', head: true })
          .eq('game_id', body.game_id).neq('status', 'left')
        if ((count ?? 0) === 0) {
          await supabase.from('games').update({
            status: 'finished',
            finished_at: now,
            close_reason: 'all_players_left',
            winner_player_id: null
          }).eq('id', body.game_id)
        }
      }
      return json({ game, player: updatedPlayer })
    }

    if (body.action === 'update_location') {
      if (!body.game_id || body.lat === undefined || body.lng === undefined || body.accuracy_m === undefined ||
          body.observed_at === undefined) return json({ error: 'Location required' }, 400)
      const { data: game } = await supabase.from('games').select('*')
        .eq('id', body.game_id).eq('status', 'active').maybeSingle()
      if (!game) return json({ error: 'Game is not active' }, 409)
      const { data: player } = await supabase.from('game_players').select('*')
        .eq('game_id', body.game_id).eq('user_id', userId).eq('status', 'active').maybeSingle()
      if (!player) return json({ error: 'Active player not found' }, 403)
      if (body.accuracy_m > 30 || Date.now() - body.observed_at > 10_000) {
        return json({ error: 'Location is stale or inaccurate' }, 400)
      }
      const { data: previousLocation } = await supabase.from('player_locations').select('*')
        .eq('player_id', player.id).maybeSingle()
      const ranMeters = previousLocation && body.observed_at > Date.parse(previousLocation.observed_at)
        ? distance(previousLocation.lat, previousLocation.lng, body.lat, body.lng)
        : 0
      const { count: activeCount } = await supabase.from('game_players').select('*', { count: 'exact', head: true })
        .eq('game_id', body.game_id).eq('status', 'active')
      const elapsed = Math.floor((Date.now() - Date.parse(game.started_at)) / 1000)
      const radius = safeRadius(game.initial_radius_m, elapsed, game.duration_seconds, activeCount ?? 1)
      if (distance(body.lat!, body.lng!, game.center_lat, game.center_lng) > radius) {
        return json({ error: 'Outside safe zone' }, 409)
      }
      if (ranMeters > 0) {
        await supabase.from('game_players').update({
          distance_m: player.distance_m + ranMeters
        }).eq('id', player.id)
      }
      await supabase.from('player_locations').upsert({
        player_id: player.id,
        lat: body.lat,
        lng: body.lng,
        accuracy_m: body.accuracy_m,
        heading: body.heading ?? null,
        observed_at: new Date(body.observed_at).toISOString()
      })
      const { data: packages } = await supabase.from('ammo_packages').select('*')
        .eq('game_id', body.game_id).is('claimed_by', null).gt('expires_at', new Date().toISOString())
      const packageItem = (packages ?? []).find((item) =>
        distance(body.lat!, body.lng!, item.lat, item.lng) <= 20
      )
      if (packageItem) {
        const { data: claimed } = await supabase.from('ammo_packages').update({
          claimed_by: player.id,
          claimed_at: new Date().toISOString()
        }).eq('id', packageItem.id).is('claimed_by', null).select().maybeSingle()
        if (claimed) {
          await supabase.from('game_players').update({ ammo: player.ammo + packageItem.amount }).eq('id', player.id)
          return json({ accepted: true, message: `Ammo package collected: +${packageItem.amount}` })
        }
      }
      return json({ accepted: true, message: 'Location updated' })
    }

    if (body.action === 'tag') {
      if (!body.game_id || body.lat === undefined || body.lng === undefined || body.accuracy_m === undefined ||
          body.heading === undefined || body.observed_at === undefined) {
        return json({ error: 'Fresh location and heading required' }, 400)
      }
      const { data: game } = await supabase.from('games').select('*').eq('id', body.game_id).eq('status', 'active').maybeSingle()
      if (!game) return json({ error: 'Game is not active' }, 409)
      const { data: shooter } = await supabase.from('game_players').select('*')
        .eq('game_id', body.game_id).eq('user_id', userId).eq('status', 'active').maybeSingle()
      if (!shooter) return json({ error: 'Active player not found' }, 403)
      if (shooter.ammo <= 0) return json({ error: 'No shots remaining' }, 409)
      if (shooter.last_tag_at && Date.now() - Date.parse(shooter.last_tag_at) < 5_000) {
        return json({ error: 'Tag cooldown active' }, 429)
      }
      if (body.accuracy_m > 30 || Date.now() - body.observed_at > 10_000) {
        return json({ error: 'Location is stale or inaccurate' }, 400)
      }
      const { data: gamePlayers } = await supabase.from('game_players').select('id')
        .eq('game_id', body.game_id).eq('status', 'active').neq('id', shooter.id)
      const playerIds = (gamePlayers ?? []).map((item) => item.id)
      const { data: targets } = await supabase.from('player_locations').select('player_id,lat,lng,accuracy_m,observed_at')
        .in('player_id', playerIds)
      const eligible = (targets ?? []).find((target) => {
        if (target.accuracy_m > 30 || Date.now() - Date.parse(target.observed_at) > 10_000) return false
        const range = distance(body.lat!, body.lng!, target.lat, target.lng)
        const heading = bearing(body.lat!, body.lng!, target.lat, target.lng)
        return range <= 30 && headingDelta(body.heading!, heading) <= 35
      })
      if (!eligible) return json({ accepted: false, message: 'No eligible opponent in range' })
      const { data: targetPlayer } = await supabase.from('game_players').select('*')
        .eq('id', eligible.player_id).eq('game_id', body.game_id).eq('status', 'active').maybeSingle()
      if (!targetPlayer) return json({ accepted: false, message: 'Target is no longer active' })
      const nextHits = targetPlayer.hits + 1
      await supabase.from('tags').insert({ game_id: body.game_id, shooter_id: shooter.id, target_id: targetPlayer.id, accepted: true })
      await supabase.from('game_players').update({
        hits: nextHits,
        status: nextHits >= 3 ? 'eliminated' : 'active'
      }).eq('id', targetPlayer.id)
      const kill = nextHits >= 3
      await supabase.from('game_players').update({
        ammo: shooter.ammo - 1 + (kill ? 5 : 0),
        last_tag_at: new Date().toISOString()
      }).eq('id', shooter.id)
      const { count } = await supabase.from('game_players').select('*', { count: 'exact', head: true })
        .eq('game_id', body.game_id).eq('status', 'active')
      if ((count ?? 0) <= 1) {
        const { data: winner } = await supabase.from('game_players').select('id').eq('game_id', body.game_id)
          .eq('status', 'active').maybeSingle()
        await supabase.from('games').update({
          status: 'finished',
          winner_player_id: winner?.id ?? null,
          finished_at: new Date().toISOString(),
          close_reason: 'winner_eliminated'
        }).eq('id', body.game_id)
        const { data: allPlayers } = await supabase.from('game_players').select('id').eq('game_id', body.game_id)
        await supabase.from('player_locations').delete().in('player_id', (allPlayers ?? []).map((item) => item.id))
      }
      return json({ accepted: true, message: kill ? 'Accepted: opponent eliminated · +5 shots' : 'Accepted: opponent hit' })
    }

    return json({ error: 'Unknown action' }, 400)
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Server error' }, 500)
  }
})
