# Information needed to finish the Dahej operations map

The initial implementation is present. Live placement is deliberately empty until verified bindings are supplied.

## Please provide

1. **SAP site identity:** SAP client and Dahej plant code(s), with plant/unit names.
2. **Location mapping:** for each functional-location code, identify its drawing location from the directory below. Include equipment codes/coordinates only if finer placement is available. Names alone will not be automatically matched.
3. **Gas policy:** approved gas limits and units, required sample levels, retest interval rules, and how SAP records completed test sets and clearance. Until supplied, the UI shows measured values and sample freshness, not safety percentages/pass-fail.
4. **Workflow meanings:** confirm active-work, issued, closed, cancelled and rejected SAP status codes. Provide a representative permit for each, including whether completed work and closed permits are distinct.
5. **Coverage:** additional drawings for Dahej units outside GFL A, if needed.
6. **Personnel meaning:** confirm PersonsQty is the quantity to display. Current avatars sum recorded permit quantities; the same person may occur in multiple permits. Unique people/live attendance needs worker IDs and an attendance source.

Example binding format (replace every placeholder; this example is not installed):

```json
{
  "client": "YOUR_SAP_CLIENT",
  "plant": "YOUR_PLANT_CODE",
  "functionalLocation": "EXACT_SAP_FUNCTIONAL_LOCATION",
  "locationId": "ID_FROM_DIRECTORY_BELOW"
}
```

The registry is `src/features/map/locationBindings.json`. Keep identifiers as strings to preserve leading zeroes.

## Current delivery and limits

Implemented: glass operations panel; strict validity-overlap Today/7-day/custom dates in IST; paged SAP permit reads; status and text filtering; selected/unmapped views; full permit data; gas sample readings and retest-time bar; refresh/error/stale indicators; recorded-personnel avatar badges in 2D and 3D, active-state pulsing and reduced-motion support. Illustrative crew animations start hidden.

Pending: verified bindings and full-complex coverage; live SAP and visual interaction validation; approved gas threshold gauges and map-wide gas summaries/alerts; canonical workflow milestone progress and creation navigation. The current history filter shows current recorded status for permits whose validity overlaps the range, not historical replay. No deployment was performed.

## Drawing location directory

