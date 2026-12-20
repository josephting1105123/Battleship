---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: []
---

## Scope

Salvo play surfaces in `index.html`: lobby, ship placement, battle, result, pass-and-play cover.
Mode: Experience (the player is inside the game). Code-led (no image generation available).

## Audience and job

Friends and family on phones, portrait first, one hand. Start a game in seconds, place five ships,
trade shots, read every result at a glance, rematch.

## Constraints

- Shots are snappy: every shot result lands in under 0.5 s.
- On the enemy's turn the view swings to the player's own fleet, shows the shot land, then swings back.
- Must not read as a toy, as sci-fi neon, as tap-heavy, or as hard to read.
- Hit, miss and sunk readable without colour.
- Ship art undecided; placeholder hulls drawn in SVG in the same paint language.

## Direction contract

THESIS: The game is painted onto a warship. Grids are deck plates of haze-grey steel with stencilled A-J and 1-10, every control is stencil paint or a painted steel plate, laid over a dark, realistic ocean. It refuses the category default of a glowing cyan sonar screen.

OWN-WORLD: Haze grey #7d858a plates with darker weld seams and a fine non-skid grit, deck shadow #4a5157, hull dark #1d2226, stencil white #f2f1ec with soft overspray edges, hit red #c8352b, signal amber #e8b13a used only for "your turn" and the armed Fire button, deep ocean #0f2a3a moving slowly beneath. Big Shoulders Stencil Display for headings, coordinates and hull numbers; Barlow Condensed SemiBold for controls; Barlow Medium for small text. Miss = white stencil ring; hit = red stencil cross; sunk = ship outline stencilled over the cells with its name.

STORY: The player sees whose turn it is from one amber strip, taps a cell to lock the crosshair, presses Fire, and reads the result instantly. On the enemy's turn the plate swings to their own fleet, the shot lands, it swings back. Sinking the fleet ends on a stencilled verdict with Rematch first.

FIRST VIEWPORT: Battle, portrait 390x844: amber turn strip across the top (YOUR SHOT / ENEMY FIRING), the enemy plate full width directly below with stencilled coordinates on two edges, then the own-fleet plate at about 55% scale with ships-left hull counts beside it, Fire as a heavy painted plate bottom right within thumb reach, the shot log behind a pull tab bottom left. Landscape: the two plates side by side at equal size, turn strip and Fire in a narrow column between.

FORM: Haze Grey and Stencil, third on the grounded list (recon photo board, night sea from the bridge, haze grey and stencil, Admiralty chart, plotting room, signal flags, radar console). Seed key 960f9017. Raises: registration discipline (crosshair and cell register exactly; a hit is two marks coinciding), one warm accent only (amber), traceable row-by-row shot log, presence as rare stencilled events.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Signature interaction and motion

Signature: the swing. When the enemy fires, the plates slide (portrait) so the own fleet fills the main position for the shot, a stencil mark lands with a short paint-spray reveal (clip-path wipe, 180 ms), then slides back. Motion grammar: one exponential ease-out family, 220-320 ms slides, 120-180 ms marks, no bounces. Reduced motion: slides become instant swaps, marks fade.

## Unresolved

Ship images (user-generated, Commons photos, or 3D renders). Online lobby wiring waits for the server module.
