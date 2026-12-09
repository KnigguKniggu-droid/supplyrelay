# SupplyRelay

**Turn community donations into accountable, feasible deliveries.**

TechArenaX Vibe Coding Challenge, Season 01 · Theme: **Connect Communities** · Category: **Community Support & Collaboration**

![The SupplyRelay Distribution plan page showing 126 of 128 critical units assigned under the urgency-first policy, with the recipients still waiting and why.](dist/workspace-preview.webp)

SupplyRelay is a working browser-based prototype for neighborhood mutual-aid groups, food-distribution volunteers, and small community organizations. It helps a coordinator make a distribution plan when several requests compete for limited supplies and transport. It is decision support: every number comes from fictional sample data, nothing is sent anywhere, and a person still has to verify real availability, safe transport and delivery.

## Try it in three steps

1. Open the [allocation workspace](https://kniggukniggu-droid.github.io/supplyrelay/workspace.html). It starts on the sample plan: 180 stock units, 279 requested units, 5 vehicles.
2. Switch between **Urgency first** and **First come first served**. Critical demand covered goes from 126 of 128 to 36 of 128. Open **see why** to read the reason each request is still waiting.
3. Press **Review & dispatch** to lock the plan, then **Simulate van outage**. Locked lines stay exactly as they were and only open requests are replanned.

A one-page [project brief](docs/supplyrelay-brief.pdf) summarizes the idea, the sample results and the limits. The workspace also has a five-step guide at the top of the page. The [landing page](https://kniggukniggu-droid.github.io/supplyrelay/) shows the same scenario as a short scroll story.

## The problem

A donated box is not the same as a successfully delivered box. A volunteer organizer must reconcile what is available, where it can go, when someone can receive it, how it will travel, and which needs are most urgent. A first-come, first-served list can leave a later urgent request behind even when another feasible allocation exists.

This is a real coordination challenge, not a claim of measured harm caused by FCFS. United Way's 2025 national 211 data recorded 19 million referrals for locally available assistance, including 2.5 million for food assistance. FEMA's volunteer and donations guidance also describes the importance of coordinating donated goods and avoiding overwhelmed distribution channels. SupplyRelay explores one small part of that broader problem.

## What the prototype does

- Represents inventory and requests in item quantities by category, with illustrative **cargo unit** weights for transport. Unlike categories cannot be substituted.
- Builds an urgency-aware, deterministic allocation using available quantity, category, zone, time window, and transport capacity constraints.
- Compares the allocation with a first-come-first-served baseline operating on the same inputs and constraints. The comparison is a planning illustration, not a real-world trial.
- Explains unfulfilled requests and supply/transport blockers instead of hiding them. The desktop allocation network draws live connector paths for actual assigned item categories and vehicles; mobile renders the same information in a stacked layout.
- Recomputes uncommitted allocation lines when a disruption changes the available resources, while protecting already committed lines from automatic reassignment.
- Names who is still waiting, with units and reasons, beside the totals.
- Lets the coordinator add or remove requests and vehicles (with undo), cancel a dispatch, and undo a delivery confirmation.
- Offers to move a dispatched load off an offline vehicle when another vehicle can take all of it. Replanning never does this on its own.
- Prints a load sheet for each vehicle, ordered by receiving window. It is not a route.
- Shows totals for each item type (kits, packs, blankets) on their own, beside the combined unit counts.
- Accepts receiving windows and shifts that run past midnight (an end earlier than the start).
- Optionally takes minutes between stops (per vehicle) and unloading minutes (per request). With them it orders each vehicle's stops by earliest closing time, estimates arrival times on the load sheet, and leaves a stop unplanned when the vehicle could not reach it before its window closes. The minutes are typed in; there are no maps, distances or traffic.
- Has an optional, off-by-default improvement pass that tries to place unmet demand by moving planned (never locked) loads between vehicles. It can only add units. On the sample scenario it finds nothing to add, so the published numbers do not change.
- Preserves the current demo state locally on one browser/device.

## How the allocator decides

The planner is plain deterministic code in [`dist/engine.mjs`](dist/engine.mjs). There is no model, API key or server. Given the same inputs it always returns the same plan.

1. **Lock what is already committed.** Dispatched and delivered lines are reserved first, so replanning never overwrites them.
2. **Order the requests.** Urgency first sorts by urgency (critical, high, standard), then by submission time. First come first served sorts by submission time only.
3. **Find the vehicles that can serve each request.** A vehicle must be active, serve the request's zone (or be a flexible vehicle that serves any zone) and have a shift that overlaps the receiving window. A window or shift whose end is earlier than its start runs past midnight. If travel minutes were entered, the vehicle must also be able to reach the stop, after its earlier stops, before the window closes.
4. **Fill item by item.** For each item the planner assigns the most it can: the smaller of the remaining demand, the remaining stock and what fits in the vehicle's remaining cargo units. Local vehicles come before flexible ones, then earlier shift end, then more spare capacity.
5. **Optionally improve the plan.** With the improvement pass on, a single local step moves planned loads (never locked ones) between vehicles to make room for demand that was left over. It can only add units.
6. **Explain what is left.** Anything unassigned gets a reason: insufficient stock, no compatible active vehicle, no time left after earlier stops and travel, vehicle capacity exhausted, or stock and cargo already given to earlier requests.

Different item types are never substituted for each other. The result is a feasible, explainable plan, not a proof of global optimality or fairness.

## Architecture

```mermaid
flowchart LR
  subgraph Pages
    L["index.html<br/>landing scroll story"]
    W["workspace.html<br/>allocation workspace"]
  end
  P["photo-story.mjs<br/>camera, fades, Lenis scroll"] --> L
  U["workspace-v2.mjs<br/>pages, dialogs, rendering"] --> W
  C["workspace-core.mjs<br/>commit, deliver, cancel, move,<br/>outage, load sheets, CSV, saved state"]
  E["engine.mjs<br/>validateState, seedState, solve"]
  U --> C
  C --> E
  U --> E
  P --> E
```

Static HTML, CSS and JavaScript only. No framework, database, login or paid service. Saved work lives in `localStorage` on one browser. `photo-story.v11.mjs` is the bundled build of `photo-story.mjs` that the landing page loads (`node scripts/build-film.mjs`).

## Run and test

Node.js 20 or newer for the tests; any modern browser for the app.

```sh
npm test        # engine, workspace, operations and edge-case tests
npm run check   # syntax check of every script
python -m http.server 8080 --directory dist
```

Then open `http://localhost:8080` for the story or `http://localhost:8080/workspace.html` for the workspace.

## Reproducible validation

Run `npm test` with Node.js 20+. All 81 tests include 200 randomized scenarios, 600 more seeded scenarios that check the improvement pass never moves a locked load or lowers anyone's coverage, midnight windows, the travel-time estimate, totals by item, a random walk of 2,400 coordinator actions (commit, cancel, move, edit, remove, outage), conservation checks, deterministic output, outages, invalid input, edge cases (zero stock, every van offline, one request, very large numbers, ties in any input order), CSV read back with a parser, damaged saved data, committed-line preservation, and the two outage walkthroughs shown in the demo. They also cover the workspace logic: saved work, commit, delivery and undo, cancelling and moving a dispatch, load sheets, outage and restore, edits, removal with undo, and CSV.

| Seed metric | Urgency-aware | First come |
|---|---:|---:|
| Critical item units assigned | 126/128 (98.4%) | 36/128 (28.1%) |
| Total item units assigned | 139 | 160 |
| Cargo units used | 246/246 | 244/246 |

The urgency-aware policy improves critical coverage by 70.3 percentage points in this fictional scenario, but assigns fewer total item units. This is not a field-trial result.

## Scope and limitations

- Single-device, local-browser persistence: no account system, network synchronization or multi-user editing. Sharing one plan between people would need a server, which this project does not have.
- The scenario is fictional. There is no live partner data, no real personal records, no emergency dispatch and no external messages. "Confirm delivery" records what the coordinator clicks; it does not verify a delivery.
- Travel is arithmetic on minutes the coordinator enters. It is not route optimization, navigation or traffic modelling.
- The policy is deliberately inspectable and repeatable, rather than claiming a global optimization guarantee. The improvement pass is a single local search step, not a proven optimum. Actual urgency and eligibility require human verification.
- Each item type has its own totals. The single "units" figures add kits, packs and blankets together and are a rough size only. Cargo units are illustrative.
- A window is a daily time range and may cross midnight; a plan covers one operating period, not several dates. Submission times are compared as clock times within a day, so first come first served does not model orders that straddle midnight.
- Demo comparisons are scenario-bound and should not be presented as established performance or real-world impact.

## Project links

- Source repository: https://github.com/KnigguKniggu-droid/supplyrelay

This repository holds build v31. Every push to `main` that passes the tests publishes `dist/` to GitHub Pages.

- Live site (landing and story): https://kniggukniggu-droid.github.io/supplyrelay/
- Allocation workspace: https://kniggukniggu-droid.github.io/supplyrelay/workspace.html

## Assets and provenance

The crate and the three district renders are original generated illustrations of a fictional place, not photographs. The workspace preview is a capture of the app running on the sample data. Fonts are Bricolage Grotesque (headlines and figures) and Geist (body and controls), both SIL OFL 1.1, Latin subsets served from Google Fonts as static weights and hosted locally, and scrolling uses Lenis (MIT). Details and license files are in [`ASSET-PROVENANCE.md`](ASSET-PROVENANCE.md), `dist/fonts/` and `dist/vendor/`. No third-party template, image, video or branding is included.

## Contributing and reuse

No open-source license has been chosen yet, so all rights are reserved until one is added. Ask before reusing the code or the generated artwork in `dist/film/`.

Contributions are welcome in small, reviewable pieces. Keep the static architecture, run `npm run check` and `npm test` before opening a pull request, and check any change to the interface in a browser at about 1280 and 390 pixels wide. Please do not add real personal data to the sample scenario.

## AI usage disclosure

ChatGPT, Google Gemini and Claude assisted ideation and implementation during hackathon development. The working app uses a deterministic allocator; it does not need a generative-AI model, API key, or AI service in the runtime workflow.

## References

- United Way Worldwide, [2025 211 impact snapshot](https://www.unitedway.org/sites/default/files/2026-03/260310_MC_211%201%20Pager%20General-Accessible.pdf#page=1).
- United Way of Greater Houston, [2025–26 summary annual report](https://unitedwayhouston.org/wp-content/uploads/2022/10/UnitedWay_2026_Summary-Web-1.pdf#page=4).
- FEMA, [Volunteer and Donations Management Support Annex](https://www.fema.gov/sites/default/files/2020-07/fema_nrf_support-annex_volunteer.pdf#page=1).
- FEMA Emergency Management Institute, [The Role of Voluntary Organizations in Emergency Management](https://training.fema.gov/emiweb/is/is288a/is0288a_course-materials_07062021.pdf#page=24).
- [TechArenaX challenge website](https://techarenaxvcc.vercel.app/) and [Devpost official rules](https://techarenax-vcc-s01.devpost.com/rules).

No affiliation or endorsement by United Way, FEMA, or any real relief organization is implied.

## Photorealistic presentation
The landing uses Lenis 1.3.30 and a continuous camera over the original crate concept image and three reference-guided, transparent architectural renders. Scrolling separates the districts and moves toward the depot, community hub and receiving neighborhood. Mouse movement, drag and accessible tilt buttons provide a subtle photographic depth effect. This is an image-based illustration, not reconstructed 3D geometry or photogrammetry. Pause motion provides a static sequence. Open the separate allocation workspace for the operational application.
