# Record Box

Compose a short looping melody and export a 3D-printable record for the
**Fisher-Price Music Box Record Player** (#995 and its wind-up successors).

**▶ Use it now: <https://lawrenceleejr.github.io/FisherPriceRecordBox/>**

It runs as a web app on GitHub Pages and as a desktop app built with Tauri.

## How the record works

The wind-up player has a 16-tine music-box comb in the tone arm. Each tine
rides in one half of a groove on the record. Wherever a small bar (a "pin")
bridges that half-groove, the tine is lifted and plucks. The comb plays

`G3 C4 D4 E4 G4 A4 B4 C5 D5 E5 F5 G5 A5 B5 C6 D6`

and one revolution takes about 25 s. Songs are written on a sixteenth-note grid
and by default fill the whole revolution: 128 steps = 8 bars of 4/4 at about
77 quarter notes per minute. A shorter pattern can instead repeat several times
per turn (for example 32 steps × 4).

Recordings suggest the player sounds no more than two tines at the same instant,
so the editor flags chords of three or more notes in red. Pins that come so soon
after the same note that they all but touch on the disc (common with fast repeated
notes in long songs) are flagged in amber. To fix one, select a
note and nudge it by at least ⅛ step (¼ is safer) so the chord becomes a quick strum.

## Using it

1. **Melody.** The piano roll works like a DAW's:
   - Two tools: **Draw** (B) and **Select** (V). In Draw, click an empty cell to add a
     pin (drag to add more). In Select, drag over empty space for a selection box
     (Shift adds to the selection), click empty space to deselect, and double-click an
     empty cell to add a pin. In both, click a pin to select it, Shift-click to add it
     to the selection, Ctrl/⌘+A selects all. Dragging a box or pins near the roll's
     edge scrolls it, so a selection can span the whole song.
   - Drag selected pins to move them; *Drag snap* sets whether they snap to a step, ½ or ¼.
   - Timing is effectively continuous (1920 ticks per sixteenth, under 1 ms). The
     selection bar (or the keyboard) nudges pins: ← → by a step, Shift+← → by ¼,
     Alt/Option+← → by 1/32 (about 6 ms), Alt/Option+Shift+← → by 1/128; ↑ ↓ moves to
     another tine, Delete removes, Esc deselects. *Snap to grid* puts nudged pins back
     on the nearest step. Set *Drag snap* to *off* to drag pins freely.
   - Double-click or right-click a pin to delete it.
   - *Swing* is a smooth slider from 50% (straight) to 85%: the share of each pair of
     8ths (or 16ths) the first note gets; about 67% is a triplet feel. Notes stay on
     the grid, so swing can be changed or removed later; the preview, the drawings and
     the STL all follow it live.
   - **Cursor:** click or tap the bar-number ruler under the roll (drag along it to
     scrub), or click empty space with Select. *Play* (space bar) starts from the
     cursor; Home puts it back at the start.
   - **Copy and paste:** Copy (Ctrl/⌘+C) takes the selected pins as whole beats, nudges
     included; Paste (Ctrl/⌘+V) drops them at the cursor, selects them and moves the
     cursor past them, so pasting again continues the pattern. Cut (Ctrl/⌘+X) and
     Duplicate (Ctrl/⌘+D, a copy straight after the selection) work too. The clipboard
     carries across songs. On phones, Copy, Cut and Paste are in the bottom dock.
   **Keys** opens a small keyboard with just the comb's 16 notes in two rows (low
   notes below, high notes above). It is multitouch on phones, so chords work, and
   sliding a finger across keys plays a glissando; on a phone it sits in the bottom
   dock (🎹). On a computer the A–K keys play the low row and Q–I the high row.
   *Steps* sets the pattern length. *Play* (or the space bar) previews the tune at
   the speed the record will turn. *Sound* picks the preview voice: **Soft** (the
   default: a rounded pluck with a little tin to it), **Toy record player** (short,
   tinny plucks through a small plastic body, slightly out-of-tune tines and a
   little motor wobble), **Music box** (a steel comb with a long ring) or **Pure tone**. *Edit as text* takes notes with lengths in
   sixteenths, like `C5:4 E5+C4:2 .:2 G5:1.5` (quarter, eighth, eighth rest, and a
   note one and a half sixteenths long).
   **MIDI:** *Export ▾ → MIDI file* writes a `.mid` (4/4, at the tempo the record
   plays) that opens in Ableton, Logic, GarageBand and other DAWs; swing and nudges
   are written as real timing. *Import…* (or dropping a file on the page) reads
   `.mid` files back. Times round to the nearest ¼ step. The comb has only 16 pitches,
   so the import transposes the file to fit as many notes as possible exactly and moves
   any others to the nearest comb note, then lists what it changed. Up to 16 bars
   (256 sixteenths) fit on one turn. The record turns at a fixed speed, so a whole
   song always takes one turn: longer songs play faster (16 bars at about 154 BPM)
   and the import says by how much. From Ableton, export a clip with right-click →
   *Export MIDI Clip…* or drag the clip to your desktop.
   Songs also import and export as `.json` libraries or as Fred Murphy's `.fpr` files.
   *Undo* and *Redo* (Ctrl/⌘+Z, Shift+Ctrl/⌘+Z) step back through edits; one drag is one step.
   On a phone the roll uses finger-sized cells and scrolls sideways with the note
   names pinned on the left. Phones get a third tool, **Scroll** (the default): swipe
   to move, tap an empty cell to add a pin and tap pins to select them for the
   nudge buttons. **Draw** lets you drag to add and move pins, and **Select** lets you
   drag a box over many pins for bulk changes. A strip above the roll shows the
   whole song; drag it to jump to any part.
