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
| Performance | `curve` takes 2–128 evenly spaced gain multipliers from 0 to 4 across the rendered note. `attack_s` and `release_s` apply extra fades. |
| Section placement | `db` −90 to +18, `balance` −1 left to +1 right, `width` 0 mono to 2 wide, `room` 0–3 times the existing hall send. |
| Color | `highpass` and `lowpass` in Hz. Up to eight `eq` bells as (Hz, dB, Q). Try a small cut before boosting. |
| Harmonics | `harmonics_db=[2, -1, 0, -2]` gives the fundamental a 2 dB boost and trims the second and fourth harmonics. Supply up to eight values from −12 to +12 dB. An empty list clears an earlier rule. |
| Attacks and body | `transient` −1 to 1. `warmth` and `compression` 0–1. Preserve the leading bow or consonant when possible. |
| Vibrato | `vibrato_cents` 0–40, `vibrato_hz` 2–10 and `vibrato_delay` in seconds. The recordings already contain natural pitch movement. |
| Sample preparation | `prepare=dict(start=.05, stop=2.1, reverse=False, stretch=1.08, fade_out=.1)`. Trims in seconds, optional reversal, pitch-preserving duration multiplier, sustain extension and edge fades are applied in that order. |

For a note longer than a take, identify a steady part after the attack, then use `prepare=dict(sustain=(.8, 1.7, 2.4, .15))`. This inserts 2.4 seconds from a stable 0.8–1.7 second window with 150 ms crossfades before the original release. Times refer to the trimmed and stretched sample. Choose a window within the actual take. Crossfades and EQ boosts can raise peaks. The preview makes repeated vibrato or audible seams easier to catch.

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

Check with `python -m unittest test_balance test_rack test_colour test_takesmith test_audition`. For the web workflow see [publishing](Publishing.md).
