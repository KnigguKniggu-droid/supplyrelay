# SupplyRelay

**Turn community donations into accountable, feasible deliveries.**

TechArenaX Vibe Coding Challenge — Season 01  
Theme: **Connect Communities** · Category: **Community Support & Collaboration**

SupplyRelay is a working browser-based prototype for neighborhood mutual-aid groups, food-distribution volunteers, and small community organizations. It helps a coordinator make a distribution plan when several requests compete for limited supplies and transport.

**Try it in about a minute:** open the [allocation workspace](https://kniggukniggu-droid.github.io/supplyrelay/workspace.html) and follow the five steps in the guide at the top of the page. The [landing page](https://kniggukniggu-droid.github.io/supplyrelay/) shows the same scenario as a short scroll story. All data is fictional and nothing leaves your browser.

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
- Preserves the current demo state locally on one browser/device.

## Technical approach

The allocator is a deterministic constraint-aware policy, not a machine-learning model. It considers compatible categories and feasible zone, time, and transport combinations before assigning available item units within cargo capacity. It does not silently invent inventory or transport. Urgency-aware ordering prioritizes higher-priority requests; the baseline prioritizes arrival order. Outputs can differ, but neither comparison is a guarantee of globally optimal allocation or fairness.

The recompute workflow treats committed allocations as locked, subtracts their quantities from the remaining planning resources, and reruns the policy for the rest. The app is designed as decision support: a human coordinator still has to verify actual availability, safe transportation, suitability, and delivery.

## Project links

- Source repository: https://github.com/KnigguKniggu-droid/supplyrelay

This repository holds build v27. Every push to `main` that passes the tests publishes `dist/` to GitHub Pages.

- Live site (landing and story): https://kniggukniggu-droid.github.io/supplyrelay/
- Allocation workspace: https://kniggukniggu-droid.github.io/supplyrelay/workspace.html

## Running and demonstrating

Open the deployed app in a modern browser. For a local preview, from the project directory:

```sh
python -m http.server 8080 --directory dist
```

Then go to `http://localhost:8080` for the story or `http://localhost:8080/workspace.html` for the direct app.

1. Open the workspace and read the seeded fictional stock, requests and vehicles on the Distribution plan page.
2. Switch between **Urgency first** and **First come first served** and compare critical demand covered.
3. Read **Still waiting** and open **see why** for the requests that did not get everything.
4. Press **Review & dispatch** to lock the plan, then **Simulate van outage**.
5. Confirm that locked lines stay as they were, then use **Move load** or **Cancel dispatch** if a load is stranded on the offline van.

**All demonstration records are fictional.** Cargo units are synthetic category-specific units, not individual households, meals, medical doses, weight estimates, or lives changed.

## Reproducible validation

Run `npm test` with Node.js 20+. All 55 tests include 200 randomized scenarios, a random walk of 2,400 coordinator actions (commit, cancel, move, edit, remove, outage), conservation checks, deterministic output, outages, invalid input, edge cases (zero stock, every van offline, one request, very large numbers, ties in any input order), CSV read back with a parser, damaged saved data, committed-line preservation, and the two outage walkthroughs shown in the demo. They also cover the workspace logic: saved work, commit, delivery and undo, cancelling and moving a dispatch, load sheets, outage and restore, edits, removal with undo, and CSV.

| Seed metric | Urgency-aware | First come |
|---|---:|---:|
| Critical item units assigned | 126/128 (98.4%) | 36/128 (28.1%) |
| Total item units assigned | 139 | 160 |
| Cargo units used | 246/246 | 244/246 |

The urgency-aware policy improves critical coverage by 70.3 percentage points in this fictional scenario, but assigns fewer total item units. This is not a field-trial result.

## Scope and limitations

- Single-device, local-browser persistence: no account system, network synchronization, real-time provider integrations, or multi-user messaging.
- No real personal records, emergency dispatch, navigation, or guaranteed delivery. This is a small-group coordination prototype, not an official response system.
- The policy is deliberately inspectable and repeatable, rather than claiming a global optimization guarantee. Actual urgency and eligibility require human verification.
- Demo comparisons are scenario-bound and should not be presented as established performance or real-world impact.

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

