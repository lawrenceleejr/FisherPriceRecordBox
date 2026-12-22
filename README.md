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

Scans of original discs show three-note chords routinely and up to six notes at once,
so the editor only flags bigger chords (in red). Pins that follow the same note so
closely that they all but touch on the disc are flagged in amber, because they will
sound as one.

## Using it

The page has three parts: **Melody**, **Record** and **Print**. The **?** button (on a
phone, *How it works* in the ⋯ menu) lists every gesture and shortcut.

### Melody

Pick a song from the title menu, or start one with *New song*. The ⋯ menu renames,
duplicates, clears, deletes, imports and exports. Anything removed can be undone.

- **Draw** (B): click a cell to add a pin, or drag to add more. Drag a pin to move it;
  double-click or right-click to delete it.
- **Select** (V): drag a box around pins (Shift adds to the selection). Double-click an
  empty cell to add a pin.
- **Selected pins** get a bar of controls: move earlier, later, up or down, snap to the
  grid, copy, cut, paste, delete. *Move by* sets how far the arrows go and what a
  dragged pin snaps to, from a whole step to *Fine* (1/32 step, about 6 ms).
- **Arrow keys** move the selection by a step, with Shift ¼ step, with Alt/Option 1/32,
  with both 1/128.
- **Cursor:** click the bar numbers to choose where *Play* (space bar) starts and
  where *Paste* lands. Pasting moves the cursor on, so pasting again continues the pattern.
- **Without a mouse:** Tab to the roll, move with the arrow keys, and press Enter to add
  or remove a pin.
- **Keyboard** shows just the comb's 16 notes in two rows. It is multitouch on phones;
  on a computer A–K play the low row and Q–I the high row. *Transpose* shifts what you hear
  by up to an octave, so you can play along with a song in any key: choose its key and
  work the tune out on the comb's notes. Each key shows the note it is heard as. This
  only affects the sound here, while the keyboard is open; the record plays the real notes.
- **Length** is in sixteenth notes, up to 256 (16 bars). **Swing** runs smoothly from
  straight to 85% and can be changed or removed at any time. **Sound** changes only the
  preview: *Soft*, *Toy record player*, *Music box* or *Pure tone*.
- **Edit as text** takes notes with lengths in sixteenths, like `C5:4 E5+C4:2 .:2 G5:1.5`.

Edits are heard straight away while the song plays.

**MIDI.** *Export MIDI* writes a `.mid` at the tempo the record plays, with swing and
nudges as real timing. *Import…*, or dropping a file on the page, reads one back.
Times round to the nearest ¼ step. The comb has only 16 pitches, so the import
transposes to fit as many notes as it can, moves the rest to the nearest one, and lists
what it changed. A song always takes one turn, so longer songs play faster (16 bars at
about 154 BPM). From Ableton, right-click a clip and choose *Export MIDI Clip…*.
Songs also import and export as `.json` backups and Fred Murphy's `.fpr` files.

### Record

Choose a song for each side and how many times it plays per turn. The drawings are true
to scale. As on the originals, each centre label carries the song title in raised
capitals; long titles shrink, then are shortened with "…". *Save this record* keeps
both songs and the print settings on a shelf in your browser.

### Print

The 3D view shows the exact meshes you will download; drag to turn it, or press *Turn
over* for side B. *Download STL* builds them in your browser with
[manifold](https://github.com/elalish/manifold), so they are always watertight.

- *Player:* **vintage wind-up** is 121.2 mm (4¾″) × 4.76 mm (3/16″). The **2010+
  reissue** size is an **estimate**, so measure a record first. Teardowns report that
  the battery reissue plays songs from a chip and uses the disc only to choose one, so
  custom pins probably won't sound on it.
- *Print as:* **one piece, two sides** (the default, side A up, no supports, side B's
  title engraved), **two halves, glued** (the best detail on both sides), or
  **single-sided**.
- *Labels:* turn the titles off, or change the maker's initials on side A (default LL).
- *Fit and dimensions:* adjust any measurement, recess the back label, or reverse the
  direction.

### On a phone or tablet

It works like an app: Melody, Record and Print are tabs at the bottom, and Play, undo,
zoom and the keyboard sit above them. When pins are selected, their controls take that
place. The page itself never zooms. A third tool, **Scroll** (the default), swipes
along the song; tap a cell to add a pin and tap pins to select them. The strip above
the roll shows the whole song and jumps to any part.

On an iPhone or iPad the app plays over music from other apps, so you can play along
with a song. iOS mutes sound of that kind in silent mode. To hear it in silent mode instead, turn off *Play
along with other apps* in the song settings; other apps' music then pauses.

Use *Add to Home Screen* to install it with its own icon. After one visit it works offline.

### Printing tips

- Use PLA or PETG with 0.1–0.15 mm layers, flat on the bed, and no supports
  (except under the back recess of a one-piece record).
- For halves, glue them back to back with short lengths of 3 mm filament
  through the drive holes to keep them aligned.
- If a record plays backwards on your player, tick *Reverse the direction*
  under *Fit and dimensions*.
- If the tines catch or skip, adjust *Pin width* and *Groove depth* under
  *Fit and dimensions*.

### Where things are saved

Everything stays in your browser's local storage on your device. Nothing is
uploaded. Clearing site data or using a private window removes it, so use
*Back up all songs* in the ⋯ menu for songs you care about.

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
