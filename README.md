# Boundary Tag

A mobile-first PWA for private, location-based digital tagging. It is not a weapons or combat app: players only perform digital tags, with no projectiles or physical contact.

## Run locally

Requirements: Node 24+, npm, and a modern mobile browser. Location APIs require HTTPS except localhost.

```powershell
npm install
copy .env.example .env.local
npm run dev
```

Open the displayed localhost URL on a phone or desktop. If Supabase variables are absent, the app opens in **LOCAL DEMO — NOT SERVER CONFIRMED** mode. Demo code: `123456`. Demo behavior is intentionally local and cannot be treated as real multiplayer.

For real multiplayer:

1. Create a Supabase project.
2. In Authentication, enable Anonymous sign-ins.
3. Copy the project URL and anon key into `.env.local`.
4. Apply `supabase/migrations/202612200001_init.sql` and
   `supabase/migrations/202612200002_restrict_anonymous.sql` in the Supabase SQL editor.
5. Install Supabase CLI and deploy:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase functions deploy game-action --project-ref YOUR_PROJECT_REF
```

Set Supabase Edge Function secrets automatically from the linked project. The function uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, which Supabase supplies to deployed functions.

The app uses Supabase Auth anonymous guest login. It asks for location and compass consent before create/join. Exact locations are stored only in `player_locations`, blocked from browser RLS access, and deleted when a game finishes.

## Game rules

- 2–50 players; server rejects a full game.
- Lobby closes after 120 seconds. Creator can start early or pause/resume. A timeout starts the game automatically in the browser; a server-side scheduler is not included.
- Starting requires at least two players.
- A player has 25 shots. Every accepted tag uses one shot. Eliminating an opponent adds five.
- Three accepted hits eliminate a player. The last active player wins.
- Server accepted tags require fresh (<=10 seconds), accurate (<=30 m) location, a heading cone of 35 degrees, range <=30 m, and a five-second server cooldown.
- Safe-zone radius uses a deterministic schedule: time reduces radius to 25% of its initial value, and active-player count applies a 0.25–1.0 factor.
- Ammo packages are generated at game start. Package size is 8/6/4 shots for 1–10/11–25/26–50 players. Reaching within 20 m claims a package once.

## Map providers

The default provider is Leaflet with OpenStreetMap tiles. It is free for normal low-volume development, but OpenStreetMap's tile usage policy and attribution apply. Do not use it as an unrestricted commercial/high-volume service.

To use Google Maps, set `VITE_GOOGLE_MAPS_API_KEY`. Google Maps requires a billing-enabled Google Cloud project and may incur charges. A free credit or quota may exist, but this project does not claim it is always free. Restrict the browser key by HTTP referrer and API. Google attribution is supplied by Google Maps.

## Deploy to GitHub Pages

1. Push this repository to GitHub with `main` as the default branch.
2. In repository Settings → Pages, set Source to **GitHub Actions**.
3. Add repository variables `VITE_SUPABASE_URL`, `VITE_PUBLIC_APP_URL`; add secrets `VITE_SUPABASE_ANON_KEY` and optional `VITE_GOOGLE_MAPS_API_KEY`.
4. Push to `main` or run the workflow manually.

The workflow runs lint, tests, and build before deployment. GitHub Pages is free for public repositories, but Pages bandwidth/build limits and GitHub Actions usage limits apply. A custom domain and private repository may require a paid plan.

The Vite `base` is relative, so the PWA is compatible with repository subpaths. `VITE_PUBLIC_APP_URL` should be the full deployed URL (for example `https://user.github.io/repository`).

## Checks

```powershell
npm run lint
npm test
npm run build
```

## Known MVP limitations

- GPS and compass readings are approximate. Poor accuracy, stale readings, missing heading, and unsupported sensors disable/limit firing.
- Compass heading is device-dependent and may be unreliable; the app never claims a tag succeeded unless the server accepts it.
- Location spoofing and modified clients cannot be completely prevented. Supabase server validation raises the bar but does not make a phone GPS trustworthy.
- The fixed creator location is obtained from the browser. An outdoor game should confirm the permitted play area before starting.
- Lobby auto-start is browser-triggered; a server-side scheduler is not included. A tab that closes before timeout won't start the game.
- `player_locations` is exact server-only data. Coarse opponent indicators are not yet broadcast to clients; the MVP currently shows only the own location and safe zone.
- Supabase RLS is intentionally restrictive. The Edge Function uses the service role and must remain deployed and configured.
