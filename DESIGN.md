# SupplyRelay experience design

The public landing page uses the original photorealistic crate image as the starting frame. Three transparent architectural illustrations are generated with that reference: the blue-gray depot, illuminated glazed hub, and brick residential district.

- Lenis 1.3.30 drives native scrolling. The photographic modules lift from the locations of their source buildings and spread into an exploded view, then one continuous image-space camera approaches each location.
- The same detailed photographic assets persist through the focus stops. Subtle pointer parallax and drag/tilt controls provide an illustrative depth effect, not full viewpoint reconstruction.
- Integrated allocation comparisons and van-outage simulations use the original deterministic engine; outage status is shown alongside the scene.
- The reference image and transparent WebP assets work without WebGL. Reduced motion and explicit pause provide a static sequence.
- The allocation workspace and its data model are unchanged.

## Product-focused v10
The exploded overview is now a connected distribution workflow, showing the fixed sample's stock, requested units and assigned units. Its stages open stock/transport, prioritization and disruption chapters and link directly to operational views. The working distribution plan has a compact photographic task strip with live locally computed totals, matching colors, actual solver-based connections and explicit dispatch navigation. The route network shows allocation links, not physical roads. The shared theme uses forest graphite with warm cream surfaces, text hierarchy, low radii and semantic warning/priority colors.

## v11 editorial polish
Hallmark-informed design: Bricolage Grotesque (semibold) for headlines and important figures, Geist regular/semibold for body and controls, local licensed font subsets (SIL OFL 1.1). The hero and chapter text are concrete and concise; the oversized translucent panels were replaced with unboxed readouts, simple horizontal rules and action text. The landscape is permanently separate from the data column in the pinned layout. Compact or short screens and pause/reduced motion use the readable static flow, with dedicated photographs rather than overlapping panels. The user requested photographic scroll/tilt, so that behavior remains intentionally bounded. Browser checks at 845×815, 390×815 and desktop; all engine tests pass.
