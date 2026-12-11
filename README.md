# NGame

NGame is a responsive social word-game prototype featuring a playable Mix & Match game, game rooms, local player profiles, invitations, history and a restricted demo admin view.

## Run locally

```powershell
npm install
npm run dev
```

Open the URL printed by Vite (usually `http://localhost:5173`). For a production-style check, run `npm run build` then `npm run preview`.

## Current data model

This initial release keeps demo data in the browser's local storage, so every button is usable without a backend or secrets. Production authentication, private multiplayer rooms, realtime synchronization, server-authoritative scoring, database migrations, RLS and admin MFA remain deliberately unconnected until the specified Supabase project is verified and connected.

## Deploy

This is a static Vite application. Build with `npm run build` and deploy the resulting `dist` directory. A `vercel.json` is included for Vercel.
