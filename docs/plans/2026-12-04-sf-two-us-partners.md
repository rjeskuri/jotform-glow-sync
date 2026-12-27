---
title: Angelo Patri and Holbrook count on eight Monthly reports with no end date
author: Claude (ticket #270, with Ryan's request of 2026-11-30, his wider scope and his go of 2026-12-04)
status: done      # ticket #270; deployed 2026-12-04 05:25 UTC on Ryan's go (deploy 0AfRP000002lhmj0AA, check-only 0AfRP000002lhjV0AQ), read back, checked against SOQL
done: 2026-12-04
created: 2026-12-27
intent: Ryan, 2026-11-30 - the monthly dashboards show the U.S partners still reporting through December and beyond
---

# Plan: two U.S partners with no end date on the totals and summit reports

Ticket #270 (epic #68). Ryan, 2026-11-30: Angelo Patri School and Holbrook Unified School District
are the U.S partners still reporting, so the monthly dashboards should show them through December
and beyond. He chose #267's six totals reports only, and no end date. On 2026-12-04, when GLOW
asked for the U.S partners on the summits part of D2 too, he added its two summit reports: one
build of eight. This amends #209 ([plan](2026-11-05-sf-us-partners.md)) and #267
([plan](2026-11-25-sf-us-monthly-totals.md)) for those eight reports. Decision: DECISIONS
2026-12-04. Procedure: RUNBOOK "Monthly Report dashboards in Salesforce". Written 2026-12-27, after
the rollout, from the ticket's record.

## Context

- **The rule on the eight reports:** Angelo Patri School and Holbrook Unified School District count
  in every month, with no end date. The other four U.S partners, Detroit Public Schools, Ewa Makai
  Middle School, Farmington Municipal School District and HOLA, count through October 2026
  (`Period__c` before 2026-11-01), as #267 set for all six.
- **The eight reports of #270:** Overall Attendance by Month, Participation by Month and Partner and
  GLOW Club Each Week (D1); Club Observations by Month and Partner (D3); Number of mentors trained
  about module and Number of training sessions led (D4); Local and Regional Summits By Month 2 and
  Summit Types Completed (D2). Ids and filter logic: the Result's table.
- **The two, 2026** (2026-11-30, counts only): Angelo Patri filed one Monthly Report a month for
  January-July, September and October, Holbrook for January-March and May-October. None of the six
  partners had a report dated 2026-11-01 or later, on 2026-11-30 or on 2026-12-04.
- **The Jotform side does not change:** neither has an attendance batch since 2026-09-01 (the U.S
  form was disabled on 2026-10-06).
- **Before #270** the six totals reports had #267's filter over all six partners, and the two
  summit reports the full #209 exclusion with no `booleanFilter`.
- **Unchanged:** the 13 other Dhis2 reports on D1-D5 and item 19, which still name all six; item 6;
  the three not-submitted lists; the Jotform Attendance dashboard's Partner filter; D1-D5
  themselves; the interactive dashboard.
- Work folder (owner only, never committed): `data/sf_us_monthly_2026-11-30/`, with `before/` (the
  rollback retrieve of 2026-12-04; the one of 2026-11-30 kept as `before_1130/`), `build/` and its
  `make_build.py`, `after/`, `copies/ledger.csv` and `evidence/`.

## Build

- In each of the eight the locked #209 item `DHIS2__c$Account__c notEqual` drops Angelo Patri School
  and Holbrook Unified School District and names Detroit Public Schools, Ewa Makai Middle School,
  Farmington Municipal School District and HOLA.
- The six totals reports change in that one line: the `booleanFilter` and the locked
  `DHIS2__c$Period__c lessThan 11/1/2026` item stay as #267 built them.
- The two summit reports also gain that Period item, as their last criteria item, and a
  `booleanFilter` that ORs it with the #209 item.
- Each of the eight then equals SOQL with
  `AND (Account__r.Name NOT IN (<the four>) OR Period__c < 2026-11-01)` in its `WHERE`.

## Rollout

VPN off, in the main session; each write on Ryan's go.

1. The prep of 2026-11-30, 04:29-04:40 UTC, read-only, for the six totals reports: retrieve live the
   32 components (26 reports and 6 dashboards, #267's set) into `before/`, equal byte for byte to
   #267's read-back; build; check-only `0AfRP000002lDdN0AU`, 6/6 Succeeded. Ryan's go for the six
   came the same day; they were not deployed on their own.
2. Ryan, 2026-12-04: the wider scope, eight reports in one build, one check-only and one deploy.
3. The prep of 2026-12-04, 04:45-05:00 UTC, read-only: a fresh retrieve of the 32 into `before/`,
   equal to the one of 2026-11-30 byte for byte; build the eight from it; check-only (`--dry-run`)
   `0AfRP000002lhjV0AQ`, 8/8 Succeeded (04:57 UTC).
4. Ryan's go on that preview, 2026-12-04.
5. Copies into Decommissioned (`00lRP000007iOiXYAU`) before anything changes, once per report, each
   read back:
   `python3 tools/sf_report_folders.py copy --vpn-off --dir data/sf_us_monthly_2026-11-30/copies --kind report --id <id> --tag "#270" --apply`
6. Deploy from `build/`: `0AfRP000002lhmj0AA`, 8/8 Succeeded, 05:25:35 UTC.
7. Read back: the 32 retrieved into `after/`, compared with `build/` for the eight and with
   `before/` for the other 24.
8. Run the reports through the Analytics API beside SOQL, and refresh D2 (PUT, then its status).

## Rollback

DECISIONS 2026-10-16, each write on Ryan's go after a check-only, VPN off.

- The order is #270 first, then #267, then #209: each one edits the filter the one before it left.
- The eight reports are restored by a deploy from a fresh retrieve with the two names put back in
  the `DHIS2__c$Account__c` item, or from #270's own `data/sf_us_monthly_2026-11-30/before/` only
  while a fresh retrieve of the report equals `after/`.
- The two summit reports also have the `booleanFilter` and the Period item removed, as they had
  neither before #270; the six totals reports keep both, which are #267's.
- GLOW Club Each Week (`00ORP000005ufOz2AI`) only from a fresh retrieve: #274 changed its week
  columns on 2026-12-07 (deploy `0Afj20000008qXhCAI`), and #270's `before/` would undo that too.
- Each report is deployed by name with `-m`, never the whole folder: #270's `before/` also holds
  D1-D5, the Jotform Attendance dashboard and the 18 other reports, which a whole-folder deploy
  would put back too, unseen by the reports' `after/` compare, and #274 changed D1's weekly table
  (`01ZRP000006iWqL2AU`) too.
- The copies in Decommissioned (tagged `#270`) are the record of what the reports were, not the
  restore.
- Never from an older build or retrieve. Nothing is deleted.

## Result

Deployed 2026-12-04 on Ryan's go; counts only.

- Deploy `0AfRP000002lhmj0AA`: 8/8 Succeeded, 05:25:35 UTC (check-only `0AfRP000002lhjV0AQ`, 8/8).
- Read back: in `after/` the eight reports equal `build/` and the other 24 components equal
  `before/`, byte for byte.
- Local and Regional Summits By Month 2 (item 8): 388 → 420 answers, equal to SOQL. The 32 added are
  the six U.S partners' Monthly Reports of 2026 with a summit answer: IDG 1, Other 1, Ways We GLOW 1
  and "No summit(s) were done" 29.
- Summit Types Completed: 78 → 81, equal to SOQL (IDG 33, Other 33, Local Advocacy 10, Ways We GLOW
  5).
- The six totals reports read as they did under #267, as no U.S report is dated 2026-11-01 or later
  yet: Overall Attendance by Month 51,068 over 481 reports, equal to SOQL under #270's rule.
- That a later report of the two would count, and one of the four would not, was shown by SOQL on
  2026-11-30 with the cutoff moved back to 2026-06-01 as a stand-in: #270's filter counts the June
  2026 reports of the two partners (Monthly Max 16 in all) and not those of the other four (24 in
  all); #267's filter counts none.
- D2 (`01ZRP000006jU9o2AE`) refreshed, 6/6 components idle. D1, D3 and D4 hold no figure that
  changed.
- Read again 2026-12-27: the eight reports are as deployed, but for #274's later change to GLOW Club
  Each Week (Rollback, above).
- First effect seen 2026-12-27: Overall Attendance by Month shows 5,731 for November 2026, equal to
  SOQL by #270's rule, with Angelo Patri's November report counted; the full year on the report
  that day was 56,791, equal to the same SOQL month by month.

The eight reports (source → copy in Decommissioned) and the filter logic deployed by #270:

| Source | Report | Filter logic | Copy |
|---|---|---|---|
| `00ORP000009p0FJ2AY` | Overall Attendance by Month (D1) | `1 AND 2 AND (3 OR 5) AND 4` | `00ORP000009wJI12AM` |
| `00ORP000005rSbB2AU` | Participation by Month and Partner (D1, item 3) | `1 AND 2 AND (3 OR 5) AND 4` | `00ORP000009wJJd2AM` |
| `00ORP000005ufOz2AI` | GLOW Club Each Week (D1, item 4) | `1 AND 2 AND 3 AND 4 AND (5 OR 7) AND 6` | `00ORP000009wJLF2A2` |
| `00ORP000004RJZD2A4` | Club Observations by Month and Partner (D3, item 10) | `1 AND 2 AND 3 AND (4 OR 6) AND 5` | `00ORP000009wJMr2AM` |
| `00ORP000004RJZE2A4` | Number of mentors trained about module (D4, item 13) | `1 AND 2 AND (3 OR 5) AND 4` | `00ORP000009wJOT2A2` |
| `00ORP000004RJZ82AO` | Number of training sessions led (D4, item 14) | `1 AND 2 AND (3 OR 5) AND 4` | `00ORP000009wJRh2AM` |
| `00ORP000005uekf2AA` | Local and Regional Summits By Month 2 (D2, item 8) | `1 AND 2 AND 3 AND (4 OR 6) AND 5` | `00ORP000009wJEn2AM` |
| `00ORP000009p0Qc2AI` | Summit Types Completed (D2) | `1 AND 2 AND 3 AND (4 OR 7) AND 5 AND 6` | `00ORP000009wJGP2A2` |
