# Dahej Complex, Bharuch: operational plant map audit and plan

Date: 9 November 2026. Scope: repository audit and proposed implementation; no live SAP requests, workflow changes or deployment performed. Existing documentation was treated as background and key findings checked against source. This is a software/data audit, not a site safety certification.

## Outcome

Extend the existing plant explorer into a glassmorphism operations workspace. Link actual permits, maintenance orders, notifications and gas-test records to verified functional locations. Reuse the existing 3D geometry and 2D fallback. Start with the mapped GFL A area; do not label it complete coverage of the Dahej Complex until the plant master and drawings establish that coverage.

## Current implementation audit

| Area | Verified finding | Consequence |
| --- | --- | --- |
| Map foundation | `drawingLocations.json` contains 87 locations; `plantWorld.json` contains 219 structures/areas. Source is drawing D1376, Block diagram of GFL A. | Useful existing base; no need to rebuild from scratch. Points are drawing anchors, not surveyed equipment coordinates. |
| Explorer | `PlantDrawingWorkspace.tsx` supports 3D/2D, location search, category filters, zoom, fit, top view, fullscreen and tours. | Retain controls and add operational overlays. |
| Simulation | `permitActivity.ts` defines six fixed demonstration scenes. Workspace explicitly labels them illustrative, not live permit status. Legacy `simulatedPermits.ts` also contains static example records. | Demonstrations must stay separate from SAP-backed operations. No live inference from animated crews. |
| Reference selection | `permitWorkLookup.api.ts` maps selected order/notification into `Aufnr`/`Qmnum`, `Werks`, `Tplnr`, `Equnr`, `AreaLoc`, job description and work center. | Existing reference selection can supply most of the linking inputs. |
| Location binding | Drawing locations use D1376 IDs and names; inspected map code has no SAP functional-location resolver. | A verified mapping registry is the primary missing dependency. |
| Work lookup filters | Existing lookup can retry with a source-only filter, dropping date/category constraints. | Do not reuse this fallback for strict Today/7-day map results. Show errors or incomplete results explicitly. |
| Permit reads | `sitePermitApi.list` reads PermitInfo with plant/status/type filters and paging, but no date-range argument. Summary reads up to 2,000 records. | Add date overlap filtering and complete pagination/count reconciliation for map totals. |
| Status semantics | Types and filters contain ACTV, APPR, ACCP, ISSU/ISSD, CLOS/CLSD and other variants; some current filters group cancellation with closure. | Establish a canonical display adapter against actual SAP status/action semantics. Keep cancelled distinct from completed. |
| Gas evidence | GasTestRecord includes permit number, sequence, time, location, sample level, readings, tester, meter and signature. Detailed permit reads enrich gas evidence. | Can support measured values, history and retest freshness. These records are not a continuous sensor feed. |
| Gas policy | `DEFAULT_GAS_THRESHOLDS` is undefined because source limits conflict; legacy evaluation helpers still contain fixed thresholds and clearance wording. | Do not copy legacy clearance labels into the map. Require the approved policy for evaluation; otherwise show values and “Policy unavailable.” |

Current process represented in the code: choose a confirmed SAP reference; populate work/location data; complete permit planning, hazards and prerequisites; create the permit; perform required isolation/gas and approval workflows; acceptance and area release; execution and closure. Exact transition aliases and available closure evidence must be confirmed from SAP before a lifecycle indicator is shipped. Approval alone must not be rendered as work in progress.

## Proposed screen

```text
DAHEJ COMPLEX · BHARUCH        Today | Last 7 days | Custom   Updated / Refresh
Plant / Functional location / Status / Permit type / Gas state / Search
Active work   Pending clearance   Gas retest due   Closed   Unmapped
┌──────────────────┬───────────────────────────────────┬─────────────────────┐
│ Location tree    │ 3D world / 2D drawing             │ Selected location   │
│ Plant > Unit >   │ Clustered permit markers          │ Permit list         │
│ Functional loc.  │ Count + status + gas alert badge  │ Order / notification│
│ Search and      │ Orbit / pan / zoom / top / fit    │ Workflow and gas    │
│ unmapped list   │ Legend and freshness indicator    │ Full permit details │
└──────────────────┴───────────────────────────────────┴─────────────────────┘
```

Use translucent dark panels, restrained backdrop blur, fine light borders and cyan selection accents. Keep text and gas readings high contrast. On small screens, move filters and details into drawers. Provide keyboard selection and a list equivalent to every map marker. Respect reduced motion; blur and 3D quality should reduce on slower devices.

## Matching and data rules

