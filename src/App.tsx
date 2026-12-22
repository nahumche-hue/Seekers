import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { GameMap } from './map'
import { QrScanner } from './qr-scanner'
import { setupError, supabase, supabaseConfigured } from './supabase'
import { getDeviceId } from './device-id'
import {
  clearPersistedState,
  readPersistedState,
  writePersistedState,
  type Mode,
  type Screen
} from './session-state'
import {
  HITS_TO_ELIMINATE,
  STARTING_AMMO,
  isEligibleTag,
  rankPlayers,
  safeZoneRadius,
  type Game,
  type Player,
  type Position
} from './game'

interface ApiResult<T> {
  data?: T
  error?: { name?: string; message?: string; context?: unknown }
}

function App() {
  const [initialState] = useState(readPersistedState)
  const [deviceId] = useState(getDeviceId)
  const [screen, setScreen] = useState<Screen>(initialState?.screen ?? 'home')
  const [mode, setMode] = useState<Mode>(initialState?.mode ?? 'demo')
  const [game, setGame] = useState<Game | null>(initialState?.game ?? null)
  const [player, setPlayer] = useState<Player | null>(initialState?.player ?? null)
  const [players, setPlayers] = useState<Player[]>(initialState?.players ?? [])
  const [code, setCode] = useState(initialState?.code ?? '')
  const [name, setName] = useState(initialState?.name ?? 'Player')
  const [radius, setRadius] = useState(500)
  const [duration, setDuration] = useState(5)
  const [position, setPosition] = useState<Position | null>(initialState?.position ?? null)
  const [headingAvailable, setHeadingAvailable] = useState(false)
  const [locationPermission, setLocationPermission] = useState<'unknown' | 'granted' | 'denied'>('unknown')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [networkStatus, setNetworkStatus] = useState<'online' | 'offline'>(navigator.onLine ? 'online' : 'offline')
  const [demoHits, setDemoHits] = useState(0)
  const [demoAmmo, setDemoAmmo] = useState(STARTING_AMMO)
  const [demoEliminated, setDemoEliminated] = useState(false)
  const [ammoPackages, setAmmoPackages] = useState<Array<{ id: string; lat: number; lng: number }>>([])
  const [now, setNow] = useState(Date.now())
  const watchId = useRef<number | null>(null)
  const locationFresh = position ? now - position.observed_at <= 10_000 : false
  const locationAccurate = position ? position.accuracy_m <= 30 : false
  const readCurrentPosition = useCallback((): Promise<Position | null> => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        setLocationPermission('denied')
        resolve(null)
        return
      }
      navigator.geolocation.getCurrentPosition(
        (geo) => {
          const next = {
            lat: geo.coords.latitude,
            lng: geo.coords.longitude,
            accuracy_m: geo.coords.accuracy,
            heading: null,
            observed_at: geo.timestamp || Date.now()
          }
          setPosition(next)
          setLocationPermission('granted')
          resolve(next)
        },
        (geoError) => {
          setLocationPermission('denied')
          setError(geoError.code === geoError.PERMISSION_DENIED
            ? 'Location permission was denied. The game cannot start.'
            : 'A fresh location could not be obtained. Move to an open area and retry.')
          resolve(null)
        },
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 }
      )
    })
  }, [])

  useEffect(() => {
    writePersistedState({ screen, mode, game, player, players, code, name, position })
  }, [screen, mode, game, player, players, code, name, position])

  useEffect(() => {
    const handleOnline = () => {
      setNetworkStatus('online')
      if (game && mode === 'server') {
        void refreshGame(game.id)
        void refreshPlayers(game.id)
      }
    }
    const handleOffline = () => setNetworkStatus('offline')
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [game, mode])

  const ensureAuth = useCallback(async (forceRefresh = false) => {
    if (!supabase) throw new Error(setupError())
    let session: { expires_at?: number; user: { id: string } } | null = null
    try {
      const { data } = await supabase.auth.getSession()
      session = data.session
    } catch (caught) {
      if (!/jwt|token/i.test(caught instanceof Error ? caught.message : '')) throw caught
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
      if (signOutError) throw signOutError
      const { data: signedIn, error: authError } = await supabase.auth.signInAnonymously()
      if (authError) throw authError
      if (signedIn.session) {
        const { error: setSessionError } = await supabase.auth.setSession({
          access_token: signedIn.session.access_token,
          refresh_token: signedIn.session.refresh_token
        })
        if (setSessionError) throw setSessionError
      }
      return signedIn.session?.user.id ?? null
    }
    if (!forceRefresh && session && (session.expires_at ?? 0) * 1000 > Date.now() + 30_000) {
      return session.user.id
    }
    const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession()
    if (!refreshError && refreshed.session) return refreshed.session.user.id
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
    if (signOutError) throw signOutError
    const { data: signedIn, error: authError } = await supabase.auth.signInAnonymously()
    if (authError) throw authError
    if (signedIn.session) {
      const { error: setSessionError } = await supabase.auth.setSession({
        access_token: signedIn.session.access_token,
        refresh_token: signedIn.session.refresh_token
      })
      if (setSessionError) throw setSessionError
    }
    return signedIn.session?.user.id ?? null
  }, [])

  useEffect(() => {
    if (!initialState?.game || initialState.mode !== 'server' || initialState.screen === 'home' || !supabase) return
    let active = true
    void (async () => {
      const userId = await ensureAuth(true)
      if (!userId) throw new Error('Your temporary game session is unavailable')
      const { data: restoredGame, error: gameError } = await supabase
        .from('games')
        .select('*')
        .eq('id', initialState.game?.id)
        .maybeSingle()
      if (gameError || !restoredGame) throw new Error('The saved game could not be restored')
      const { data: restoredPlayers, error: playersError } = await supabase
        .from('game_players')
        .select('*')
        .eq('game_id', restoredGame.id)
        .order('joined_at')
      if (playersError) throw playersError
      const restoredPlayer = (restoredPlayers ?? []).find((item) => item.user_id === userId)
      if (!restoredPlayer) throw new Error('Your saved player session could not be restored')
      if (!active) return
      if (restoredPlayer.status === 'left') {
        clearPersistedState()
        setGame(null)
        setPlayer(null)
        setPlayers([])
        setScreen('home')
        return
      }
      setGame(restoredGame as Game)
      setPlayer(restoredPlayer as Player)
      setPlayers((restoredPlayers ?? []) as Player[])
      if (restoredGame.status === 'active') setScreen('play')
      else if (restoredGame.status === 'finished') setScreen('summary')
      else setScreen('lobby')
    })().catch((caught) => {
      if (!active) return
      clearPersistedState()
      setScreen('home')
      setError(caught instanceof Error ? caught.message : 'Could not restore your game')
    })
    return () => { active = false }
  }, [initialState, ensureAuth])

  const invoke = useCallback(async <T,>(name: string, body: object): Promise<T> => {
    if (!supabase) throw new Error(setupError())
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let result: ApiResult<T>
      try {
        result = await supabase.functions.invoke(name, { body }) as ApiResult<T>
      } catch (caught) {
        if (attempt < 2 && /fetch|network|offline|timed? out/i.test(caught instanceof Error ? caught.message : '')) {
          await new Promise((resolve) => window.setTimeout(resolve, 300 * 2 ** attempt))
          continue
        }
        throw caught
      }
      if (!result.error) {
        if (!result.data) throw new Error('Server returned no result')
        return result.data
      }

      let message = result.error.message ?? 'Server request failed'
      const context = result.error.context
      if (context && typeof context === 'object' && 'clone' in context &&
          typeof context.clone === 'function') {
        try {
          const responseBody = await context.clone().json() as { error?: unknown }
          if (typeof responseBody.error === 'string') message = responseBody.error
        } catch (caught) {
          if (!(caught instanceof SyntaxError)) throw caught
        }
      }
      const status = context && typeof context === 'object' && 'status' in context &&
        typeof context.status === 'number' ? context.status : 0
      if (status === 401 || /invalid auth/i.test(message)) {
        await ensureAuth(true)
        continue
      }
      const transient = result.error.name === 'FunctionsFetchError' ||
        result.error.name === 'FunctionsRelayError' ||
        status >= 500 ||
        /fetch|network|offline|timed? out|temporarily unavailable/i.test(message)
      if (attempt < 2 && transient) {
        await new Promise((resolve) => window.setTimeout(resolve, 300 * 2 ** attempt))
        continue
      }
      throw new Error(message)
    }
    throw new Error('Server request failed')
  }, [ensureAuth])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const qrCode = params.get('code')
    if (qrCode) {
      setCode(qrCode.toUpperCase())
      setScreen('join')
    }
  }, [])

  useEffect(() => {
    if (!game || mode !== 'server' || !supabase) return
    const client = supabase
    const channel = client.channel(`game-${game.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${game.id}` }, (payload) => {
        setGame(payload.new as Game)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_players', filter: `game_id=eq.${game.id}` }, () => {
        void refreshPlayers(game.id)
      })
      .subscribe()
    return () => { void client.removeChannel(channel) }
  }, [game, mode])

  useEffect(() => {
    if (!game || mode !== 'server' || screen !== 'lobby' || !supabase) return
    const refresh = () => { void refreshPlayers(game.id) }
    refresh()
    const interval = window.setInterval(refresh, 3_000)
    return () => window.clearInterval(interval)
  }, [game, mode, screen])
  async function refreshGame(gameId: string) {
    if (!supabase) return
    const { data, error: queryError } = await supabase
      .from('games')
      .select('*')
      .eq('id', gameId)
      .maybeSingle()
    if (queryError) setError(queryError.message)
    else if (data) setGame(data as Game)
  }

  useEffect(() => {
    if (game?.status === 'active' && screen === 'lobby') setScreen('play')
    if (game?.status === 'finished') setScreen('summary')
  }, [game?.status, player?.status, screen])

  useEffect(() => {
    if (!game || game.status !== 'active' || mode !== 'server' || !position || !supabase) return
    const sendLocation = () => {
      void invoke('game-action', {
        action: 'update_location',
        game_id: game.id,
        lat: position.lat,
        lng: position.lng,
        accuracy_m: position.accuracy_m,
        heading: position.heading,
        observed_at: position.observed_at
      }).then(() => {
        void refreshPlayers(game.id)
        void refreshAmmo(game.id)
      }).catch((caught) => {
        const message = caught instanceof Error ? caught.message : 'Location update failed'
        if (/game is not active/i.test(message)) return
        setError(message)
        if (/stale|inaccurate/i.test(message)) void readCurrentPosition()
      })
    }
    sendLocation()
  }, [game, mode, position, readCurrentPosition, invoke])

  useEffect(() => {
    return () => {
      if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current)
    }
  }, [])

  async function refreshPlayers(gameId: string) {
    if (!supabase) return
    const { data, error: queryError } = await supabase
      .from('game_players')
      .select('*')
      .eq('game_id', gameId)
      .order('joined_at')
    if (queryError) setError(queryError.message)
    else {
      const next = (data ?? []) as Player[]
      setPlayers(next)
      setPlayer((current) => next.find((item) => item.id === current?.id) ?? current)
    }

  }

  async function refreshAmmo(gameId: string) {
    if (!supabase) return
    const { data, error: queryError } = await supabase
      .from('ammo_packages')
      .select('id,lat,lng')
      .eq('game_id', gameId)
      .is('claimed_by', null)
    if (queryError) setError(queryError.message)
    else setAmmoPackages((data ?? []) as Array<{ id: string; lat: number; lng: number }>)
  }

  async function createServerGame() {
    setError('')
    setLoading(true)
    try {
      const locationPromise = readCurrentPosition()
      await ensureAuth()
      await requestOrientationPermission()
      const center = await locationPromise
      if (!center) throw new Error('Location consent is required to create a game')
      const result = await invoke<{ game: Game; player: Player }>('game-action', {
        action: 'create',
        display_name: name.trim() || 'Player',
        duration_seconds: duration * 60,
        initial_radius_m: radius,
        center_lat: center.lat,
        center_lng: center.lng,
        device_id: deviceId
      })
      setGame(result.game)
      setPlayer(result.player)
      setPlayers([result.player])
      setScreen('lobby')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not create game')
    } finally {
      setLoading(false)
    }

  }

  function goHome() {
    clearPersistedState()
    if (watchId.current !== null) {
      navigator.geolocation.clearWatch(watchId.current)
      watchId.current = null
    }
    setGame(null)
    setPlayer(null)
    setPlayers([])
    setPosition(null)
    setCode('')
    setError('')
    setDemoHits(0)
    setDemoAmmo(STARTING_AMMO)
    setDemoEliminated(false)
    setAmmoPackages([])
    setHeadingAvailable(false)
    setLocationPermission('unknown')
    setScreen('home')
  }

  async function leaveGame() {
    setLoading(true)
    setError('')
    try {
      if (mode === 'server' && game) {
        await invoke<{ game: Game; player: Player }>('game-action', {
          action: 'leave',
          game_id: game.id
        })
      }
      goHome()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not leave game')
    } finally {
      setLoading(false)
    }
  }

  async function joinServerGame() {
    setError('')
    setLoading(true)
    try {
      const locationPromise = readCurrentPosition()
      await ensureAuth()
      await requestOrientationPermission()
      const location = await locationPromise
      if (!location) throw new Error('Location consent is required to join')
      const result = await invoke<{ game: Game; player: Player }>('game-action', {
        action: 'join',
        code: code.trim(),
        display_name: name.trim() || 'Player',
        device_id: deviceId
      })
      setGame(result.game)
      setPlayer(result.player)
      await refreshPlayers(result.game.id)
      setScreen('lobby')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not join game')
    } finally {
      setLoading(false)
    }
  }

  function createDemoGame() {
    const demoGame: Game = {
      id: 'demo',
      code: '123456',
      creator_id: 'demo-user',
      status: 'lobby',
      duration_seconds: duration * 60,
      lobby_started_at: new Date().toISOString(),
      lobby_paused: false,
      lobby_paused_at: null,
      started_at: null,
      center_lat: 51.5074,
      center_lng: -0.1278,
      initial_radius_m: radius,
      winner_player_id: null,
      finished_at: null,
      close_reason: null
    }
    const demoPlayer: Player = {
      id: 'demo-player',
      game_id: 'demo',
      user_id: 'demo-user',
      display_name: name.trim() || 'Demo player',
      status: 'active',
      hits: 0,
      ammo: STARTING_AMMO,
      last_tag_at: null,
      joined_at: new Date().toISOString(),
      left_at: null,
      distance_m: 0
    }
    setGame(demoGame)
    setPlayer(demoPlayer)
    setPlayers([demoPlayer])
    setScreen('lobby')
  }

  function joinDemoGame() {
    if (code.trim() !== '123456') {
      setError('Local demo uses code 123456.')
      return
    }
    if (!position || !locationFresh) {
      setMessage('Location reading is stale. Waiting for a fresh reading.')
      void readCurrentPosition()
      return
    }
    if (!locationAccurate) {
      setMessage(`Location accuracy is too poor (${Math.round(position.accuracy_m)} m). Wait for a better reading.`)
      void readCurrentPosition()
      return
    }
    createDemoGame()
  }

  async function startGame() {
    if (!game) return
    if (mode === 'demo') {
      setGame({ ...game, status: 'active', started_at: new Date().toISOString() })
      setScreen('play')
      return
    }
    if (game.creator_id !== player?.user_id) {
      setError('Only the creator can start the game')
      return
    }
    if (players.length < 2) {
      setError('At least 2 players are required')
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await invoke<{ game: Game }>('game-action', { action: 'start', game_id: game.id })
      setGame(result.game)
      await refreshAmmo(game.id)
      setScreen('play')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not start game')
    } finally {
      setLoading(false)
    }
  }

  async function pauseLobby() {
    if (!game) return
    if (mode === 'demo') {
      if (game.lobby_paused) {
        const elapsed = Date.parse(game.lobby_paused_at ?? game.lobby_started_at) - Date.parse(game.lobby_started_at)
        setGame({
          ...game,
          lobby_paused: false,
          lobby_paused_at: null,
          lobby_started_at: new Date(Date.now() - elapsed).toISOString()
        })
      } else {
        setGame({ ...game, lobby_paused: true, lobby_paused_at: new Date().toISOString() })
      }
      return
    }
    if (game.creator_id !== player?.user_id) {
      setError('Only the creator can pause the lobby')
      return
    }
    setLoading(true)
    try {
      const action = game.lobby_paused ? 'resume_lobby' : 'pause_lobby'
      const result = await invoke<{ game: Game }>('game-action', { action, game_id: game.id })
      setGame(result.game)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update lobby')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!game || mode !== 'server' || !['lobby', 'play'].includes(screen) || locationPermission !== 'granted') return
    const refresh = () => { void readCurrentPosition() }
    refresh()
    const interval = window.setInterval(refresh, 10_000)
    return () => window.clearInterval(interval)
  }, [game, locationPermission, mode, readCurrentPosition, screen])

  async function requestOrientationPermission() {
    if (!('DeviceOrientationEvent' in window)) return
    const event = window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>
    }
    if (typeof event.requestPermission === 'function') {
      try {
        const permission = await event.requestPermission()
        if (permission !== 'granted') {
          setHeadingAvailable(false)
          setError('Compass permission was denied. Fire will remain disabled.')
        }
      } catch {
        setError('Compass permission could not be requested. Fire will remain disabled.')
      }
    }
  }

  async function requestLocation() {
    setError('')
    if (!navigator.geolocation) {
      setLocationPermission('denied')
      setError('Location is unsupported on this device.')
      return
    }
    setLocationPermission('unknown')
    await requestOrientationPermission()
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current)
    watchId.current = navigator.geolocation.watchPosition(
      (geo) => {
        setLocationPermission('granted')
        setPosition({
          lat: geo.coords.latitude,
          lng: geo.coords.longitude,
          accuracy_m: geo.coords.accuracy,
          heading: null,
          observed_at: geo.timestamp || Date.now()
        })
      },
      () => {
        setLocationPermission('denied')
        setError('Location permission was denied. The game cannot start.')
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 }
    )
  }

  useEffect(() => {
    const handler = (event: DeviceOrientationEvent) => {
      const alpha = event.alpha
      if (alpha !== null) {
        setHeadingAvailable(true)
        setPosition((current) => current ? { ...current, heading: alpha, observed_at: Date.now() } : current)
      }
    }
    window.addEventListener('deviceorientation', handler, true)
    return () => window.removeEventListener('deviceorientation', handler, true)
  }, [])

  async function fireTag() {
    if (!game || !position) {
      setMessage('Wait for a fresh location reading.')
      return
    }
    if (!headingAvailable) {
      setMessage('Compass permission or support is unavailable. Fire is disabled.')
      return
    }
    if (player?.status === 'eliminated') {
      setMessage('You are eliminated. Wait for the game to finish.')
      return
    }
    if (mode === 'demo') {
      const target = {
        ...position,
        lat: position.lat + 0.00005,
        accuracy_m: 10,
        observed_at: Date.now()
      }
      if (!isEligibleTag(position, target)) {
        setMessage('No eligible opponent in the heading cone.')
        return
      }
      setDemoAmmo((ammo) => ammo - 1)
      setDemoHits((hits) => {
        const next = hits + 1
        if (next >= HITS_TO_ELIMINATE) setDemoEliminated(true)
        return next
      })
      if (demoHits + 1 >= HITS_TO_ELIMINATE) setScreen('summary')
      setMessage('LOCAL DEMO: simulated tag. No server confirmation.')
      return
    }
    try {
      const result = await invoke<{ accepted: boolean; message: string }>('game-action', {
        action: 'tag',
        game_id: game.id,
        lat: position.lat,
        lng: position.lng,
        accuracy_m: position.accuracy_m,
        heading: position.heading,
        observed_at: position.observed_at
      })
      setMessage(result.message)
      await refreshPlayers(game.id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Tag request failed')
    }
  }

  const lobbySeconds = game
    ? game.lobby_paused
      ? Math.max(0, 120 - Math.floor((new Date(game.lobby_paused_at ?? game.lobby_started_at).getTime() - new Date(game.lobby_started_at).getTime()) / 1000))
      : Math.max(0, 120 - Math.floor((now - new Date(game.lobby_started_at).getTime()) / 1000))
    : 0

  const activePlayers = players.filter((item) => item.status === 'active').length
  const isCreator = Boolean(game && player && game.creator_id === player.user_id)
  const elapsed = game?.started_at ? Math.floor((now - new Date(game.started_at).getTime()) / 1000) : 0
  const radiusNow = game ? safeZoneRadius(game.initial_radius_m, elapsed, game.duration_seconds, activePlayers || 1) : 0
  const safe = position ? Math.sqrt(
    ((position.lat - (game?.center_lat ?? 0)) * 111_000) ** 2 +
    ((position.lng - (game?.center_lng ?? 0)) * 82_000) ** 2
  ) <= radiusNow : true
  const joinUrl = `${import.meta.env.VITE_PUBLIC_APP_URL ?? window.location.origin}${window.location.pathname}?code=${game?.code ?? ''}`

  const demoWinner = demoEliminated
  const summaryPlayers = rankPlayers(players)
  const winner = summaryPlayers.find((item) => item.id === game?.winner_player_id)
  const closeReason = game?.close_reason === 'all_players_left'
    ? 'All players left'
    : game?.close_reason === 'lobby_timeout_insufficient_players'
      ? 'Lobby timeout: fewer than two players remained'
      : game?.close_reason === 'winner_eliminated'
        ? 'A winner was determined'
        : 'The game duration ended'
  const screenContent = (() => {
    if (screen === 'home') return (
      <main className="panel">
        <p className="eyebrow">DIGITAL TAG · NO WEAPONS · NO CONTACT</p>
        <h1>Boundary Tag</h1>
        <p>Move inside a permitted outdoor play area and digitally tag nearby opponents.</p>
        <div className="notice">
          <strong>Safety first</strong>
          <span>Never enter roads, trespass, or unsafe/restricted areas. Stop and leave at any time.</span>
        </div>
        <button onClick={() => setScreen('create')} className="primary">Create game</button>
        <button onClick={() => setScreen('join')} className="secondary">Join by game number</button>
        <p className="muted">Guest play uses a game number only. No email or account is required.</p>
      </main>
    )
    if (screen === 'create') return (
      <main className="panel">
        <button className="back" onClick={() => setScreen('home')}>← Back</button>
        <h2>Create a private game</h2>
        <label>Player name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={24} /></label>
        <label>Starting safe-zone radius (m)<input type="range" min="200" max="1500" step="100" value={radius} onChange={(event) => setRadius(Number(event.target.value))} /><b>{radius} m</b></label>
        <label>Game duration (minutes)<input type="number" min="5" max="60" value={duration} onChange={(event) => setDuration(Number(event.target.value))} /></label>
        <div className="notice"><strong>Location consent</strong><span>We collect approximate location only while playing. Exact coordinates are retained only briefly for server validation and are deleted after the game.</span></div>
        <button className="primary" disabled={loading} onClick={() => {
          setMode(supabaseConfigured ? 'server' : 'demo')
          if (supabaseConfigured) void createServerGame()
          else createDemoGame()
        }}>{loading ? 'Creating…' : 'Create game'}</button>
        {!supabaseConfigured && <p className="muted">Supabase is not configured. Create will use clearly labeled local demo mode.</p>}
      </main>
    )
    if (screen === 'join') return (
      <main className="panel">
        <button className="back" onClick={() => setScreen('home')}>← Back</button>
        <h2>Join a game</h2>
        <QrScanner
          onScan={(scannedCode) => {
            setCode(scannedCode)
            setError('')
          }}
          onError={(message) => setError(message)}
        />
        <label>Game number<input value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} maxLength={6} inputMode="numeric" pattern="[0-9]*" /></label>
        <label>Player name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={24} /></label>
        <div className="notice"><strong>Location consent</strong><span>Location is used to validate tags and safe-zone status. You can deny and leave without joining.</span></div>
        <button type="button" className="secondary" onClick={() => void requestLocation()}>
          {locationPermission === 'granted' ? 'Location & sensors allowed' : 'Allow location & sensors'}
        </button>
        {locationPermission === 'denied' && <p className="error">Location or sensor permission was denied.</p>}
        <button className="primary" disabled={loading} onClick={() => {
          setMode(supabaseConfigured ? 'server' : 'demo')
          if (supabaseConfigured) void joinServerGame()
          else joinDemoGame()
        }}>{loading ? 'Joining…' : 'Join game'}</button>
        {!supabaseConfigured && <p className="muted">Local demo code: 123456</p>}
      </main>
    )
    if (screen === 'lobby' && game) return (
      <main className="panel">
        {mode === 'demo' && <p className="demo">LOCAL DEMO — NOT SERVER CONFIRMED</p>}
        <h2>Lobby · {game.code}</h2>
        <div className="countdown">{mode === 'demo' ? 'Manual start' : `${lobbySeconds}s`}</div>
        <p>{players.length} / 50 players · Lobby closes automatically after 2 minutes.</p>
        <div className="qr"><QRCodeSVG value={joinUrl} size={176} /></div>
        <p className="muted">Scan to open the join flow. Private games are access-controlled.</p>
        <p className="muted">Other players can open the app, choose <strong>Join by game number</strong>, and enter <strong>{game.code}</strong>.</p>
        <div className="notice"><strong>Before playing</strong><span>We will ask for location access. A player must explicitly consent. Compass heading is also required to fire.</span></div>
        <button className="primary" onClick={() => void requestLocation()}>{locationPermission === 'granted' ? 'Location allowed' : 'Allow location & compass'}</button>
        {isCreator && <button className="secondary" onClick={() => void pauseLobby()} disabled={loading}>{game.lobby_paused ? 'Resume countdown' : 'Pause countdown'}</button>}
        {isCreator && locationPermission === 'granted' && <button className="primary" onClick={() => void startGame()} disabled={loading || players.length < 2}>Start now</button>}
        {players.length < 2 && <p className="muted">At least 2 players are required to start.</p>}
        {locationPermission === 'denied' && <p className="error">Location denied. Fire and play are disabled.</p>}
        <button className="secondary" onClick={() => void leaveGame()} disabled={loading}>Leave game</button>
      </main>
    )
    if (screen === 'play' && game) return (
      <main className="game">
        {mode === 'demo' && <p className="demo">LOCAL DEMO — NOT SERVER CONFIRMED</p>}
        <header className="game-header">
          <span>{game.status === 'active' ? 'IN PLAY' : 'LOBBY'}</span>
          <strong>{game.started_at ? `${Math.max(0, game.duration_seconds - elapsed)}s` : '—'}</strong>
          <button onClick={() => void leaveGame()} aria-label="Leave game" disabled={loading}>Leave</button>
        </header>
        <GameMap
          center={[game.center_lat, game.center_lng]}
          radiusMeters={radiusNow}
          position={position ? [position.lat, position.lng] : null}
          safe={safe}
          coarseOpponents={ammoPackages.map((item) => [item.lat, item.lng] as [number, number])}
        />
        <div className="map-status">
          {!safe && <span className="warning">OUTSIDE SAFE ZONE</span>}
          {position && !locationFresh && <span className="warning">Location reading is stale · refreshing</span>}
          {position && locationFresh && !locationAccurate && <span className="warning">Location accuracy is poor ({Math.round(position.accuracy_m)} m) · wait for a better reading</span>}
          {!headingAvailable && <span className="warning">Compass unavailable · Fire disabled</span>}
        </div>
        <section className="controls">
          <div><b>{mode === 'demo' ? demoAmmo : player?.ammo ?? 0}</b><span>shots</span></div>
          <button className="fire" disabled={player?.status === 'eliminated' || !headingAvailable || !position || !locationFresh || !locationAccurate || !safe || (mode === 'demo' && demoAmmo <= 0)} onClick={() => void fireTag()}>
            FIRE / TAG
          </button>
          <div><b>{mode === 'demo' ? `${demoHits}/3` : activePlayers || 1}</b><span>{mode === 'demo' ? 'hits' : 'active'}</span></div>
        </section>
        {message && <p className="feedback" role="status">{message}</p>}
        <p className="reminder">Digital tagging only. No weapons, projectiles, or physical contact. Pause or leave if unsafe.</p>
      </main>
    )
    if (screen === 'summary') return (
      <main className="panel">
        <h2>{demoWinner ? 'Eliminated' : 'Game summary'}</h2>
        <p>{demoWinner ? 'You reached three hits in the local demo.' : closeReason}</p>
        {winner && <p><strong>Winner:</strong> {winner.display_name}</p>}
        <div className="leaderboard">
          <table>
            <thead><tr><th>#</th><th>Player</th><th>Result</th><th>Hits</th><th>Ammo</th><th>Distance</th></tr></thead>
            <tbody>
              {summaryPlayers.map((item, index) => (
                <tr key={item.id}>
                  <td>{index + 1}</td>
                  <td>{item.display_name}</td>
                  <td>{item.status}</td>
                  <td>{item.hits}</td>
                  <td>{item.ammo}</td>
                  <td>{Math.round(item.distance_m)} m</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button className="primary" onClick={goHome}>Back to Home</button>
      </main>
    )
    return null
  })()

  return (
    <>
      {networkStatus === 'offline' &&
        <div className="network-banner" role="status" title="Connection lost. Your game is kept open and will sync when online.">
          <span aria-hidden="true">⛔</span><span className="status-copy">Offline</span>
        </div>}
      {error &&
        <div className="global-error" role="status" aria-label={error} title={error}>
          <span aria-hidden="true">⚠</span><span className="status-copy">{error}</span>
        </div>}
      {screenContent}
    </>
  )
}

export default App
