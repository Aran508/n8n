# Writing an "In this town" story

One JSON file per story. Copy the shape of `boy_not_allowed_to_sleep.json`; the engine turns it into a narrated 3D Short.

    uv run --no-sync aimos check-story stories/NAME.json OUT   # three pictures of every shot, about a minute
    uv run --no-sync aimos make-story  stories/NAME.json OUT   # final.mp4, sheet.png, request.json, about 15 minutes

`make-story` ends with `listened`: what the free listener (`engine/listen.py`) understood of the finished video. Do not post while a word is listed as `unclear`: make the sound there quieter or change the word. `caption_off_by` should stay below 0.15 seconds.

## The story
- 110 to 150 spoken words, 25 to 32 shots, 40 to 60 seconds. Shots last 0.7 to 2.5 seconds.
- First shot: "In this town, <strange rule>." with the scariest or strangest picture and a short `text`. No introduction.
- Then: what happens to rule breakers, one child breaks the rule, a surprise turns the danger around (the monster is not the villain), a brave act, a calm moment, and a last twist that is clear from the picture alone.
- Spooky, never bloody. No real people, brands, game names or other creators' stories. Every story needs a new rule, new twist, new lead character and at least one new prop, set or creature, so that no two videos feel alike.
- Title: under 100 characters, one emoji, ends with "| In This Town". The description says it is original and made with AI tools.