1. Create a versioned registry keyed by SAP client/site + plant code + functional location. Store drawing ID, location ID, optional equipment anchor, mapping precision, source and review date. Do not guess the Dahej plant code from its display name.
2. Match exact verified functional location first; allow explicitly mapped equipment positions and reviewed parent-location mappings. Identify parent mappings as approximate area placement. Preserve SAP leading zeroes.
3. Use location names/AreaLoc only to suggest mappings for review. Ambiguous, missing or outside-drawing locations remain in a visible Unmapped list; never assign the nearest building automatically.
4. Bind a permit to its order/notification by explicit IDs and source, scoped to the correct SAP environment. Multiple permits may share one reference. Orders/notifications without permits are a separate optional planning layer.
5. Map-based creation opens the existing reference-selection wizard scoped to the chosen location. A selected SAP reference remains authoritative; mismatches must be surfaced before submission. After confirmed creation, refresh the marker and its detail list.
6. Read PermitInfo for map summaries, fetch detailed permit children on selection, and obtain latest gas evidence efficiently through supported batch/summary reads. Confirm available service capabilities before choosing an endpoint. Do not make one full-detail call per marker.
7. Preserve existing access controls. Show authorized permit details, not unrestricted crew/contact data. Use existing workflow screens for actions.

## Dates, statuses and marker behavior

- Default Today in Asia/Kolkata, recalculated at local midnight. On this audit date that is 9 November 2026.
- Last 7 days means today plus the preceding six calendar dates (3–9 November 2026 for this audit). Custom range uses the same inclusive calendar-day interpretation.
- Default permit date basis is validity overlapping the selected window, including overnight work. Offer a clearly labeled Created date alternative. Missing/invalid dates appear in a separate data-quality count.
- Past date filters initially show matching permits with their current recorded status. Do not imply historical replay; a true as-of timeline requires complete status and gas event history.
- Use ACTV only as the initial candidate for In progress; verify backend semantics before implementation. Show approval, acceptance and release as distinct stages. Unknown statuses retain their raw code and an Unknown label.
- Use a gentle pulse for active work, amber for waiting stages, an alert badge for overdue gas evidence, a steady completed marker for verified closure, and separate suspended/cancelled states. Include icons and text, not color alone.
- Cluster overlapping permits into count markers. Selecting a cluster opens all matching permits. Gas alerts must remain visible even when the location has other normal permits.
- Do not equate validity expiration with completion or calculate physical work completion from elapsed time. Show a workflow milestone bar; actual work percentage requires an explicit source field.

## Gas-test panel

Show O2 (%), LEL (% LEL), H2S (ppm), CO (ppm), and any additional gas with its own unit. Each gauge must display the measured number and scale; oxygen needs a range band, while other gases can use approved-limit markers. Values beyond the scale remain numerically visible.

Keep three concepts separate: measurement value, evidence freshness, and workflow clearance. States include Not required, No test, Updated, Retest due, Incomplete evidence, Policy unavailable and Read failed. Never convert a missing value to zero or fabricate a normal oxygen reading.

Show test time in IST, test location, sample level, tester/signature, meter evidence, next retest due, and history. Calculate freshness from the applicable completed test and configured interval, respecting required sample levels; a single newest row may not represent a complete test. Display a separate time-to-retest bar, not a “safety percentage.” Resolve approved site limits, required samples and evidence rules before assigning pass/fail. SAP workflow clearance remains authoritative.

## Delivery sequence

1. **Verify the data contract:** Dahej plant codes and hierarchy, functional-location master, drawing coverage, status semantics, gas policy, permission scope and supported reads. Produce a mapping coverage report with verified, approximate, ambiguous and unmapped counts.
2. **Implement the data layer:** canonical status/date adapters, strict range queries, complete pagination, location matching and latest gas summary. Reuse the existing API client and authentication. Expose loading, partial, stale, empty and error states separately.
3. **Build the operational UI:** glass panels, location hierarchy, Today/7-day/custom filters, counters, clustered markers and detailed permit drawer. Keep both 2D and 3D views driven by the same records.
4. **Connect workflow navigation and refresh:** open full permit and gas-test screens; scoped create-permit flow; refresh after successful updates. Start with configurable polling (proposed 60 seconds while visible), show last successful sync and stop polling when hidden. An API failure preserves timestamped stale data rather than displaying zero permits.
5. **Validate with representative SAP data:** match coverage, midnight/overnight dates, more than one result page, multiple permits at one point, status aliases, missing/overdue gas readings, required sample sets, refresh failures, access restrictions, keyboard/reduced-motion behavior and 2D fallback. Verify read-only integration before enabling creation navigation.

Acceptance: marker counts reconcile with the authorized filtered list; unmatched permits remain visible; no fabricated readings/statuses; Today and 7-day filters never silently widen; every marker opens its correct permit and reference; gas freshness and clearance are distinct; new records appear only after confirmed saves; both views preserve filtering and selection.

## Inputs still requiring verification

- SAP Dahej plant codes and complete functional-location hierarchy with approved map bindings.
- Additional drawings if Dahej scope extends beyond the current GFL A sheet.
- Approved gas limits, sample requirements and retest rules, plus canonical status/closure semantics.
- Live read verification for paging, timestamp interpretation, available gas summaries and role-based visibility.

Only this planning document was added. No application behavior was changed and no tests were run for this documentation-only task.