| Drawing ID | Location | Category |
| --- | --- | --- |
| D1376-313 | D-PTFE Plant | Production |
| D1376-263 | A-PTFE | Production |
| D1376-103 | PTFE Plant | Production |
| D1376-102 | PTPTFE Plant | Production |
| D1376-104 | PTFE Warehouse | Storage |
| D1376-97 | TFE Monomer Plant I | Production |
| D1376-105 | TFE Monomer Plant II | Production |
| D1376-282 | TFE-3 Plant | Production |
| D1376-235 | TFE Vent Recovery | Production |
| D1376-323 | R-125 Plant | Production |
| D1376-324 | R-125 Storage | Storage |
| D1376-236 | FKM | Production |
| D1376-354 | PVDF Plant | Production |
| D1376-237 | S & A | Production |
| D1376-277 | VDF Plant | Production |
| D1376-275 | VDF Storage Tank | Storage |
| D1376-276 | R-142B Storage Tank | Storage |
| D1376-289 | R-225 Plant | Production |
| D1376-290 | R-225 Storage | Storage |
| D1376-126 | CA Plant | Production |
| D1376-312 | Brine Area | Production |
| D1376-362 | CaCl2-1 Plant | Production |
| D1376-239 | CaCl2-2 Plant | Production |
| D1376-358 | CaCl2 Granules | Production |
| D1376-166 | AHF Plant | Production |
| D1376-180 | AHF Ref. Plant | Production |
| D1376-172 | HCFC Plant Reaction Section | Production |
| D1376-185 | Scrubbing & Drying Section | Production |
| D1376-349 | Fluoro Intermediate Plant | Production |
| D1376-31 | PTPFA Plant | Production |
| D1376-37 | Semicon Plant | Production |
| D1376-39 | HGN Plant | Production |
| D1376-93 | Admin | Services |
| D1376-387 | New Admin & Canteen | Services |
| D1376-92 | R & D Center | Services |
| D1376-429 | Engineering Store | Storage |
| D1376-425 | Central Workshop | Services |
| D1376-158 | CPP Office | Services |
| D1376-159 | Control Room | Services |
| D1376-335 | QC Lab & Control Room - A&H | Services |
| D1376-322 | DI Water Utility Section | Utilities |
| D1376-54 | D.I. Water Plant | Utilities |
| D1376-319 | Common Utility | Utilities |
| D1376-414 | New Utility Block | Utilities |
| D1376-286 | Utility Augmentation | Utilities |
| D1376-315 | Utility Section Near TFE-2 | Utilities |
| D1376-296 | Water Treatment Plant | Utilities |
| D1376-67 | Nitrogen Plant | Utilities |
| D1376-78 | H2 Bottling Plant | Production |
| D1376-306 | H2 Boiler | Utilities |
| D1376-291 | Gas Based Power Plant & Expansion | Utilities |
| D1376-317 | Sub-station Near CPP | Utilities |
| D1376-181 | AFT Utility I | Utilities |
| D1376-77 | ETP | Utilities |
| D1376-311 | New ETP | Utilities |
| D1376-389 | ETP 552 KLD | Utilities |
| D1376-288 | Sludge Lagoon | Utilities |
| D1376-285 | Guard Pond | Utilities |
| D1376-226 | Pond - West | Utilities |
| D1376-116 | Flaker Plant | Production |
| D1376-138 | Caustic Storage Tanks | Storage |
| D1376-140 | Chlorine Bottling Store | Storage |
| D1376-59 | 15-CMS Tank Area | Storage |
| D1376-175 | HCL / PW Tankfarm | Storage |
| D1376-169 | H2SO4 / Oleum Tankfarm | Storage |
| D1376-87 | Methanol Tank | Storage |
| D1376-295 | CMS Drum Filling Storage | Storage |
| D1376-70 | Monomer Storage Area | Storage |
| D1376-184 | AHF Day Storage Tank | Storage |
| D1376-178 | AHF Recycle Acid Tank | Storage |
| D1376-375 | Coal Yard | Storage |
| D1376-413 | Lime Stone Yard | Storage |
| D1376-302 | Existing Fluorspar Storage | Storage |
| D1376-299 | Tank Farm Near New CaCl2 Plant | Storage |
| D1376-405 | Contractor Yard | Services |
| D1376-388 | Salt Storage - West | Storage |
| D1376-392 | Salt Storage - Central | Storage |
| D1376-393 | Salt Storage - East | Storage |
| D1376-435 | Fire Water Reservoir | Utilities |
| D1376-359 | GSPL Gas Station - North | Utilities |
| D1376-373 | GSPL Gas Station - South | Utilities |
| D1376-436 | Material Gate Entry | Access |
| D1376-438 | Material Gate Exit | Access |
| D1376-441 | Main Gate Entry | Access |
| D1376-442 | Labour Gate | Access |
| D1376-444 | Main Gate Entry & Exit - South | Access |
| D1376-416 | Salt Truck Entry | Access |

## Testing before mappings are supplied

Open the plant map and select **Try demo · Test mapped permits** in Permit operations. This explicitly switches to synthetic local records; it does not load or write SAP permits while enabled. A DEMO label remains on the map when the panel is collapsed.

- Today: 6 permits, 4 mapped locations, 1 intentionally unmapped permit. D-PTFE has two active permits with 7 + 3 = 10 people; A-PTFE has 4 awaiting gas testing; PTFE has 2; PTPTFE has a closed permit with 3 recorded personnel.
- DEMO-01: latest sample within the retest interval. DEMO-02: retest due. Values are synthetic, not real measurements or clearance.
- Last 7 days: 7 permits, adding a closed permit from three days ago.
- Custom range including nine days ago: 8 permits.
- Click a badge or permit to focus the location. Use All matching permits to return from Selected location scope. Test both 2D and 3D.
- Exit demo returns to SAP and removes sample markers. Live permits still need verified bindings.

## Area status update

The map now shows closed-permit counts (Done), pending gas tests, overdue retests, updated samples and unknown evidence. Clicking a location lists the originating permit and order/notification. Gas results are read in scoped groups with pagination; read failures do not become pending or updated results. Refresh is once a minute while visible. Retest intervals come from each permit, rather than replacing SAP's policy with a global two-hour interval.

The demo now contains 6 permits today, 7 over seven days, and 8 when nine days ago is included. PTPTFE has a completed permit; A-PTFE has a pending test; D-PTFE has updated and overdue samples using a two-hour interval. Select Simulate gas update to record a new synthetic sample for DEMO-02 and restart its countdown. Automatic refresh does not manufacture new sample timestamps. White glass panels have increased transparency, with opaque fallback for reduced-transparency preferences.
