# Content backlog (playtester notes + academic unit catalog)

Working list for the passes that follow the goal steps pass. Each pass ticks its items here and writes its own section in `INTEGRATION_NOTES.md`.

## 0. Decisions (Josh, 2026-11-18)

- **Academic buildings: colleges plus signature venues**, about 24 new buildings: one per college or school with none today (15), plus the places people visit (concert hall, theatre, art studios and gallery, vet teaching hospital, natural science museum, computer lab, ag greenhouses, band hall). Every department is listed inside its college's card. Not one building per department.
- **Level bar: a new Campus Level XP bar as the tester asked.** XP from building (costlier gives more) and from finishing goals; prestige stays as it is; level 20 unlocks College Town and its Town Center.
- **Pass order:** 1 unstick (receivership, fresh start) → 2 simulation and visual bugs → 3 audio → 4 colleges and venues → 5 more buildings, decorations and upgrade tiers → 6 Campus Level and College Town. One agent at a time; each pass is committed and published before the next starts.

## 1. Playtester notes (handwritten, four pages, one dated Nov 4; received 2026-11-18)

The screenshot that came with them shows the old purple HUD, so some notes predate the UI refresh (U0–U6), the goal pass, the crossings pass and the goal steps pass. Status: **open**, **verify** (probably fixed since; reproduce on the current build before changing anything), **done**.

### Stuck / soft-locks (pass 1)
- [x] **done** N10/N11 Receivership: "no idea what it was, wasn't able to get out", "does not let build at all", "soft-locks game". Wants an explanation and a way to see when it ends. *Found:* one red snackbar, then 120 days (20 minutes at 4×) with every placement refused as the bare word "Receivership", the Board's card back on top of it, and a campus still losing money went back in 60 days after it ended. *Now:* a standing chip with the countdown (the deficit, the Board's 60-day deadline, the days of receivership left), a dialog that explains it with the real numbers, 30 days instead of 120, the bulldozer / paths / repairs / Budget never frozen, "Receivership: N days left" on every refusal, and at least 90 days (in practice 160+) before the Board can come back.
- [x] **done** N21 "When trying to place path to start game, problem not letting continue with rest of game." *Found (two ways to get there):* the X on the goal card dismissed the tutorial's goal for good, and a path drawn while the game is paused completes nothing and nothing says the clock is stopped. *Now:* tutorial goals have no X (old saves heal), and a paused goal says "Done. The game is paused: press Play to go on." with a Resume button.
- [x] **done** N25 "Building tab not showing at the very start of game so you are stuck trying to complete the first goal." *Found:* the Build tabs are handed out by the tutorial (Essentials with goal 3, the rest when goal 5 is done), so a tutorial goal dismissed with the card's X meant no Build tab, ever; and after goal 3 the finished goal stayed on the card for half a minute, still asking for the Dining Hall. *Now:* the X is gone from tutorial goals, the card says "The next goal is on its way" between goals, and Founders' Hall can no longer be undone.
- [x] **done** N30 "When asked to build practice field asks to build 4, at most should be 2." The goal 15 counter reads 0 / 4 because it counts four steps, not four fields. *Now:* "Step 1 of 4" on the card and the pill for the eight goals that count steps (3, 5, 12, 15, 17, 19, 20, 22); counted goals keep "3 / 5".

