# Sonilo soundbank — grunds — coffee district

AI-generated audio bank created with [Sonilo](https://sonilo.com) (Pro trial, November 2026),
loudness-normalized (SFX −16 LUFS / music −18 LUFS / ambience −30 LUFS, TP −1.5) and encoded as OGG Vorbis q6.

## Usage doctrine

- **Round-robin the variations**: never play the same variant twice in a row; random pitch ±5% / volume ±1dB at runtime hides repetition further.
- Files are named `<event>_g<generation>v<variant>.ogg` — all files under one event folder are interchangeable variations.
- Beds (ambience/long music) are not seamless loops: crossfade ~2s at the loop point or alternate two cues.

## Events

### sfx/cafe_day_bed (120s target)
- prompt: `busy coffee shop interior ambience daytime: gentle crowd murmur, espresso machine steam bursts, cup clinks, chairs moving, warm lively cafe, seamless bed, no music`

### sfx/street_exterior_bed (120s target)
- prompt: `quiet city street ambience: distant traffic hum, occasional footsteps passing, birds, gentle urban outdoor tone, seamless bed, no music`

### sfx/evening_jazzbar_bed (120s target)
- prompt: `evening cafe bar ambience: low intimate crowd murmur, glassware clinks, soft lighting mood, relaxed nighttime social warmth, seamless bed, no music`

### sfx/gossip_swell (3s target)
- prompt: `crowd murmur suddenly swelling: hushed excited whispering spreading through a cafe, voices rising in intrigue then settling, gossip spreading, no distinct words`

### sfx/espresso_pull (4s target)
- prompt: `espresso shot being pulled: pressurized extraction stream into ceramic cup, rich liquid pour with machine pressure sound, cafe detail`

### sfx/steam_wand (3s target)
- prompt: `espresso machine steam wand frothing milk: powerful steam jet with milk turbulence, classic barista sound`

### sfx/cup_clink (1s target)
- prompt: `ceramic coffee cup placed on saucer: delicate porcelain clink, quiet cafe detail, single placement`

### sfx/till_register (2s target)
- prompt: `cash register cha-ching with drawer opening, classic cafe transaction bell, satisfying sale sound`

### sfx/doorbell (1.5s target)
- prompt: `small brass shop doorbell: gentle two-note jingle as door opens, welcoming cafe entrance`

### sfx/grinder (4s target)
- prompt: `coffee grinder grinding beans: mechanical whir with beans cracking, brief barista preparation sound`

### sfx/pour_water (3s target)
- prompt: `hot water pouring in a circular motion over coffee filter, gentle liquid stream, pour-over brewing detail`

### music/jazz_morning (120s)
- prompt: `gentle morning coffee jazz: soft piano trio, brushed drums, upright bass, relaxed optimistic awakening, cozy cafe atmosphere, no vocals, loopable`

### music/jazz_lunch (120s)
- prompt: `upbeat midday cafe jazz: lively piano trio with walking bass, energetic but relaxed, bustling lunch hour warmth, no vocals, loopable`

### music/jazz_evening (120s)
- prompt: `late evening jazz: mellow saxophone over slow piano trio, smoky intimate nighttime mood, relaxed and sophisticated, no vocals, loopable`

## Integration design — how this bank is meant to be played

**Beds follow place and time.** Three beds crossfade by camera/location and
time-of-day: `cafe_day_bed` (interior daytime — espresso machine presence),
`street_exterior_bed` (outside on the street), `evening_jazzbar_bed` (after
dark). `jazz_lunch` is the one generated jazz loop (lunchtime energy) —
morning/evening jazz remain ungenerated, see the gap note below.

**`gossip_swell` is the signature.** Word-of-mouth is literally grunds' core
mechanic — when gossip spreads between patrons or a rumor jumps tables, this
murmur-swell plays. It should become the sound players associate with
information moving through the café. Quiet, but unmistakable once learned.

**One-shots tie to café sim events**: `espresso_pull`/`grinder`/`steam_wand`
per drink order (they *are* the café working), `cup_clink` on service,
`till_register` on payment, `doorbell` on customer entry/exit,
`pour_water` for filter drinks. Density of these one-shots is the busyness of
the café made audible — quiet morning vs rush should differ mostly through
one-shot density, not the bed.

## Provenance & license

- Generated 2026-11-26 under the Sonilo Pro trial on the papaandthejimjams@gmail.com account.
- Full generation records (task JSON with timestamps, prompts, file ids) are archived in the
  `sonilo-audio-pipeline` repository under `out/provenance/tasks/` — keep them as license evidence.
- Original m4a masters + normalized wav masters live in `sonilo-audio-pipeline/out/grunds/`.
- Sonilo's license grants commercial use for assets generated on a paid plan; the Pro trial was an active paid-tier plan at generation time.

## Gap — jazz loops not yet generated

`music/jazz_morning` and `music/jazz_evening` (the time-of-day jazz loops) were
not generated — Sonilo trial credits ran out (~600 credits each for 90s music).
Prompts are ready in `sonilo-audio-pipeline/manifests/grunds.json`; the pipeline
is resumable. Any text-to-music provider can substitute — direction: café jazz,
brushed drums, upright bass, morning = lighter/bossa-leaning, evening =
smokier/late-night. The gossip-swell cue and beds ARE present here.
