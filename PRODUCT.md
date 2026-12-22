# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Plain static HTML, CSS and ES modules. No build step, no dependencies, installable as a PWA,
tests with `node --test` on Node 22+. Same habits as the owner's Card Games project. Hosted on
GitHub Pages; online rooms run on the existing Card Games Node server (Render) on their own
WebSocket path.

## Users

Friends and family of the owner, playing on their phones. The owner shares a room code with people
they know, or plays the computer or a friend on one phone. A public release may come later; the
first version serves this small circle.

## Product Purpose

Salvo is the classic two-player naval guessing game (hide five ships on a 10x10 grid, take turns
firing at the opponent's grid, sink the whole fleet first) made for a phone. Success: a game with a
friend starts in under a minute and feels good enough that people ask for a rematch.

## Positioning

A personal, no-ads, no-account version of the game for a known circle of players, with a realistic
naval look rather than a toy one, playable in one hand in portrait.

## Operating Context

- Played on phones, mostly in portrait, one hand, often while waiting for the other player.
- Landscape is supported: both grids side by side.
- Three modes in v1: online room by code, vs computer (Recruit, Officer, Admiral), pass-and-play on
  one phone with a cover screen between turns.
- Turn-based; an online game can sit idle between shots.

## Capabilities and Constraints

- Classic rules: 10x10 grid, fleet of carrier 5, battleship 4, cruiser 3, submarine 3, destroyer 2;
  alternate one shot per turn; a ship is named only when it sinks.
- The rules engine (`src/engine/rules.js`) is shared with the server and must stay import-free.
- Aiming cells are about 30-35px on a phone, under the 44px touch target, so firing is two steps:
  select a cell, then Fire. With a mouse, a second click on the aimed cell also fires.
- Salvo variant (several shots per turn) is not in v1.
- Undecided: the source of the ship images (user-generated, public-domain Navy photos, or 3D
  renders). Until then the UI uses placeholder hull shapes.

## Brand Commitments

- On-screen name: **Salvo**. The word "Battleship" (a Hasbro trademark) does not appear in the UI.
  The repository and folder are still named Battleship.
- Ship names in the UI: Carrier, Battleship, Cruiser, Submarine, Destroyer (generic class names).
- Look requested by the owner: realistic naval imagery with a slight high-tech feel.

## Evidence on Hand

- No ship art yet. No logo or icon yet. No real player data.
- Do not fabricate player counts, ratings, reviews or testimonials.

## Product Principles

1. A game starts fast: no account, no setup beyond a room code or a mode tap.
2. Nothing on screen reveals the hidden fleet; fairness is visible and trusted.
3. One-handed portrait play comes first; landscape is a good second, never a broken one.
4. Every shot feels consequential: clear result, clear whose turn it is.

## Accessibility & Inclusion

- Hit, miss and sunk must be distinguishable without colour (shape or mark, not colour alone).
- Respect `prefers-reduced-motion`.
