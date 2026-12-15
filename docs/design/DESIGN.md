# VYBE design system

## Phase 2 approved screens

[Proposal gallery](phase2-proposals/index.html) preserves seven Stitch HTML/PNG exports: login, registration, profile, library, playlist details, history and settings. The owner approved them before implementation. [React screenshot gallery](screenshots/phase2/index.html) shows the integrated pages at five viewport sizes. Existing Home/Session references were not edited.

Implementation reuses the existing rail, topbar, mobile drawer, player, exact color tokens and Plus Jakarta Sans. Stitch proposals vary slightly in chrome/color tokens; they do not override the approved Phase 1 reference. Login/registration use a centered form without app chrome; signed-in pages reuse the established shell. History/Profile destinations extend the existing rail without changing its width or primary layout.

Corrections identified before implementation: Settings proposal copy implies active recommendation behavior and calls Instrumental a language; replace it with truthful future-preference copy and valid language choices. Go Deeper must describe immersion rather than rare/deep-catalog tracks. The Library proposal mixes a session empty state into its playlist tab; render each tab's own data/empty state. Proposal counters and history rows are illustrative and must become real counts or explicitly labeled fixtures. Existing mobile drawer behavior takes priority over Stitch's suggested bottom navigation. Static proposal interactions are not functional acceptance evidence.

## Authority and references

1. [Approved visual reference](references/approved/vybe-approved-design.png).
2. Original A1/A2 HTML in references/stitch-exploration/concept-a.
3. A1/A2 PNG previews.
4. Concepts B/C/D are archived exploration only.

The approved screenshot contains two cropped gallery previews. It establishes sans-serif typography and the upper-screen hierarchy. Unshown lower content follows the A1/A2 structure rather than introducing a new concept. No Stitch project was regenerated or modified during implementation.

[Exploration gallery](references/stitch-exploration/index.html) retains all eight HTML and eight PNG exports with working relative links.

## Typography

Locally bundled open-source Plus Jakarta Sans; fallback system-ui, sans-serif. No proprietary Spotify assets.

| Role       | Desktop | Mobile  | Weight |
| ---------- | ------- | ------- | ------ |
| Hero       | 36px    | 28px    | 700    |
| Page       | 30px    | 24px    | 700    |
| Section    | 22px    | 20px    | 700    |
| Card       | 16px    | 16px    | 600    |
| Song       | 15px    | 14px    | 600    |
| Body       | 14px    | 14px    | 400    |
| Secondary  | 13px    | 12–13px | 400    |
| Navigation | 12–13px | 12px    | 500    |
| Button     | 14px    | 12–14px | 600    |
| Caption    | 12px    | 11–12px | 400    |

## Color and spacing

Tokens live in client/src/styles/index.css via Tailwind v4 @theme. Background #0B0912, surface #12101B, elevated #1A1724, primary #C084FC, strong purple #A855F7, foreground #F5F5F7, secondary #B4AFBF, border #292536. Muted text is lifted to #AAA3B6 for legibility on dark surfaces rather than adopting the lower-contrast proposed muted color.

Use a 4px-based rhythm: 4, 8, 12, 16, 20, 24, 32, 40, 48 and 64px. Controls are typically 44px high. Cards 12–16px radius, hero 20px, pills fully rounded. Shared styling lives in semantic component classes; Tailwind utilities handle small composition details.

## Layout

- Desktop: 88px fixed navigation rail, sticky topbar, 32px content gutters, max 1440px content width.
- Hero: cinematic background with readability overlay, lower-left text and primary action.
- Mood grid: four columns on desktop, two on small screens. Sample categories, no emotion-classification claims.
- Session: approximately two-thirds player and one-third queue; stacks below 900px.
- Below 768px navigation becomes a compact drawer and search moves to a second header row.
- Persistent demo player reserves bottom space; no content should become unreachable behind it.
- Player area stays 16:9 and visible. It is explicitly a non-playing placeholder.

## Motion and accessibility

150–200ms control transitions, 250ms page opacity transition. MotionConfig respects user reduced-motion preferences, with CSS fallback for animations. No ambient looping animation. Focus indicators, semantic navigation, labeled range inputs, selected mode aria-pressed, and native dialog focus containment. Mood selection is conveyed through text/border and aria-pressed rather than only color.

## Truthful prototype behavior

Mock recommendations, internal fixture history and simulated playback are labeled. Guest exploration stays in memory; authenticated saves and mood/mode changes persist to MongoDB. Mood selection does not pretend to alter recommendation rankings. Go Deeper changes a stored mode, not a fabricated score. Future playback must use the official visible YouTube iframe with original controls and branding.

## Artwork

23 image references were copied from the selected original exports into client/public/artwork. Provenance is recorded in client/src/data/artwork.json. The approved reference depicts warmer, more saturated art in places than the original export. Existing imagery was retained as requested; these are illustrative design assets, not verified official album covers. No image-generation or rejected-concept regeneration was performed.

## Phase 3 UX reference & responsive player standards

Spotify serves as the primary usability benchmark for search, playback controls, bottom playback bar, right-side Now Playing panel, queue management, context menus, mobile bottom navigation, and mobile mini-player expansion. VYBE retains its own Cinematic Immersive identity: `#0B0912` canvas, `#12101B` surfaces, `#1A1724` elevated containers, `#C084FC` / `#A855F7` purple accents, and Plus Jakarta Sans typography.

### Presentation modes and YouTube compliance

A single persistent YouTube IFrame player renders inside `GlobalPlayerShell` across three CSS-driven presentation modes without remounting or reparenting the iframe:

1. **Standard listening (`standard`)**: On wide desktop (`>= 1200px`), a 380px right-side Now Playing panel holds an unobstructed `16:9` embedded player (`>= 348×196px` or `>= 356×200px` with `min-height: 200px`) above track details, Vibe Session mode controls, and the upcoming queue. On smaller screens (`< 1200px`), opening Now Playing presents a docked/full-sheet compliant visible player.
2. **Expanded video (`expanded`)**: Theater-sized `16:9` visible player (`max-width: 960px`) paired with track metadata, playback controls, and queue access.
3. **Immersive Vibe (`immersive`)**: Atmospheric VYBE backdrop using existing purple/dark tokens, prominent `16:9` visible player, Vibe Session metadata, Stay in the Vibe / Go Deeper controls, and upcoming queue.

No UI overlays, badges, or controls may cover the YouTube iframe. If the user collapses or closes the Now Playing surface in a viewport where no compliant visible `>= 200×200px` player remains displayed, playback pauses immediately with a clear policy notice.

### Responsive navigation and playback bar

- **Desktop (`>= 900px`)**: Left 88px rail, sticky topbar, optional right Now Playing panel (`>= 1200px`), and three-zone bottom playback bar (`now-track`, `transport + ProgressSlider`, `extras` with Queue, Volume/Mute, Now Playing, Expanded, Immersive).
- **Tablet (`768px–899px`)**: Compact left rail, responsive grids, balanced bottom playback bar with Now Playing and Queue triggers, and full-sheet/docked Now Playing view.
- **Mobile (`< 768px`)**: Fixed bottom navigation (`Discover`, `Search`, `Library`, `Profile`) paired with a compact mini-player anchored above it, safe-area inset padding, bottom-sheet context menus, and expandable Now Playing view preserving a visible `>= 200×200px` video player. Existing mobile drawer navigation remains accessible from the topbar menu button.