## Shot fields
`say` (a sentence may run over several shots; capitals make a word red), `hold` (extra seconds, or the length of a silent shot), `pause` (silence before), `monster: true` (monster voice), `text` (title, use \n), `count` (["3","2","1"]), `set`, `light`, `music`, `sounds` ([[0..1 or a word of this shot, name, volume]]: `["smashed", "glass"]` lands exactly on that word), `cam`, `actors`, `crowd`, `fx`, `focus` (where the shadows are sharp), `moon`, `moonSize`, `flash`, `quiet` (no whoosh), `hits` (camera jolts), `blink` (eyelids close at that moment).
- `cam`: `at`, `to`, `look`, `lookTo`, `fov` (42 to 60), `ease` (io, in, out, line), `shake`, `roll`, `rollTo`. Stay 2 to 5 units from faces. A person is 2.6 tall, eyes at 2.0. The picture is tall and narrow: about 30 degrees wide.
- people: `{"who": NAME, "at": [x, z] or [x, y, z], "to", "face": degrees (0 looks to +z, 90 to +x), "turn", "act", "mood", "eyes": "#ff2018" (glowing), "then": [[0.5, {"mood": "shock"}]]}`. `"gone": true` hides, `"headless": true` leaves empty clothes. Use `id` for a second copy of one person.
- acts: idle walk run tremble drink hold point warn fall floor sleep nod pull breathe cheer horror summon still hide sneeze raise. For running, move about 7 units a second.
- moods: calm tired closed peace scared shock brave evil grin smile happy.
- creatures: `kind: "shade"` (5.6 tall; acts idle loom knock point aim whisper no wave; `eyes`) and `kind: "beast"` (7 tall; asleep wake roar), `kind: "deer"` (8 tall with antlers; idle bend talk talkhigh back run) and `kind: "tree"` (talk smile; `eyes`, `seed`), `kind: "imp"` (2.3 tall, horned; idle loom freeze sit bow calm guard talk warn walk leave run; `eyes`, `seed`), `kind: "shadow"` (child's shadow on a wall; copy, no), `kind: "glasses"` (falls and cracks) and `kind: "cake"`. A `crowd` can have `kind`, `eyes`, `glasses`, `size`, `y` and `move: [x, z]`.
- people can wear `glasses: true` (or `"hand"`), carry `chain: true`, and have a coloured `iris: "#2f9bff"` in the cast. `wave` takes a `color`. Lights frost and frostback are a blue moonlit night.
- `cast`: skin, hair, top, legs, shoes, hood, stripe (numbers), suit, moustache, style: messy short long cap bun bald tophat, size.
- fx: dust, embers of any `color`; vanish; dreams (`to`); wave; burst; glow; zzz. `crowd`: n, across, at, gap, deep, act, mood, seed, face.
- light: rednight bluenight room tower dawn morning dread. music: dread chase magic calm none.
- sounds: boom hit heart growl roar ticks gong glass gulp knock breath whisper riser morph chain bell blast poof whoosh birds sting creak sneeze rumble. Footsteps of runners are automatic.

## The lens (since story 4)
- The background blurs by distance from the `look` point. `sharp: 8` sets the sharp distance by hand (rows of people), `blur: 0` switches it off.
- `talk: true` moves a person's mouth with the spoken words, `gaze: -1, 0 or 1` holds the eyes. Without `gaze` they glance around by themselves.
- Hair is made of strands and cloth has a grain; new sets built with `Kit` or `std` get both light and grain for free.
- Never name a shot field `start` or `end`: the planner fills those in.
- Cast can have `nurse: true` (cap). Acts also: situp, seat, show, row, hug, pound.

## Places
- `town`: street along z from 20 to -25, x -3 to 3. Hero's house window at [-6.2, 2.8, 3.65]. Square around [0, -35], crowd at z -28. Stage: [0, 1.46, -42.6]. Clock at [0, 13.9, -47], set it with `clock`. Mansion at x 40: garden [40, 2.75, 8], window [40, 7.35, 3.95], fence at z 12.2 (keep the camera in front of it at z below 12, or far away). `tentacles: true`.
- `room`: window at [0.1, 2.9, -4.4], people around [0, 0.5], bed on the left, creatures outside at z -6 to -8, y -1.7.
- `mirror`: person at [1.4, 2.5] facing 182, reflection at [-0.1, -1.5].
- `tower`: beast at [0, -0.3, -5], bell above, chain at [0, 0.8]; `pull`, `ring`, `nochain`.
- `classroom`: 11 wide, board at z -5.3, teacher's desk at [0, -2.6], children around [0, 1]. `bite: [from, to]` closes the teeth, `clock` sets the wall clock. Light: school or morning.
- `hall`: 6 wide, from z 8 to the end wall at z -20 with a door. `breath: true` makes the door breathe, `alive: true` turns the wall into a face, `doors: true` opens the glowing hidden doors, alarm box at [2.9, 2.35, 3.6]. Light: hall or alarm.
- `forest`: village at +z, low fence with a gate at z 0 (people on watch stand at [0, 2.4] and face 180, camera at z -1 with light watch or dayback), trees behind it. `forest: {front, to, ease, jump: [when, z], eyes, act: talk/smile, grow, lean, turned, path}` moves all trees, `fence: false` hides the fence, `gate: [0, 1]` opens it, `gaze: [0, 1]` opens the mountain's eye, `hills: 2` takes the mountain away, `behind: true` puts it behind the village. Light: forest (looking at the trees), watch, dayback, dreadback (looking at people).
- `bedroom`: 10 wide, wall at z -3.2 with a patch of moonlight at x 0.9 (light moonlit; moonface when the camera looks at +z). `party: true` swaps the moonlight for a cake table, flags and balloons (light party).
- `clinic`: hospital corridor 6 wide from z 8 to the end wall at z -12, doors 398 to 403 on the sides. `room: "404"` or `"405"` shows the end door with that number (leave it out for a bare wall), `open: [from, to]`, `call: true` blinks the lamp, `signs: true` makes every side door 404. Light: clinic, clinicred, clinicday.
- `ward`: two rows of six beds at x -1.35 and 1.35, z 1 down to -13; patients at [x, 0.95, z] with act situp, face 14 or -14. `stool: [x, z]` (a person on it at [x, 0.62, z] with act seat), `chart: [name, line, "old" or "red"]` shows a clipboard at [0, 2.2, 4]. Light: ward, wardred, wardwarm.
- `shore`: sand from z 20 to -4, sea from there to -110, cottages at z 17, lighthouse at [4.3, 0, 8] (lamp 12 high). People watching the sea stand at [0, 0] and face 180, camera at z -3 to -7. `roll` (waves per beat, 0 is calm), `high`, `hole: [from, to]` with `holeAt`, `face: [from, to]` raises the sea face at `faceAt` (it speaks with `monster`), `boat: [x, z, turn]` with `row: true` (people in it: at [x, 0.1, z], `ride: true`), `lantern: [from, to]`, `beam: [[yaw, down], [yaw, down]]`, `dim`, `lamp: 0` or `[moment it breaks]`, `grin: true`. Light: sea (looking at the water), seaback, seabad, seaday (looking at the town). Sounds: wave, laugh.
- `plaza`: round stone square, well at [0, 0, -3], houses behind it. `cover: 0..1` or `[from, to]` slides the well cover off. Light: noon (endless sun), dusk. `moon` with `moonTo` moves the sun.
- `pit`: the bottom of the well, rope in the middle, `cover` opens the light above, `names: true` shows floating names. Light: pit.
- `cottage`: warm room, open door at z -4 (somebody in it: z -3.3), lamp over the floor, `photo: true` shows the family picture at [0, 2.3, 3]. Light: lamp.
- Living shadows: actor `kind: "dark"` with `seed`, `eyes` (colour), `talk: true`; `lay: true` puts it flat on the ground (y 0.17, head away from `face` 180). Acts: idle, raise, wave, point, sit, fly, reach, hug. `shadows: false` on a shot turns real shadows off. Light for the bedroom with them: drawn.
- `lift`: elevator cab x -1.8 to 1.8, z -1.9 to 1.9, ceiling 4.4; lobby or room at +z. `doors: 0..1` or `[from, to]` with `doorFast`, `floor: "12", "13" or "G"`, `front: false` takes the front wall and doors away (camera at z 2 to 5 looking in), `glass: true` shows the hidden room behind the mirror (somebody in it: z -2.7). `room: true` is the upside-down dining room: table and three chairs hang from the ceiling (7.4 high), sitting people at [-1.2, 0 or 1.2, 6.66, 7] with act seat, face 180, `flip: true`. `panel: "twelve", "thirteen", "all" or "pop"` (13 appears at `pop`) is a button close-up at [0, 2.2, 0], `press: 0.5` brings the finger. Light: lift, liftred (looking in), wrong (looking at the room). Sound: ding.
- People: `flip: true` hangs somebody upside down from y, `faceless: true` takes the face away (also inside `then`). Act pound knocks on glass.
- End descriptions with a question that is easy to answer in one word (pick a side, yes or no): comments were rare in the first ten videos. The Forest story did best, so use creatures and chases often.
- `void`: black, optional `eyes`.
New sets, props, creatures and acts go in `stage/story.js` (`SETS`, `Person.act`, new classes in `actor()`).

**Make the stories in `PLAN.md` first, in order.** Its scripts are the narration.

## More ideas for after the plan
1. In this town, your shadow can leave you. Hers comes back with somebody else's face.
2. In this town, everyone gets one lie. He used his to hide something terrible.
3. In this town, nobody may look up. One girl sees what is holding the sky.
4. In this town, every door must be locked at 3:33, from the outside.
5. In this town, birthdays are forbidden. The cake has one candle too many.
6. In this town, the rain takes your memories. One boy finds a note in his own handwriting.
7. In this town, you never answer the phone. It rings, and it is his own voice.
8. In this town, statues move when you blink. The last one is smiling.
9. In this town, laughing is a crime. The clown in the prison is the only honest man.
10. In this town, everyone wears a mask. She takes hers off.
