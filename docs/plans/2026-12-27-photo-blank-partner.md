---
title: A photo subfolder with a blank partner filed under the partner its club's other subfolders carry
author: Claude (ticket #276)
status: done
created: 2026-12-27
done: 2026-12-27
intent: GLOW staff via Ryan, 2026-12-16 - some club folders in the Africa attendance folder are not grouped under their partner
---

# Plan: photo subfolders with a blank partner

The photo mover files a submission subfolder by its name, `<Partner> | <Club> | <MM-DD-YYYY> |
<Week>` (#225, [plan](2026-11-19-photo-folders-partner-month.md)). When question 331 (Partner)
arrives blank, Jotform names it `| <Club> | <MM-DD-YYYY> | <Week>`, and the mover filed it directly
in the region folder. Decision: DECISIONS 2026-12-27. Procedure: RUNBOOK "Photo mover", "Updating
the live project (#276)".

## Context

**Proved** (2026-12-27, read only, counts only):

- 13 of about 860 reports since 2026-11-24 arrived with a blank partner, from 13 different clubs
  (Africa 8, Asia 3, Latin America 2). 7 of the 13 came after a correctly filled report from the
  same club. The latest is of 2026-12-20 (Asia), after the re-filing of 2026-12-16 had cleared the
  earlier ones.
- The rules are not the cause. Every Club picker entry on the three regional forms has its partner
  rule (#236, [plan](2026-11-23-partner-fill.md)): Africa 195 of 195, Asia 103 of 103, Latin America
  33 of 33. A new club gets its rule in the run that adds it.
- The page filled Partner in every scenario tried on local copies (nothing submitted).
- The sync is not the cause: no automatic run came within 18 minutes of any of the 13.
- Jotform sends the form with `cache-control: no-cache`, not `no-store`. With that header, on a
  local server, Chromium showed its kept copy on Back without asking the server.

**Likely, not proved:** the mentor's browser showed a copy of the page from before 2026-11-23. That
copy has no partner rule, so the club arrives and the partner does not. The weekly rate fits a cause
that fades: 8 of about 274 reports in the first week, then 2 of 246, 2 of 182 and 1 of 119. A tab the
phone restores probably does the same as Back; that was not tested.

## Design

- **The partner comes from the club's other subfolders.** For each region the mover takes the names
  of all its submission subfolders, the live ones and those in My Drive's trash (30 days). A club
  whose names all carry one partner has that partner (`Plan.gs` `partnersOf_`), and a blank-partner
  subfolder of that club goes to `<Region>/<Partner>/<YYYY-MM>/` (`photoPath_`), under its own name.
- **No partner known, or two:** directly in the region folder, as before, and the log says
  `NO_PARTNER <Region> "<name>": …`, in the dry run and the real run. The line comes for a subfolder
  that is moved or merged with at least one file: not for one that waits or is refused, and not for
  a merge that moves no file, which stays in My Drive and would be logged every 15 minutes.
- **What counts as a name:** only a layout name (three or four parts, a club, a real date) with its
  partner. Clubs and partners are compared as written. One region's names never count in another. A
  club name two partners share arrives as `<club> - <partner>`, so it is a club of its own.
- **Names first, then files.** The mover lists a region's names before it reads any file there. When
  the read budget runs out while it is still listing, nothing of that region is read in that run: it
  waits. So a subfolder is never filed in the region folder because its club's names were not all
  read.
- **Nothing new is asked of Drive.** Every run already listed both sets of names once. The manifest
  is unchanged: no new scope, no new service.

## Rejected

- A club → partner list kept in the script: it goes stale with every new or moved club.
- Reading the sheet: a new scope, so Ryan has to authorise the project again.
- Reading the partner from the Shared Drive's folders: Drive refuses this account any listing but
  one folder at a time (#262, #265), so it would take many calls every run.
- Fixing it on the form: the caching header is Jotform's.

## Risks

- A club with no other subfolder in the last 30 days has no partner known: `NO_PARTNER`, moved by
  hand.
- A club that moved to another partner has two for up to 30 days: `NO_PARTNER` too. If its first
  report after the move is the blank one, every other name still carries the old partner, and the
  photos are filed there; move them by hand.
- A partner renamed in the sheet counts as two in the same way, until the old names leave the trash.
- Leftovers of a blank-partner name can be filed at a second place, because its place depends on what
  the club's other names say at that run. Nothing is lost. Three cases:
  - a photo Jotform sent again stays in My Drive as `kept`; once the club's partner is known it goes
    under `<Partner>/<YYYY-MM>/` too, and the photo is on the Shared Drive twice;
  - the reverse: once the club's names have left the trash, a `kept` photo goes to the region folder too;
  - a photo that failed to move goes to the other place on a later run, so one submission is in two
    folders.

  Clear a `kept` leftover of a blank-partner name soon (RUNBOOK "Photo mover", **merge**: trash its
  files, then the folder), and after a failed move look in both places.

## Rollout (live; every step on Ryan's go)

Which version of `Plan.gs` and `Mover.gs` is live is not certain. The last recorded is `ca244e7`'s
(2026-11-24), and the re-filing's push of 2026-12-16 may have carried newer ones. main's two files
also hold the retention code (#181-#191, #265). It stays off while `RETENTION_DAYS` is not set, so
leave it unset. This update can be done in the same sitting as #183's January step.

1. Renew the company clasp login (it had expired on 2026-12-27), then `clasp pull` the live project
   into a folder of its own (never `drive-sync/`). That copy is the only rollback, and it shows which
   version is live. Keep it until step 5's log is good. If clasp cannot log in, copy the editor's
   `Plan.gs` and `Mover.gs` out into that folder first: that copy is then the backup.
2. `removeTrigger`.
3. Push main's `Plan.gs` and `Mover.gs`, or paste them whole. `clasp pull` again, into another
   folder so that step 1's copy stays as it is, and compare with main: a push can print that it
   worked and do nothing (2026-11-23, #225's Result). If they differ, paste.
4. `previewMoves`, and read its log: `retention off (RETENTION_DAYS not set)`, no `CONFIG refused`,
   the moves as before. A blank-partner subfolder still in My Drive has its target path, or its
   `NO_PARTNER` line.
5. `installTrigger`, then read the next run's log: `0 failure(s)`. Only then may step 1's copy go.
6. A blank-partner folder filed before this update stays directly in the region folder (one is known,
   Asia, 2026-12-20): move it by hand into `<Partner>/<YYYY-MM>/`.
7. The Result below, the status `done` with `done:`, and `make docs-index`.

## Rollback

- The pulled files of step 1 pushed or pasted back, or `removeTrigger` (new photos then wait in My
  Drive).
- A photo already filed stays where it is.

## Proof

Offline: `test/drive_sync_blank_partner_test.js` (the planner; the mover on a fake Drive, its calls to
Drive counted, its time budget cut after every read) and `test/partner_fill_test.py` (a moved club's
rule). `test/drive_sync_test.js`, `test/drive_sync_layout_test.js` and
`test/drive_sync_refile_test.js` pass unchanged. Live: a run that files a blank-partner subfolder
under its partner; until one arrives, only step 5's log.

## Result

Done 2026-12-27, by Claude at Ryan's request ("can you update the live photo mover?"). The company
clasp login had expired, so every step was done in the script editor, in Ryan's Chrome, signed in to
the company account.

- Step 1: each live file compared with git by SHA-256. `Plan.gs` and `Mover.gs` were exactly
  `ca244e7`'s (2026-11-23), with no hand edit, and the manifest was main's. So `ca244e7` is the
  rollback copy. `RETENTION_DAYS` was not set.
- Step 2, 07:39 UTC: `removeTrigger: 1 trigger(s) deleted; the mover is stopped`.
- Step 3: main's two files (`c13281d`) put in whole and saved. The page was loaded again and all
  three files compared: equal to main.
- Step 4, 07:41 UTC: `previewMoves` planned what the old code's last run (07:34 UTC) had done: Africa
  3 merges and Latin America 1, all of photos already filed, and no move. `retention off
  (RETENTION_DAYS not set)`, no `CONFIG refused`, no `NO_PARTNER`. No new permission was asked.
- Step 5, 07:42 UTC: `installTrigger: moveSettledPhotos every 15 minutes`. The first run by itself,
  07:48 UTC (28 s), did what the dry run had planned and ended with `0 failure(s)`.
- No run was missed: the mover was off for three minutes, between two runs.
- The retention code is complete in the live project since then, and off: #181-#191 were in `ca244e7`
  already, #265 came with these two files. #183 switches it on.
- Step 6, 08:15 UTC, at Ryan's request ("fix the loose photos for me"): the folder of 2026-12-20
  (Asia, one photo) got its full name and moved into its partner's `2026-12` folder; read back on
  Drive by its id.
- The four older loose folders in Africa, 08:16-08:18 UTC: #237's re-filing had left them, because a
  folder of their name was already at the target. Each held one photo, a copy of the one filed for
  that club and date: the same name, the same size to the byte. The four copies went to Drive's trash
  (restorable for 30 days) and the filed photos were read back in place. No region has a loose
  folder any more.
- Still open, the live proof: no blank-partner subfolder was waiting, so the first one to arrive
  shows the rule at work.
- Live: the photo mover's `Plan.gs` and `Mover.gs`, 2026-12-27 07:39-07:42 UTC; five folders on the
  Shared Drive, 08:15-08:18 UTC; both on Ryan's go.
