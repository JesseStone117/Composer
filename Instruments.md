# Shaping a performance in Composer

Use the engine for performance changes and the web roll to edit the melody. Start with phrasing, note lengths, real recorded articulations and rests. Treat a patch as a correction to a particular sound. Check a few exposed notes and compare at a similar volume before changing the entire orchestra.

## Connect the bows

Write successive pitches in one `Musicians.phrase` call. Use `curve` for the long musical line and `pressure` for the motion inside each stroke. Pressure follows the written note even when the neighbouring notes overlap. Keep the ends above zero for a connected sound. A rest breaks the line.

```python
players.phrase('v', float, 0.5, 'C4:.7 D4:.6 D4:.8 G4:1.4', .42,
               curve=(.68, .88, 1., .85), pressure=(.94, 1.09, .85, .91),
               link=.065, link_repeats=True)
```

Here each change of bow blends for up to 65 ms on each side of the note boundary. With `link_repeats=True`, the two D notes share that transition. Leave it off to let repeated notes restart independently. The default pressure leaves existing performances unchanged.

## Listen first

Run these from the repository root with the sample libraries installed.

```powershell
python audition.py --list
python audition.py --list vn
python audition.py horn Bb2 D3 F3 --duration 2 --mix -o horns.mp3
python audition.py drums 0 1 2 --duration .6 -o hits.mp3
python audition.py v C4 G4 --patch warm.json --ab -o compare.mp3
```

The listing gives each sample's recorded pitch or percussion index and its path. The dry signal is the default. Use `--mix` to hear the hall. A/B plays the same seeded take twice with one shared peak ceiling. The patched version plays second.

## Make a reversible patch

```python
from phrasing import Musicians
players = Musicians(12, seed=729)
rack = players.instruments
rack.set("v vn", eq=[(3100, -1.5, 1.0)], room=1.12, width=1.06)
rack.save("warm.json")
with rack.use("v", curve=[.58, .94, 1, .76], attack_s=.09):
    players.phrase("v", float, .65, "C4:1.8 G4:2", .35)
players.play("v", 67, 5.2, 1.5, .34)
```

Use `rack.load("warm.json")` to replace this session's settings, or `rack.clear()` to return to defaults. Rendering writes to the mix as notes are played. Rebuild the session to hear a different take. The rack never writes to the recordings. It works with `play`, `line`, `phrase`, `resonance` and the comparison sessions in `workbench.py`.

## Aim each adjustment

- Use a player key, several space-separated keys or `"*"`. To shape a single event, surround its call with `with rack.use(...)`.
- Optional `during=(start, end)` selects note onsets in seconds, inclusive at the start and exclusive at the end. For connected phrases allow for the small timing variation between players. For `play` and `resonance` use the score time before the conductor's time mapping.
- `pitches=[60, 67]` selects written MIDI pitches or percussion indices. `source="filename.wav"` matches the basename of the selected sample. Copy it from the inventory. This filter does not change which sample the player chooses.
- Later matching rules replace only the fields they supply. A new EQ list or preparation dictionary replaces the entire previous one. `use` restores the previous rules on exit.

## Controls

