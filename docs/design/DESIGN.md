# VYBE design system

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

Mock recommendations, sample history and simulated playback are labeled. Save is memory-only. Mood selection does not pretend to alter recommendation rankings. Go Deeper changes demo mode, not a fabricated score. Future playback must use the official visible YouTube iframe with original controls and branding.

## Artwork

23 image references were copied from the selected original exports into client/public/artwork. Provenance is recorded in client/src/data/artwork.json. The approved reference depicts warmer, more saturated art in places than the original export. Existing imagery was retained as requested; these are illustrative design assets, not verified official album covers. No image-generation or rejected-concept regeneration was performed.