### Simulation and visual bugs (pass 2)
- [x] **done** N3 Drainage canals don't drain. *Found:* they drained the cove (0.08 tile-ft standing against 3.6), but the game showed the opposite: the canal's own water was drawn as three flooded tiles that stayed for a week (0.08 ft of head lost per canal tile, a sill where it crossed the rim), its card read "Marsh · Drains to nowhere", a canal released one tile short of the bayou said nothing, and the rain puddles ignored it. *Now:* the run's end digs itself on to water, the bed is graded, the channel empties in a day and shows flow, the label and the card say what it drains in numbers.
- [x] **done** N4 Levee looks weird and does not seem to work as one. *Found:* a 6-ft levee was drawn 2 ft high in per-tile boxes with pads at its ends, broke on slopes and did not meet a floodwall; nothing said whether a ring was closed; a ring took in twice its own rain. *Now:* one berm at true height with clean corners and ends, "Closes the ring: holds a 5 ft surge off 12 tiles" / "Ring open: 1 gap" with Show me on the drag and the card, and the rain's way out named.
- [x] **done** N8 Football field rotated: goalposts on the wrong ends. *Found:* the painters lay a field along the footprint's X, so a rotated Practice Field had its posts on the long sides and its yard lines lengthwise, a rotated Stadium its end zones along the sidelines, and the game was played across the short side. *Now:* a rotated field is the unrotated one mirrored (posts, lines, stands, masts, board), the game follows, and the Stadium has goalposts.
- [x] **done** N9 Students never scatter, always in the same location. *Found:* every student on the map lived in the first dorm built and went to the one hall nearest it, then shuttled class → dining all day; 73 % stood within 3 tiles of the busiest tile (85 % through the Day). *Now:* every dorm holds its share, first classes are spread over the nearby halls, and after class each student follows a day plan (lunch at its own hour, the Union, the Rec, a lawn, an oak, front steps, a stroll): 43 % within 3 tiles of the busiest tile, 33 tiles held against 23.
- [x] **done** N26 Quad Lawn should be connectable (adjacent lawns join). *Found:* the ghost of a lawn beside a lawn was pushed a tile away (Shift held it flush), each lawn was its own tile with a kerb, a cross of paths and an oak in the middle, and a drag panned the map. *Now:* lawns join into one quad (one kerb, walks and oaks laid out for the group), a drag lays a block at $7.5k a tile, students walk and sit on it, the card says "Part of a 24-tile quad".
- [x] **done** N27 Keep gators, make them occasional, not always around. *Found:* a gator on campus on 100 % of days, seven ashore at once on average, 11,000 student flees a year. *Now:* a visit is one gator at a time with a gap that shrinks with what draws them (dumpsters, wet ground, spring): on campus on a third of days (34 %), 15 visits a year, 760 flees.
- [x] **done** N29 Night is too dark; add a glow at the mouse so you can see where you point. *Found:* the midnight frame at 30 % of the noon frame's brightness. *Now:* Settings → Night brightness (Dim, Standard, Bright; Standard is the new default at 54 % of noon) and a soft light under the pointer at night, stronger with a tool armed.
- [x] **done** N7 Vehicle bridge. A Road Bridge row beside Campus Road: 8 water tiles and 4 marsh tiles a bank at $40k a deck tile, both banks tied in; a Campus Road refused for its reach names it.
- [x] **verified** N13 Pedestrian bridge joins: shot on four bank shapes at both zooms on the current build; the deck, its steps and landings meet the ground. Nothing changed.
- [x] **done** N15 NPCs on bridges: still wrong. They routed over the deck but were put in the WADE state on it (84 % of their time there: wading pace, the splash, inner tubes), because the bed's depth counted. A walker on a deck now walks.
- [x] **done** N5 Trees under everything: no footprint building cleared its plants. Every footprint and every levee, floodwall, canal, pond and fill tile now does, with exact undo and "clears N trees" on the label; plants, the Preserve, Marsh Restoration, the Gator Fence and the Quad Lawn leave them.

### Audio (pass 3)
- [ ] **open** N14 Sounds are weird: should be calmer and more subtle, too abrupt.
- [ ] **open** N17 A sound like a growling stomach: remove or change.
- [ ] **open** N16 Game-day music: more epic, currently too goofy and plain.

### New content (passes 4–6)
- [x] **done** N18 Buildings: ~~Art, Music, Theatre, Computer Lab~~ (done, colleges and venues pass: Art Studios & Gallery, College of Music & Dramatic Arts with the Concert Hall, Theatre and Band Hall, Computer Lab), ~~Apparel / merch shop, Basketball arena, Golf course~~ (done: Campus Store, Basketball Arena, Golf Course 10 × 8, Recycling Center) (takes a lot of space, forces extra land); ~~Recycling center~~ done.
- [x] **done** N18 Art, Music, Theatre and Computer Lab buildings: Art Studios & Gallery, Concert Hall, Theatre, Band Hall (College of Music & Dramatic Arts) and the Computer Lab (Engineering Hall); see `INTEGRATION_NOTES.md` "colleges and venues pass".
- [x] **done** N18 Decorations: Tiger Statue, Heritage Locomotive, Trainer Jet, Parade Ground (a dragged block); see `INTEGRATION_NOTES.md` "more buildings and upgrades pass".
- [x] **done** N19 Upgrades for: Tiger Habitat, Library, Dining Hall (2 tiers), Rec Center, Health Center, Parking Lot (garage, then tower), Student Union: tier effects, looks and the card's gains line; see the same section.
- [x] **done** N20 Rainwater Cistern (a small water provider) and the Bus Depot (+2 buses in the game-day, arrival and evacuation fleets, +3 happiness within 16).
- [ ] N12 Level-up bar (a progress / mastery bar). XP from building and from goals; costlier buildings give more. About level 20 unlocks College Town and a College Town Center.
- [x] **done** Josh: a building for every academic unit in section 2. 15 new college buildings, 8 signature venues, and the three existing buildings (Engineering Hall, Coastal Studies Institute, Library) now list their departments as Programs.