| What to adjust | Settings |
| --- | --- |
| Pitch and time | `cents` shifts pitch by up to one octave either way. `delay_ms` offsets a note up to 250 ms early or late. Pitch shifts change available take length. |
| Alternate takes | `take_from=67` picks the recording at MIDI pitch 67 and transposes it to the written note. Use a named player. |
| Pitch inside a note | `pitch_path=[(0, -9), (.14, 1), (1, -3)]` approaches the pitch from below and settles a little flat. Each point is a fraction of the played sound and a pitch offset in cents, from −100 to 100. |
| Changing tone | `tone_path=[(0, []), (.3, [(1450, 2, 1.6)]), (1, [])]` opens the sound and darkens it again. Each point is a fraction of the played sound and a list of EQ bands. |
| Performance | `curve` takes 2–128 evenly spaced gain multipliers from 0 to 4 across the rendered note. `attack_s` and `release_s` apply extra fades. |
| Section placement | `db` −90 to +18, `balance` −1 left to +1 right, `width` 0 mono to 2 wide, `room` 0–3 times the existing hall send. |
| Color | `highpass` and `lowpass` in Hz. Up to eight `eq` bells as (Hz, dB, Q). Try a small cut before boosting. |
| Harmonics | `harmonics_db=[2, -1, 0, -2]` gives the fundamental a 2 dB boost and trims the second and fourth harmonics. Supply up to eight values from −12 to +12 dB. An empty list clears an earlier rule. |
| Attacks and body | `transient` −1 to 1. `warmth` and `compression` 0–1. Preserve the leading bow or consonant when possible. |
| Vibrato | `vibrato_cents` 0–40, `vibrato_hz` 2–10 and `vibrato_delay` in seconds. The recordings already contain natural pitch movement. |
| Sample preparation | `prepare=dict(start=.05, stop=2.1, reverse=False, stretch=1.08, fade_out=.1)`. Trims in seconds, optional reversal, pitch-preserving duration multiplier, sustain extension and edge fades are applied in that order. |

For a note longer than a take, identify a steady part after the attack, then use `prepare=dict(sustain=(.8, 1.7, 2.4, .15))`. This inserts 2.4 seconds from a stable 0.8–1.7 second window with 150 ms crossfades before the original release. Times refer to the trimmed and stretched sample. Choose a window within the actual take. Crossfades and EQ boosts can raise peaks. The preview makes repeated vibrato or audible seams easier to catch.

## Give repeated notes different attacks

For a short choral call, first try `offset=0` in `play`. This keeps the recorded onset and lets the player schedule the pickup before the written beat. A cut deep into the held vowel may be useful when connecting two sounds. Repeating that cut for every syllable hides the differences between entrances.

```python
with rack.use("w", take_from=67,
              pitch_path=[(0, -11), (.18, 2), (.69, 0), (1, -4)],
              tone_path=[(.12, [(1410, 2, 1.7)]), (.5, []),
                         (1, [(1870, -2, 1.25)])]):
    players.play("w", 69, 8.5, .55, .33, offset=0, attack=.04, release=.14)
```

Use `audition.py --list w` to check available roots. A neighboring recording may itself be a transposed copy. Listen to both. Every selected player must have the requested root. The first matching recording wins within that root. A separate `source` rule can target the chosen recording. A single rule cannot both choose and filter the source.

Both paths work in `play` and `phrase`, with 2–16 strictly increasing positions between 0 and 1 per path. Positions include the pickup and release. The first and last settings extend to the edges of the note. The pitch curve changes the speed of reading the take continuously, so fast bends may use up a short take. The tone curve blends independent EQ settings on the same recording, after its static EQ. Empty bands restore the underlying color. Each change leaves the score pitch intact.

For strings, use `pressure` to shape loudness on the written beat and a small `tone_path` to let bow brightness peak slightly later. Try the phrase with and without each adjustment. Sustained sampled sections usually have their own pitch movement already.

## Balance the low register

When a note sounds an octave too high, listen to another take first. A stronger fundamental in the recording often solves the problem. To adjust the remaining imbalance across several notes, use a pitch-dependent patch.

```python
rack.set("c", pitches=[48, 50, 55], harmonics_db=[2.5, -1.5, -.5])
```

The filters follow each written pitch and its final rack tuning in cents. They work alongside ordinary EQ, skip unpitched percussion and drop frequencies outside the usable range. They can only shape the energy in the recording. Listen for changes in neighboring overtones, especially at the top of the series.

If the direct bass is clear in mono but very narrow in stereo, try a small return from the measured Usina hall. Apply this once to the floating-point stereo mix at 44.1 kHz before setting the final peak level.

```python
from rooms import low_reflections
wide = low_reflections(mix, amount=.25, low=48, high=190)
```

The low and high limits are in Hz. The return adds opposite signals to the two channels, so the mono sum stays the same. Start with a low amount and check speakers and headphones. A strong return can pull the bass to one side or make it diffuse. The original mix stays unchanged.

