---
title: The weekly table and the interactive weekly tile show week totals, and a week total adds all seven entries
author: Claude (ticket #274, with Ryan's choice and his go of 2026-12-07)
status: done      # ticket #274; deployed 2026-12-07 05:03 UTC on Ryan's go (deploy 0Afj20000008qXhCAI, check-only 0Afj20000008qMPCAY), read back, checked against SOQL
done: 2026-12-07
created: 2026-12-27
intent: Ryan, 2026-12-07, from GLOW's review - Monthly Max on D1 agrees with the weeks beside it
---

# Plan: week totals on D1 and the interactive dashboard

Ticket #274 (epic #68). GLOW's review (November 6 and December 4) said that on D1 "Glow Club
Attendance" the Monthly Max figures did not fit the weekly numbers beside them. On 2026-12-07 Ryan
chose to fix the existing reports and gave his go for the three changes below. Decision: DECISIONS
2026-12-07. Procedure: RUNBOOK "Monthly Report dashboards in Salesforce" and "Interactive dashboard
in Salesforce". Written 2026-12-27, after the rollout, from the ticket's record.

## Context

- The Monthly Report form collects seven entries a week, (i) to (vii), for each of five weeks. There
  is no (viii).
- The weekly columns showed `Week_1__c` to `Week_5__c`, only each week's first entry, (i).
- Monthly Max (`Monthly_Total__c`) is the largest of the five week totals (`Week_N_Total__c`, N = 1 to
  5), not a sum of weeks. A week total adds the week's entries first, so Monthly Max could be larger
  than every week shown beside it.
- One partner, September 2026: first entries 60, 80, 80, 80 and 20; week totals 60, 120, 100, 100 and
  20; Monthly Max 120.
- The week totals themselves left out entries (vi) and (vii).
- Work folder (owner only, never committed): `data/sf_weekly_totals_2026-12-07/`, with `before/` (the
  rollback retrieve), `build/` (made from it) and `after/` (the read-back).

## Design

One deploy of 8 components: the report, D1, the five formula fields and one Apex class.

1. **Display.** In the report GLOW Club Each Week (`00ORP000005ufOz2AI`, item 4) and in D1's table
   (`01ZRP000006iWqL2AU`) the five week columns become `Week_1_Total__c` to `Week_5_Total__c`. Nothing
   else in the two files changes.
2. **Totals.** #274 adds `Week_N_attended_vi__c` and `Week_N_attended_vii__c` to each of the five
   formulas. `Week_N_Total__c` then adds all seven entries of the week, (i) to (vii), a blank as zero.
   Every report that sums Monthly Max moves with it.
3. **Interactive dashboard.** `GlowTilesController.getWeeklyAttendanceTotals` reads and adds the week
   totals in place of the first entries. The LWC `glowTileWeeklyAttendance` is unchanged; its monthly
   bars read `Monthly_Total__c` already.

Not changed: `Monthly_Total__c` and the old field `Week_Max__c`.

## Rollout

VPN off, in the main session, 2026-12-07.

1. Retrieve live into `before/`: the 8 components, and `Monthly_Total__c`, `GlowTilesControllerTest`
   and the LWC, to compare. The report and D1 equal #270's read-back byte for byte.
2. Field access: every profile in use that reads `Week_N__c` reads the week totals too.
3. Build the 8 from `before/`; check-only `0Afj20000008qMPCAY` with `GlowTilesControllerTest`: 8/8,
   337 of the 361 lines of `GlowTilesController` covered.
4. Copy the report as it was into Decommissioned: `00Oj2000000L7BNEA0`, tagged `#274`. The API refused
   to copy D1 (HTTP 400), as for #73 and #196: it is dynamic, and the org is at its limit of 5 dynamic
   dashboards.
5. Deploy from `build/` on Ryan's go.
6. Retrieve into `after/` and compare; run SOQL beside the reports; refresh D1.

## Rollback

DECISIONS 2026-10-16, each write on Ryan's go after a check-only, VPN off.

- It stands on its own: on GLOW Club Each Week (`00ORP000005ufOz2AI`) #274 changed the columns, and
  #209, #267 and #270 changed the filters. Only when all four are undone there, the order is #274
  first, then #270, then #267, then #209.
- Each of the three changes can be undone alone, by a deploy from a fresh retrieve with only #274's
  lines put back:
  - the columns: `Week_1__c` to `Week_5__c` in the report and in D1's table, both in one deploy: the
    table names the report's columns, so with only one of the two put back the check-only would pass
    and the refresh could fail;
  - the formulas: the five `Week_N_Total__c` without `Week_N_attended_vi__c` and
    `Week_N_attended_vii__c`; Monthly Max then drops in every report that sums it, by the amounts in
    the Result and by what later reports add;
  - the weekly tile: `Week_1__c` to `Week_5__c` in `getWeeklyAttendanceTotals`, the check-only and the
    deploy with `GlowTilesControllerTest`.
- Each component is deployed by name with `-m`, never the whole folder: `before/` also holds
  components #274 did not change. The names are in RUNBOOK "Monthly Report dashboards in
  Salesforce", Rollback of #274.
- D1 has no copy, so its rollback is `data/sf_weekly_totals_2026-12-07/before/`: it shows the lines to
  put back, and is deployed as it is only while a fresh retrieve of D1 equals `after/`.
- The report's copy in Decommissioned (`00Oj2000000L7BNEA0`) is the record of what it was, not the
  restore.
- Then retrieve again, compare, and refresh D1.
- Never from an older build or retrieve. Nothing is deleted.

## Result

Deployed 2026-12-07 on Ryan's go; counts only.

- Deploy `0Afj20000008qXhCAI`: 8/8 Succeeded, 1 test run, 0 errors, 05:03:22 UTC.
- Read back: `after/` equals `build/` for the 8 changed components and `before/` for the rest. A fresh
  retrieve on 2026-12-27 equals `after/` in every file.
- Monthly Max summed, as expected before the deploy:

| Year | Before | After | Added |
|---|---|---|---|
| 2026 | 51,800 | 52,694 | 894 (18 reports, 9 partners) |
| 2025 | 65,378 | 66,352 | 974 |

- Overall Attendance by Month showed 52,694, equal to SOQL with the report's filters.
- GLOW Club Each Week: Monthly Max equals the largest week in 420 of 421 rows (a row is a partner's
  month). The exception was a partner with two Monthly Reports dated August 2026: the row summed their
  two Monthly Max to 554, and its largest week was 501. One of the two is now dated July (seen
  2026-12-27).
- The Jotform Attendance dashboard did not move: the change added nothing in 2026 for the three
  partners whose Monthly Max is copied into attendance.
- D1 refreshed.
- **Not checked:** the interactive dashboard's weekly tile was not opened in a browser. Only the
  deploy and its Apex test passed, and that test asserts nothing.