### Already addressed
- [x] N1 Build tab UI gets funky when hidden; N2 Goals and Map buttons not in the corners; N24 Goals window glitchy: all replaced by the UI refresh (app bar, goal pill and card, Build sheet).
- [x] N28 Wetland Preserve forced close to campus, 20 tiles: the goal pass counts Preserve anywhere and made it a drag-to-paint tool, so 20 tiles is one drag.

### Liked (keep)
- N6 the team management system; N22 the new graphics; N23 the budget covering academics and sports.

## 2. Academic unit catalog (from lsu.edu, read 2026-11-18)

Sources: `lsu.edu/academics/index.php` and each college's own site. The game is fictional (Bayou State University, no real trademarks), so buildings take the discipline, never a donor or person name.

| Unit | Schools and departments | In the game today |
|---|---|---|
| College of Agriculture | Agricultural Economics & Agribusiness; Agricultural & Extension Education; Animal Sciences; Entomology; Experimental Statistics; Nutrition & Food Sciences; Plant, Environmental & Soil Sciences; Plant Pathology & Crop Physiology; Renewable Natural Resources; Textiles, Apparel Design & Merchandising | College of Agriculture + Ag Greenhouses |
| College of Art & Design | Architecture; Art; Interior Design; Landscape Architecture | College of Art & Design + Art Studios & Gallery |
| College of Business | Accounting; Economics; Finance; Marketing; Public Administration; Management; Entrepreneurship & Information Systems; MBA | College of Business |
| College of the Coast & Environment | Environmental Sciences; Oceanography & Coastal Sciences | Coastal Studies Institute |
| College of Engineering | Biological & Agricultural; Chemical; Civil & Environmental; Computer Science; Construction Management; Electrical & Computer; Mechanical & Industrial; Petroleum | Engineering Hall + Computer Lab |
| College of Human Sciences & Education | Education; Information Studies; Kinesiology; Leadership & Human Resource Development; Social Work | College of Human Sciences & Education |
| College of Humanities & Social Sciences | African & African American Studies; Communication Sciences & Disorders; Communication Studies; English; French Studies; Geography & Anthropology; History; Philosophy & Religious Studies; Political Science; Psychology; Sociology; World Languages, Literatures & Cultures. Programs: Asian Studies; Classical Civilization; Comparative Literature; Disaster Science & Management; Interdisciplinary Studies; International Studies; Jewish Studies; Linguistics; Liberal Arts; Screen Arts; Women's, Gender & Sexuality Studies | College of Humanities & Social Sciences (and the Lecture Hall) |
| School of Mass Communication | Journalism; Public Relations; Digital Advertising; Political Communication | School of Mass Communication |
| College of Music & Dramatic Arts | School of Music; Bands; School of Theatre & Film | College of Music & Dramatic Arts + Concert Hall, Theatre, Band Hall |
| College of Science | Biological Sciences; Chemistry; Geology & Geophysics; Mathematics; Physics & Astronomy; Museum of Natural Science | College of Science + Museum of Natural Science |
| School of Veterinary Medicine | Comparative Biomedical Sciences; Pathobiological Sciences; Veterinary Clinical Sciences; Veterinary Teaching Hospital | School of Veterinary Medicine + Veterinary Teaching Hospital |
| Honors College | | Honors College |
| University College | first-year and undeclared students | University College |
| Law Center | | Law Center |
| Graduate School | | Graduate School |
| Online & Continuing Education | | Continuing Education Center |
| Libraries | | Library |
| ROTC | Army (Military Science); Air Force (Aerospace Studies); Naval | ROTC Armory |

Not campus units, left out: the two Health Sciences Centers (New Orleans, Shreveport).

Totals: 18 top-level units (15 with no building yet) and about 75 schools, departments and programs.

