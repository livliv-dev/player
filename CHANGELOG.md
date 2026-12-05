# Changelog

## Unreleased

Soft parts: regions of a character that move on their own. Animal ears that swing and twitch, cheeks a pointer
presses and pulls, and soft masses that sway with the body. A page written for 0.6 needs no change, and a model without
`rig.parts` plays exactly as before.

### New

- **Toggle slots & facial style** (format 4.4): optional top-level `toggles[]` + `layer.toggle` (`"<id>"` or `"!<id>"`,
  soft-degrading cleanly on pre-0.7 players via `show: { "x_toggle": 1 }`), exposed on `Player` via `player.model.toggles`,
  `player.toggles`, `player.setToggles(patch)`, and `PlaybackPose.toggles`; `getAnchor('eyes' | 'crown')` across LivLiv,
  PNG and VRM bodies; `shine_` sibling-iris half-blink tracking, `tuning.lashBounce` (`lash_bounce`), and declarative
  `brow_style` (`over_bangs_alpha` and 3-point `curve`).
- **Soft parts** (`rig.parts`, format 4.3): regions of the picture that move on their own, added to a character after
  it is built and changing no image. Every layer in a region moves alike, so what a build paints behind it moves with
  it and nothing under it shows. Three kinds (see [API.md](API.md#soft-parts) and
  [FORMAT.md](FORMAT.md#appendix-e-soft-parts-rigparts-43)):
  - **ear**: an upright animal ear swings a little as the head moves and twitches now and then (every 5–10 s).
  - **cheek**: a pointer presses it (a dent) and pulls it a little way, and it springs back when let go. Nothing else
    moves it. The pull stops short of where the picture would fold, whatever the model asks, measured the way it is
    pulled: a pull that only stretches the picture there goes farther than one that squeezes it.
  - **mass**: one or two lobes (a plush mascot's belly, say) sway as the body and the head move, rise with a breath and
    dip as the mouth opens; the second lobe a little out of step with the first.
  - Any kind may carry cuts across an axis, lines kept still (pins), a mask of how much each place may move, and layer
    groups left where they are (`avoid`); a part that `needs` a field a player does not know is skipped by it.
- **The pointer on a cheek**: `player.touch('down' | 'move' | 'up' | 'cancel', x, y)` in the model's px
  (`canvasToModel`), as `poke` takes them. `'down'` says whether a cheek took the pointer: keep the gesture from your
  other uses of it then; not taken, it is yours. `player.touching` says whether one is held. While held the idle
  motion's small moves pause (blinks, glances and the breath go on) and the character keeps looking where the press went
  down.
- **The touch reaction** (`player.touchReaction`): while a cheek is held, and 1.2 s after, the model's `shy` expression
  shows at 0.8 (a model built before the standard ids: its own expression labelled as the standard shy one). Another
  expression, another weight or time, or `null` for none; it does not show while the page shows another expression.
  By gesture (`TouchReaction`, all optional): `poke` from the 3rd quick press of a run, `many` from the 6th, `hold` once
  a press is held 0.8 s, `gap` the seconds that keep a run going (2); `expressions`, a list each run draws its own
  from at random, never the one the run before showed while there is another. A new expression comes in full before
  the last one goes, so no frame shows the neutral face between them; `player.touchReactionShown` says which one shows.
  A page that sets none of these sees every frame as before, as long as it does not change the expression while one
  shows: that now gives way to the new one without the neutral face, where it used to start again from nothing.
- **Feel settings** `parts` (all of them) and `partsEar`, `partsCheek`, `partsMass` (each kind on top of it), through
  `setTuning`: 0 turns them off and the picture is as without them; each setting counts up to 2, and a kind moves at
  most twice as far as the model's.
  `player.model.parts` lists the parts a model has, so a page offers the settings only where they do something.
- **`partsSeed`** (a `Player` option, and `player.partsSeed` for the next load): the ears twitch at the same moments and a
  touch reaction's `expressions` draw the same on every run, for tests and recordings.
- **Format 4.3**: `rig.parts` and `tuning.parts`, `parts_ear`, `parts_cheek`, `parts_mass` in the schema (in a v3 file,
  `partsEar`, `partsCheek`, `partsMass`). Readers up to 0.6.1 ignore them and draw the same picture, the parts still.
- `@livliv-dev/player/runtime`: `readParts`, `partsGain` and `PART_KINDS` with their types (`Part`, `Ear`, `Cheek`, `Mass`, `TouchReaction`, …); on `Puppet`, `parts`,
  `partsSeed`, `touch()`, `touching`, `touchAt`, `touchReaction` and `touchReactionShown`; `LivelyIdle.hold`, which a
  page driving the runtime itself sets from `puppet.touching` each frame.
- Limits for `rig.parts` as untrusted input: 32 entries, 8 ears, 4 cheeks, 2 masses, 16 points a spine or a pin's line,
  4 cuts and 8 pins a part, masks of 16 384 points each (checked before one is decoded) and 65 536 bytes in all; the
  fields are weighed once at load at no more than 262 144 lattice points, measuring a point against a segment no more
  than 4 194 304 times (`LIMITS`).
- `example/pinch.html`: cheeks to tap and pull on two featured characters, Nana and Kujira. Kujira's model
  (`characters/p01`) gains her two cheeks and nine expressions (puffed cheeks, speechless, surprised, wink, laughing,
  wronged, smug, sleepy, smitten: adaptations under her CC BY-NC-SA 4.0); what it had is as it was.
- **`expressions[].hotkey`**: a LivLiv model's suggested key for each expression (format 4's `hotkey`, "1" to "9"), on
  `player.expressions`, only where the model names one; an entry without one is exactly as before. The player has no
  hotkeys of its own: to stream with them, see [VTuber Stage](https://github.com/livliv-dev/vtuber-stage).

### Changed

- The schema has a copy for each 4.x from 4.2 on (`schema/livliv-model-v4.2.json`, `schema/livliv-model-v4.3.json`)
  beside `schema/livliv-model-v4.json`, which is the newest. FORMAT.md says which to validate with: a reader ignores the
  fields it does not know.

### Upgrading

- A model with `rig.parts` moves them by default: ears swing and twitch, masses sway (cheeks move only under a pointer).
  To keep such a model as still as 0.6 drew it: `setTuning({ parts: 0 })`. For recordings that come out the same on
  every run: `partsSeed`.
- `Tuning` has four new optional keys (`parts`, `partsEar`, `partsCheek`, `partsMass`) and `LIMITS` new fields:
  TypeScript that maps every key of them (`Record<keyof Tuning, …>`) needs the new ones.
- `player.model.parts` is new: `[]` for a model without soft parts.
- A model's own strength (`tuning.parts`, `parts_ear`, …) that is no number from 0 up is left out; 0.6.1 passed it on as
  it was.
- Kujira (`characters/p01`) has nine more expressions (13 in all) and her two cheeks: about 380 KB more to load where a
  page loads her from the repository or its pages. What she had is as it was.

### Notes

- A recording (`PlaybackPose`) carries neither the pointer nor the touch reaction's expression: a cheek pressed while
  recording is not in it. Turn touch off while you record. The ears' twitches and the masses' sway are physics:
  `partsSeed` makes them the same on every run.
- Players up to 0.6.1 put the new feel settings a 4.3 model carries (`parts`, `parts_ear`, …) into `player.tuning`
  as they are, though they don't use them, and a page that hands `player.tuning` back to `setTuning` there throws
  (0.6.2 fixed it). The picture is not affected.

## 0.6.2

A fix. A page written for 0.6 needs no change.

### Fixed

- **`setTuning(player.tuning)` threw with some models.** A model whose file carries settings this player doesn't play
  (a newer format's, or a writer's own `x-*`), or a setting that isn't a number from 0 up, put them in `player.tuning`
  as they were, and handing that back to `setTuning`, as a page that saves and restores the settings does
  (`setTuning({ ...player.tuning, mouth: 1.2 })`), threw a TypeError and changed nothing. `player.tuning` now lists only
  the feel settings this player plays, each a number from 0 up (anything else stays in the model file, untouched), so
  handing it back works with any model, after a trip through JSON too.

## 0.6.1

A fix. A page written for 0.6.0 needs no change.

### Fixed

- **A character loaded while its canvas had no size lost its irises once shown.** In a container with `display: none`,
  a collapsed panel, or a page that lays its stage out after drawing (one opened in a background tab), the first frame
  was drawn at 0 × 0: the view came out as NaN and the masks the eyes are drawn through were made at no size and kept
  so. Shown, an iris off the middle of its eye (any glance aside) was not drawn, only the whites, until the character was
  loaded again, and every frame logged `GL_INVALID_FRAMEBUFFER_OPERATION … Attachment has zero size`. A frame at no size
  now draws nothing, and the first frame with a size draws as usual. From 0.3.0 a frame at no size with the eyes
  glancing aside did it; from 0.6.0, whose first frame warms the masks up, any first frame at no size did.

## 0.6.0

Long hair that swings and rests on the shoulders, feel settings an editor can change while the character plays, an
advanced entry for code that runs the renderer itself, and VRM files from Blender that play. A page written for 0.5
needs no change. What it will see change, all on purpose (below): long hair swings, and long hair lying on the body
moves less with the head; a model whose file sets `tuning.blink`, `expr` or `mouth` plays them; the idle motion
turned back on eases in instead of jumping; and blinks no longer show a see-through iris halfway.

### New

- **Feel settings, live.** `player.tuning` is the character's feel settings as it plays (its model's `tuning`; a frozen
  copy), and `player.setTuning(changes)` changes some of them without loading the character again: `undefined` puts
  one back to the model's own, each load starts from the new character's own. On `Player` and `BodyPlayer`. Changing
  `turn`, `nod`, `fringe` or `hairRest` on a model with keyforms measures its key poses again, so it draws exactly as
  it would loaded with those settings. See [API.md](API.md#feel-settings-tuning-and-settuning).
- **`blink`, `expr` and `mouth` from the model's `tuning` count**, as on livliv.ai: how often the idle motion blinks,
  how readily face tracking reads a smile, how far face tracking and live lip sync open the mouth (lip sync's own
  `gain` multiplies with it). A `Host` may carry `tuning` (optional): drivers read it there. **A model whose file sets
  them to other than 1 plays differently from 0.5** (`{ "blink": 2, "mouth": 0.5 }` blinks twice as often and opens its
  mouth half as far); the featured characters set them to 1 or not at all.
- **`load(source, { continueMotion: true })`**: the same character loaded again (an editor's change) goes on moving
  from its last frame (its springs, the body's lag, the long hair's swing, the expression showing) instead of starting
  again at rest.
- **`@livliv-dev/player/runtime`**, an advanced entry: the renderer (`Puppet`) and the motion modules, for code that
  runs its own frame loop, with `meshes()`, `rgbaAt()` and `layersAt()` to ask what is drawn where. Outside the
  compatibility promise of the other entries: pin the exact version. See [API.md](API.md#advanced-livliv-devplayerruntime).
- **`packageModelJson(paths)`**: which `model.json` among a package's files is its own, as `load()` picks it.
- **Format 4.2** ([FORMAT.md](FORMAT.md#5-profile-tuning-anchors)): `tuning.gaze`, `tuning.fringe`,
  `tuning.hair_sway` and `tuning.hair_rest` in the schema, all optional. The player read `gaze` and `fringe` before, but
  the schema refused a file that had them. The `Tuning` type is exported.

### Changed

- **Blinks without a see-through iris.** Halfway through a blink the open eye used to fade out from eye-open 0.2 down
  while the closed eye faded in under it: for a few frames of every blink the iris showed as a grey, see-through smear
  (most on pale irises, and for as long as a face-tracked eye stays half shut). The open eye now stays whole until it is
  squashed to a thin slit and goes in a short step (eye-open 0.06 to 0.03), and the idle motion holds each blink shut
  for 35 ms: the close takes 75 ms and a frame often missed its bottom (a third of the blinks at 60 fps, two in three in
  a 30 fps recording never showed the closed eye); now every one does. **Every character blinks this way at default
  settings.** A frame with the eyes open 0.2 or more, or shut, draws exactly as in 0.5; between 0.08 and 0.05 the open
  eye shows as a thin slit where it used to be a fading smear. Each of the idle motion's blinks ends 35 ms later, so
  its later blinks and small glances fall a little differently. A new switch, `player.blinkHandover = false`, blinks as
  before ([API.md](API.md#blinks)). `BodyPlayer` (VRM, PNGTuber) is unchanged. In the runtime entry:
  `Puppet.blinkHandover`, `blinkHold` on `LivelyIdle` and `IdleDriver` (0 unless set), `BLINK_HOLD`, `eyeFade`,
  `blinkOpen`, `blinkOver`.
- **Long hair swings below the shoulders** ([#15](https://github.com/livliv-dev/player/issues/15)). Below the jaw, long
  hair used to follow the torso, so its tips moved less than the hair at the shoulders. A gentle pendulum, thrown by the
  head's and the torso's moves and settling by itself, now swings it sideways, more toward the tips (twin tails and
  ponytails included); hair over the body swings less. **Characters you already have move this way too: at their
  default settings their hair tips sway when the head turns or the body leans.** The rest pose is unchanged, and a
  character whose `tuning.hairBack` (format 4: `hair_back`) or new `hairSway` (`hair_sway`) is 0 draws every frame as
  in 0.5.
- **Long hair lying on the body goes with the body.** From the neck down, long hair over the shoulders and chest used to go
  almost wholly with the head, so a large move of the head and the torso together slid it over the clothes and showed
  what it covered between the strands (light clothes in fragments through dark hair, a hard edge along a collar). Where
  hair lies over the body it now takes less of the head's motion and more of the body's; hair beside the body, the bangs
  and the long hair's swing are as before. **Characters you already have move this way too: their chest hair moves less
  when the head turns.** The rest pose is unchanged, and a character whose new `tuning.hairRest` (format 4:
  `hair_rest`) is 0 draws every frame as before.
- **VRM files from Blender** ([#1](https://github.com/livliv-dev/player/issues/1)): a VRM 1.0 whose licence URL is not
  VRM's own (the author's terms page) plays, with that URL in its terms; node constraints that depend on each other in a
  circle are left out with a warning instead of refusing the file; a file that cannot play says why in the exporter's
  terms (bones the humanoid lacks, no meta, a VRM version this player does not read). A `.vrm` URL given to a `Player`
  says to use a `BodyPlayer`.
- **`modelFiles()` takes names with `#` and `?`**, which it refused before, as `load()` takes them. Its paths stay safe
  to write out: it refuses a name that would leave the package (as opening a `.livliv` does), and one with a control
  character or `:`, now from a package too. Its errors name the file.
- **A model's first frame draws everything once, out of sight** (Player only): every layer's pictures, the eyes'
  masks, the stencil. Some browsers put off a texture's upload until it is first drawn, so the first blink, glance or
  expression after a load could stall a frame. The renderer underneath has it as a switch (`Puppet.prewarm`), off.
- **The idle motion going on again doesn't jump.** After frames drawn with `idle` off, it used to go on from where it
  had stopped, in one frame; now it eases in from the pose those frames showed, over 0.4 s. A player whose idle motion
  is never turned off plays exactly as before.
- The model schema compiles without warnings in ajv's default settings (it logged two); it accepts and refuses the same
  files.
- The repository's featured characters are livliv.ai's current builds: 13 refreshed, Mochi and Kotaro gone (23). A page
  that loads Mochi or Kotaro from GitHub Pages keeps working: their folders and packages stay there, unlisted.

## 0.5.1

Two optional settings for how strongly a character moves. A page that doesn't use them draws exactly as with 0.5.0.

### New

- `act(action, strength)`: a short move at a share of its full size, from 0 to 1 (default 1). It takes as long as
  before. See [API.md](API.md#motion-strength).
- `bodyMotion` (0 to 1, default 1): scales the live torso turn and lean, before `parameterProfile`. Recorded poses
  already include it, so replaying them doesn't scale them again.
- The repository's featured characters now include four full-body ones: Tsubaki, Neve, Juno and Viola.

### Changed

- The package builds itself when it is installed straight from GitHub (`prepare` instead of `prepack`), so
  `npm install github:livliv-dev/player#<commit>` gives a working copy.

## 0.5.0

Full-body characters, standing on the ground, with a choice of shot. Half-body characters draw exactly as in 0.4, and a
page written for 0.4 needs no change.

### New

- **Full-body characters**, livliv.ai's newer kind: drawn head to feet, the feet on the ground. The upper body moves as
  a half-body character's; the whole figure sways from the ankles, the hips shift their weight, a skirt's or coat's hem
  trails behind; leaning toward the camera or a hop crouches it, a hop lands, and lip sync dips the upper body. See
  [API.md](API.md#full-body-characters).
- **Choose the shot** with `view.fit`: `'frame'` (head and chest, the default), `'knee'` or `'whole'`.
- **For drivers and recordings:** `ModelInfo.fullBody`, `frame.talk` (the talking bob, apart from `frame.move`),
  `frame.grounded` and the `Fit` type. A full-body character's `PlaybackPose` keeps `crouch`, `dip` and `talk`, and
  `renderPose()` draws them again.
- **Format 4.1** ([FORMAT.md](FORMAT.md#full-body-characters-41)): `anchors.frame`, `anchors.body`,
  `anchors.hair_bottom_y`, `rig.lattice` and the feature `full_body`, in the schema too.
- A model's `tuning.fringe` (how far the bangs stand off the face) is read.

### Changed

- Lip sync puts its talking bob in `frame.talk` instead of adding it to `frame.move.y`; the picture moves as before.
- What drivers write to `frame.move` and `frame.talk` is kept to numbers: a NaN counts as no move.
- TypeScript code that builds a `Frame` or a `ModelInfo` of its own (a test's stand-in) adds the new fields.

## 0.4.0

Ways to record a character and show it in more than one place, and two changes to what a character does: the chest
spring is off, and full-body characters wait for a later version. A page written for 0.3 needs no change.

### New

- Recorded poses: `getPose()`, `onFrame` and `renderPose(pose, dt, size)` on `Player` and `BodyPlayer`, to keep each
  frame's pose and draw it again, in another window or at a video's exact size. See [API.md](API.md#recorded-poses).
- `renderWhenHidden`: keep drawing while the canvas is out of view, for a live output or a recording.
- Response profiles, which reshape params one by one (range, curve, smoothing): `parameterProfile` and
  `parameterSample` on both players, `profile` and `sample` on face tracking, and `TrackingFilter`,
  `readTrackingProfile()`, `parameterRule()` and `TRACKING_PARAMETERS` from `@livliv-dev/player/tracking`. See
  [API.md](API.md#response-profiles).
- `getAnchor('head' | 'body')`: where the head and the torso were drawn, to attach things that follow the character. A
  `Body` of your own can give its own with `anchor()`.
- Face tracking: `deviceId` picks the camera, and `tracking.video` is its preview.
- Speech: `say()` takes a fetch `Response`, played as it streams in, and hooks (`onStart`, then `onEnd` or `onFail`);
  `volume`, `level`, `vowel`, and `stream`, the voice as a `MediaStream` for a call or a recording.
- `modelFiles()`: a model's own files, to save or package a character with a project.
- `new PngBody({ pixelated: true })`, for pixel art.

### Changed

- **The chest spring is off**, as on livliv.ai: the player ignores a saved `rig.body.bust`, so packages exported before
  keep still there too, and the featured characters now say 0. Breathing stays. At rest a character draws as in 0.3, to
  the pixel; the difference shows only on characters that had it, around the chest, while they breathe and move.
- **Full-body characters**, livliv.ai's newer kind (`anchors.body` in `model.json`), are refused with
  `missing-feature`: this version would show the whole tall canvas with the feet sliding. A later version plays them,
  and a `PlaybackPose` already has room for their moves (`crouch`, `dip`, `talk`, unused here).

### Fixed

- The expressions' `label` and `labels` keep their types on both players (#8).
- A streamed WAV plays at its own sample rate (#6).
- Face tracking tilts the head the same way as the face (#5).

### Featured characters

They are not in the npm package.

- 17 of the 21 rebuilt, as livliv.ai now shows them, and their covers redrawn.
- `rig.body.bust` is 0 in all of them.

## 0.3.0

The first version on npm, with the interface settled first: these change what a page written for 0.2 does.

### What to change

| 0.2 | 0.3 |
|---|---|
| `import ... from '@livliv/player'` and its subpaths | `'@livliv-dev/player'`, the package's name on npm. |
| `player.act('away')` | `player.setAway(true)` and `setAway(false)`. `act('away')` now throws: it was a switch among one-off moves. |
| `player.puppet` | No longer in the types. `player.poke()` and `player.canvasToModel()` are what pages used it for. The field still exists and can change in any version. |
| `player.load(a); player.load(b)` played `a`, then `b` | The new load replaces the one running, which rejects with an `AbortError`. If you catch errors, let this one through: `if (e.name === 'AbortError') return`. |
| `dispose()` on a load running rejected with an `Error` | It rejects with an `AbortError`, as `load()` on a disposed player does. |
| Errors told apart by their message | `e.code`, on a `LivLivError`. The messages can change. |

### New

- `load(source, { signal, onProgress, poster })`: call a load off, follow how far it has come, show a picture until the first frame.
- `LivLivError`, with a `code` for each reason, from `@livliv-dev/player` and `@livliv-dev/player/body`.
- `player.contextLost` and `player.onContextLost`: the page hears when the WebGL context is gone. See [API.md](API.md#when-the-context-is-lost).
- `dispose({ release: true })`: gives the WebGL context up, for a canvas leaving the page.
- `player.setAway()`, `player.poke()`, `player.canvasToModel()`.
- `example/react.html`.

### Changed

- A model that breaks while it is built leaves the character before as it was, to the pixel. It used to leave an empty canvas.
- The pose stays in the ranges of `PARAM_RANGES` on `Player` too, as it did on `BodyPlayer`. A value that is not a number counts as the default.
- `maxPixelRatio` can be read and changed on a `Player`.
- `snapshot()` on a `Player` draws first, so it is the pose as it is now, on a paused player too.
- A `BodyPlayer`'s `Frame.time` counts the frames before this one, as a `Player`'s does. Its idle motion runs one frame later.
- The two classes now share their code. Nothing a `Player` draws changed: frame by frame, with the same random numbers, 1300 frames each of 4 characters came out identical.

See the [commits](https://github.com/livliv-dev/player/commits/main) for what came before 0.3.