2. **Record.** Pick a song for side A and side B and how many times each repeats per
   turn. The drawings show each face at true scale. Like the originals, each centre
   label carries the song title in raised capitals arched over the hole, with the side
   letter below it (Nunito Black, SIL Open Font License). Long titles wrap further
   round the hole and shrink, down to a printable size, and are shortened with "…"
   only if they still don't fit. Side A also carries the maker's initials, small, above
   the hole (set them under *Print as*; default LL). Turn titles off under *Print as*. *Save this record* keeps it,
   with both songs and the print settings, on a shelf in your browser. Your
   current work is also saved automatically, so it is still there after a reload.
3. **Player and print.**
   - *Vintage wind-up*: 121.2 mm (4¾″) × 4.76 mm (3/16″). Use this one.
   - *2010+ reissue*: these records are slightly smaller and not interchangeable.
     The numbers are an **estimate**. Measure a record and enter the values under
     *Dimensions*. Teardowns report that the battery reissue plays songs from a chip
     and uses the disc only to choose one, so custom pins probably won't sound on it.
   - *Print as*: **one piece, two sides** (the default: a single double-sided disc like
     the original, printed side A up with no supports; side B's title is engraved into
     the back), **two halves, glued** (each face prints upward with a flat back, for the
     best detail on both sides), or **single-sided**.
4. **Download STL.** The STL is built in your browser with
   [manifold](https://github.com/elalish/manifold), so the meshes are always
   watertight. *3D preview* shows the exact meshes being exported.

### On a phone

The page works like an app: it doesn't zoom when you pinch or tap a field, and the
piano roll has its own zoom (− / + in the dock, or pinch the roll on an iPhone).
Play, Undo/Redo and the controls for nudging selected pins sit in a dock at the
bottom of the screen; song actions (New, Import, Export…) are in the ⋯ menu.
Use *Add to Home Screen* (Safari's Share menu, or Chrome's ⋮ menu) to install it
full screen with its own icon. It then also works offline.

### Printing tips

- Use PLA or PETG with 0.1–0.15 mm layers, flat on the bed, and no supports
  (except under the back recess of a one-piece record).
- For halves, glue them back to back with short lengths of 3 mm filament
  through the drive holes to keep them aligned.
- If a record plays backwards on your player, tick *Reverse play direction*.
- If the tines catch or skip, adjust *Pin width* and *Groove depth* under
  *Dimensions*.

### Where things are saved

Everything stays in your browser's local storage on your device. Nothing is
uploaded. Clearing site data or using a private window removes it, so use
*Export* to keep `.json` backups of songs you care about.

## Development

```sh
npm install
npm run dev          # web app at http://localhost:5173
npm test             # geometry and song-format tests
npm run build        # static site in dist/
npm run tauri dev    # desktop app (needs Rust and the Tauri prerequisites)
npm run tauri build  # desktop installers
```

### Deployment

- `.github/workflows/pages.yml` builds and deploys the site to GitHub Pages on
  every push to `main`. Set **Settings → Pages → Source** to **GitHub Actions**.
- `.github/workflows/tauri.yml` builds macOS, Windows and Linux installers.
  Pushing a `v*` tag attaches them to a draft release.

## Credits

The vintage track positions come from the caliper measurements published by
Fred Murphy with his
[Fisher Price record creator](https://www.instructables.com/3D-printing-records-for-a-Fisher-Price-toy-record-/).
Record facts are from [This Old Toy](https://thisoldtoy.com/L_FP_Set/toy-pages/900-999/995-musicboxrecordplayer.html).
Fisher-Price is a trademark of Mattel. This project is not affiliated with them.