## 3. Second student's notes (pasted by Josh, 2026-12-02)

Josh's decisions: do all of it, in the step order below; the game-day song is an original (no sampling or imitation of a real song); he agrees with the student on the rest, so panels open full screen and the university level counts students and team wins (alongside building and goals from section 0). College Town store names: offer two or three original names per store with what the store does, and let the student pick; never a real chain name.

### Step A: quick wins
- [x] **done** S1 "Colleges were not added, or I cannot see them": they exist (Colleges tab, 15). Make sure the tab and its locked cards show in the compact Build bar and the full sheet from a new game, greyed, with a plain line on the card face saying what unlocks them. (done, quick wins pass: colleges and arts tabs always listed from a new game; every greyed card says what unlocks it)
- [x] **done** S4 "Add an option to terraform": Dredge & Fill (row 47) already does it; nobody finds it. Make it findable and have refusals that mention wet ground or pilings name it. (done, quick wins pass: renamed Fill Land (terraform and the old name searchable); wet-ground refusals end "or raise the ground with Fill Land")
- [x] **done** S5 "Decorative buildings were not added": Tiger Statue, Trainer Jet and Heritage Locomotive exist (Grounds). Add art sculptures in distinct styles (minimalist, abstract, gothic, contemporary and so on). (done, quick wins pass: six sculptures on the Grounds tab: minimalist, abstract, gothic, contemporary, classical, playful)
- [x] **done** S14 Show how many of each building you own, top right of its Build card. (done, quick wins pass: "×N" badge top right of every footprint Build card)
- [x] **done** S8 Alerts bell shows red when a lot of problems are open. (done, quick wins pass: bell turns red at an urgent issue or five open ones)
- [x] **done** S3 Upgraded Union and the Food Court should look taller with a Spanish-style facade. (done, quick wins pass: Union, Food Court and Culinary Pavilion are taller, stucco, red clay tile, arcade, bell tower)
- [x] **done** S12 Dining menu: explain how the choices affect the university, show how much the menu cost changes, and show appeal as a thermometer (low green, middle purple, full gold, smooth gradient between). (done, quick wins pass: How this works, a cost-against-standard line and a green-purple-gold appeal thermometer in the menu editor)
- [x] **done** S7a Panels more colourful: Build, Sports (Season) and Budget a gold to purple gradient; Storm light grey to navy; Land green to brown. (done, quick wins pass: Build, Season, Budget gold-purple; Storm grey-navy; Land green-brown header bands, white text passes 4.5:1)

### Step B: hurricane correctness
- [x] **done** S10 The forecast names an area but every building ends up affected; "Prepare for hurricane" seems to do nothing. Preparing must cut the chance of damage by at least 50 %. (done, hurricane pass: wind damage only inside the storm's wind field, drawn on the map and listed building by building in the Storm panel; a boarded building is damaged 45% as often (measured 0.453 over 240 storms) and for 40% less; the report says what preparing saved)

### Step C: movement and scale
- [x] **done** S6 Every building a point of interest that students walk to, stand at or enter. (done, movement and scale pass: every footprint row carries a visit behaviour; on a campus with one of every row all 74 get visitors in six days, 43 before; the card says "Students come here to …" with a live count; no agent added)
- [x] **done** S16 Practice Field is too small, and players on it are drawn about half the size of walking students. (done, movement and scale pass: the field is 6 × 4, it was 4 × 3; players, officials, band and fans are drawn at a walking student's scale, they were at half; a field from an older save keeps its site and its card offers a free rebuild)
- [x] **done** S2 Roads through the sunken (wet) ground on pilings, priced between a road and a Road Bridge. (done, movement and scale pass: a Campus Road on marsh is laid on pilings at $22k a tile, between $10k and $40k; the marsh under it holds the same water)
- [x] **done** S13 The upgraded Tiger Habitat should need more space around it and be larger. (done, movement and scale pass: Roux's Grand Habitat takes a 5 × 5 site, shown on the map before paying; the button says what is in the way, with a Show me)

### Step D: the big passes
- [ ] S11 Game-day music: an original, more "hype" track (with the audio items in section 1).
- [ ] S9 A university level the player can see, driven by students and team wins as well as building and goals.
- [ ] S15 College Town, modelled on a university-village district: bigger restaurants and stores with original names (ask which names the student prefers).
- [ ] S7b Panels open full screen, bigger and more laid out.