## Shape a measured tremolo

Start with a recorded bow and listen for its existing motion. A regular retrigger can sound mechanical. Use a small change in pressure on the sustained recording and check it against the original take at the same level.

```python
with players.instruments.use('r', bowing=dict(
        hz=11.8, end_hz=12.6, depth_db=2.4, split_hz=820,
        body=.28, jitter=.06, alternate=.14, seed=72)):
    players.play('r', 62, 1.0, 4.8, .35, attack=.18, release=.31)
```

The rate counts each direction of travel as one stroke. `depth_db` sets the amount of movement in the upper band. `body` applies a fraction of that movement below `split_hz`. A value of 1 moves both bands together. `jitter` changes spacing and strength, and `alternate` reduces every other stroke. The local seed gives a desk a repeatable motion without changing the random choices of other players. Set `depth_db=0` to bypass the effect.

## Align the sound of an attack

The beginning of a recording can precede the audible strike. For a cue that must land precisely, set `sync_attack_db` on that note. Use the ordinary timing variation for the other players.

```python
with players.instruments.use('ti', sync_attack_db=-14, delay_ms=8):
    players.play('ti', 48, 3.0, .8, .47, release=.21)
```

Composer measures the shaped take in stereo blocks of about 2 ms and looks for the first block within 14 dB of the loudest block in the first 350 ms. It places that block at the written cue, then applies the 8 ms delay. The initial pickup can now begin earlier than the cue. Leave space at the start of the piece to retain it. A slow fade or a breath can trigger the detector early, so check an exposed note first. The calculation leaves silent takes on their existing schedule.

## Connect two bowed notes

Pass `handoff={}` when calling `Musicians.phrase` to redistribute the pressure where two takes overlap. The original rhythm and the length of each note stay fixed. Leave it unset to keep the earlier performance. Use `link_repeats=True` for a change of bow on a held pitch. Rests always break the connection.

```python
players.phrase('v', float, 1., 'G4:1 A4:1 A4:1', .42, link=.115,
               link_repeats=True, handoff=dict(center=.54, settle=.72,
               reach_cents=9., contact=-.09, lift_db=-.18))
```

`center` is the fraction of the overlap at which the players trade weight. Increase `settle` toward 1 to correct more of a dip or bump. `contact` changes the brightness at the join and `lift_db` changes its level. `reach_cents` controls a small slide in the direction of the next pitch. It has no effect on a repeated pitch. Use `bow_transfer.transfer` directly to process matching stereo overlap slices with these same controls.

## Keep a singer's attack and release

`vocal_take.sing` takes a single recorded vowel as a mono floating point array. Supply its recorded pitch and the desired pitch as MIDI numbers. The result has exactly `round(rate * duration)` samples. Set `start` and `release` in seconds on the original take. Choose points that leave enough sustained sound on both sides of the cut.

```python
from vocal_take import sing

note = sing(samples, 44100, root=72, pitch=73, duration=.47,
            start=.21, release=1.63, join=.61, blend=.031,
            cents=(-9, 3, 0, -5), pressure=(.72, 1.12, .93, .81))
```

The middle is shortened by matching cycles and crossfading at `join`, a fraction of the performed note. `blend` is measured in seconds. Leave `release` unset to play straight through from the start. The bend in cents and pressure multipliers are evenly spaced over the performed note. Optionally pass a pitch `trace` of increasing pairs of take time in seconds and deviation from the root in cents. `retain=1` keeps the original vibrato. Reduce it to soften that motion. Use separate takes, entrances, positions and releases for individual singers. Check their combined level before adding more singers.

See [mixing and export](Finishing.md) for stereo automation, peak control and multitrack MIDI. For the web workflow see [publishing](Publishing.md) and [full track files](web/TrackFormat.md).

Run `python -m unittest test_expression test_balance test_rack test_colour test_takesmith test_audition test_bowing test_sync_attack test_articulation` to check the performance controls.
