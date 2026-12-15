# Responsive Design & Spotify UX Benchmark

## Usability Reference vs. Visual Identity

VYBE uses Spotify's cross-platform interaction model as its usability benchmark while preserving VYBE's Cinematic Immersive design system (`#0B0912` background, `#12101B` surface, `#1A1724` elevated cards, `#C084FC` / `#A855F7` purple accents, and locally bundled Plus Jakarta Sans).

## Breakpoint Adaptations

| Viewport Class                          | Navigation                                                                                          | Now Playing / Player                                                                                              | Playback Bar                                                                                                      | Search & Queue                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Wide Desktop (`>= 1200px`)              | 88px fixed left rail + sticky topbar                                                                | 380px docked right Now Playing panel (`>= 348×200px` visible iframe); `.app-shell` reserves `380px` right padding | 3-zone bottom bar (track + save, transport + slider, queue + volume/mute + modes)                                 | Multi-column search layout (Top Result + track list); full Queue page with Move Up/Down |
| Laptop / Small Desktop (`901px–1199px`) | 88px fixed left rail + sticky topbar                                                                | Docked full-sheet Now Playing view when opened (`left: 88px` to right edge)                                       | Full 3-zone bottom bar                                                                                            | Single/stacked search and expanded stage                                                |
| Tablet (`768px–900px`)                  | 88px left rail; compact topbar                                                                      | Full-sheet Now Playing / Expanded / Immersive view above player bar                                               | Compact 3-zone bar keeping Queue, Mute, and mode toggles reachable                                                | 2–3 column adaptive grids; full-width search rows                                       |
| Mobile (`<= 767px`)                     | Fixed bottom navigation (`Discover`, `Search`, `Library`, `Profile`) + slide-out drawer from topbar | Expandable Now Playing sheet with `>= 200px` high visible video + controls + queue                                | Compact mini-player anchored directly above bottom nav with thin progress bar, artwork, title, Expand, Play/Pause | Single-column track rows, bottom-sheet context menus (`role="menu"`), safe-area padding |

## Verified Viewports (Playwright Phase 3 Suite)

Every responsive layout is tested in Chromium with zero horizontal overflow (`scrollWidth <= innerWidth`), zero page errors, and visible `>= 200×200px` player bounding boxes at:
`1920×1080`, `1440×900`, `1280×800`, `1024×768`, `820×1180`, `768×1024`, `430×932`, `390×844`, `360×800`, and `320×568`.
