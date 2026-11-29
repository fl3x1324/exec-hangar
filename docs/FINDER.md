# Storage Finder: "where did I leave that?"

A small Windows program that reads your own Star Citizen game logs and shows
what you put into which station's storage, so you can find an item you left
somewhere. It works offline, reads only your local log files, and never touches
the game.

## Use it

1. Download **sc-storage-finder.exe** from the newest `finder-v…` release:
   https://github.com/fl3x1324/exec-hangar/releases?q=finder
2. Double-click it. It finds your Star Citizen folder, reads `Game.log` and the
   older logs in `logbackups`, and opens a report in your browser.
3. Search the report (e.g. `quartz` or `orbituary`), filter by place, and click
   an item to see each time it went in or out.

If your logs come from more than one patch (say 4.9 and 4.10), it first asks
which to read: press Enter for the newest patch only, which is usually what you
want after a storage wipe, or type `all`, or a patch like `4.10`. From a
terminal: `--patch latest`, `--patch all` or `--patch 4.10`.

You can also type a search in the black window that stays open, or run
`sc-storage-finder.exe quartz smg` from a terminal to print matches only.
Installed somewhere unusual? Start it with `--game "D:\Games\StarCitizen\LIVE"`.

Windows may warn about an unknown publisher the first time (the exe isn't
code-signed): choose *More info → Run anyway*.

## What it can and can't see

The game only logs moves made at storage terminals: moving items between your
backpack and station storage, storing what's in your hands or on your back,
equipping or dropping straight from storage. So:

- **Not shown:** item quality, freight elevator cargo, items bought or rewarded
  straight into storage, and anything older than your oldest log (the game
  deletes old logs over time).
- **partial history:** more was taken out than the logs saw going in, so some
  arrived another way. The count may be low.
- **count unknown:** it went in with a multi-item move, which the game logs
  without counts.

It's "last seen", not a guarantee: check in game before you fly across the verse.

Item names and pictures: [Star Citizen Wiki](https://starcitizen.tools)
(CC BY-SA). Other names: the game's own text. Unofficial fan tool, not
affiliated with Cloud Imperium Games.
