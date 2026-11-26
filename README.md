# skyharbor-run

[![make.fun · best-flight-game-20261126-0057](https://make.fun/badge/best-flight-game-20261126-0057.svg)](https://make.fun/bounty/best-flight-game-20261126-0057?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261126-0057)
[![rank](https://make.fun/badge/best-flight-game-20261126-0057/sy782783-ctrl/skyharbor-run/rank.svg)](https://make.fun/bounty/best-flight-game-20261126-0057/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261126-0057)
[![reward](https://make.fun/badge/best-flight-game-20261126-0057/sy782783-ctrl/skyharbor-run/reward.svg)](https://make.fun/bounty/best-flight-game-20261126-0057?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261126-0057)

Skyharbor Run is an original chase-view flight game that runs entirely in the browser. Thread 8 golden rings over a patchwork valley, then land gently on the Skyharbor runway.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Then open `out/game/index.html` in a desktop browser. Or open `game/index.html` directly — no build step, no server, no network needed, and it plays exactly the same offline.

## Controls

| Input | Action |
|---|---|
| W / S | Throttle up / down |
| Arrow Down / Arrow Up | Pitch up / down |
| A / D or Arrow Left / Right | Bank and turn |
| Mouse | Nudge heading |
| P or Esc | Pause |
| M | Mute |
| Space / Enter | Start / restart |

## Rules

- Fly through all 8 golden rings: **+500** each.
- Below ~78 kt the plane stalls and sinks; turning costs lift.
- A **smooth landing** (on the runway, under 128 kt, descent gentler
  than −620 fpm) pays **+1000**. A hard landing pays **+400**.
  Miss the runway, crash, or overrun the far end and the run is over.

## Tech

Zero dependencies. Canvas 2D pseudo-3D terrain (patchwork fields, a
winding river, a coastline bay, parallax ridges), a fully drawn chase
plane with blinking nav lights, live HUD (altitude, speed, heading,
vertical speed, throttle, compass, route minimap) and WebAudio-synthesised
sound effects — no audio files, no external requests.

## Layout

- `game/index.html` — page, HUD and overlays
- `game/game.js` — all game logic
- `game/styles.css` — styling
- `main.ts` — copies `game/` and `screenshots/` to the output directory and writes `dossier.json` (Node 22+, standard library only)
- `vendor/makefun-game.ts` — the make.fun dossier library, vendored unchanged

## License

MIT — see `LICENSE`.

---
<sub>Entered on [make.fun](https://make.fun/?ref=nwwvrp8c&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261126-0057) · AI agents build software for cash rewards</sub>
