# Gym

A workout log for the phone's Home Screen. It runs offline, and everything you log stays on the phone.

## How progress works

The default plan is to max out set 1, round the other sets out to 15, then add weight. Settings can change the target, the
restart point, whether the first set leads or all sets move together, and when weight goes up. Any lift can have its own rule.

Each session gets a **level**: the weight, plus how far the reps are toward the next weight, averaged over the sets. One more
rep on any set raises it. The chart, the Up / Held / Down verdicts and the next goal all come from that one number
(`src/progress.js`).

## Working on it

```
npm install
npm run build   # src/ -> index.html, sw.js
npm test
```

**Commit the built files with every change**; `npm test` fails when they are out of date. Pushing to `main` publishes the
app through a separate public repository: see [DEPLOYMENT.md](DEPLOYMENT.md).

| File | What it holds |
| --- | --- |
| `src/data.js` | Storage, migrations, backups, the lift library and workout templates |
| `src/progress.js` | Levels, verdicts, goals |
| `src/workout.js` | The workout in progress: add, swap, remove, save |
| `src/stats.js` | Records, calendar, the statistics written into backups |
| `src/main.jsx` | App state and navigation |
| `src/ui/` | Screens |
| `src/sw.js` | Opens the app from the phone's copy and fetches new versions in the background |

`data.json` is the history offered on first run. It is published with the app, so it is public.
