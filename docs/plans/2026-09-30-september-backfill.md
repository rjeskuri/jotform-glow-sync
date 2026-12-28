---
title: September back-fill - the Jotform attendance that never reached Salesforce
author: Claude (with Ryan)
status: done             # 361 batches; 14 sessions held on purpose (pilot clubs, Queens of Quest)
done: 2026-10-02
created: 2026-09-30
intent: none - Ryan's request of 2026-09-30 ("bring in all submissions for the month of September for all forms")
---

# Plan: September back-fill

## Context
The forms went live on 2026-09-01 but the Jotform to Salesforce connection was dead until
2026-09-30 ([reconnect plan](2026-09-30-salesforce-reconnect.md)). About 480 attendance
submissions (Africa 142, Asia 229, Latin America 111, U.S 0) sit in Jotform only. Three reached
Salesforce live on 09-30 before the connection stopped again (below). Ryan wants the month in
Salesforce, then a test report on it.

Replaying a submission as Jotform would have sent it is not safe. Read from the org on 09-30
(Apex `AttendanceBatchProcessor`, trigger after insert on `Attendance_Batch__c`):

- a club name no Account carries makes it **create a stray Club account** (no partner);
- a batch without names is stored as Success and then **blocks** the real batch for that club
  and day; only the **first** batch per club and day counts, later ones are stored as Failed;
- it is not bulk-safe: several batches in one request miss each other in the duplicate checks
  and share the limits; one Contact is inserted per new girl, inside a loop (22 proven);
- a handled error mid-batch leaves the contacts and part of the rows behind, and those rows
  then block a retry for that club and day;
- names are split on commas only and matched, case-insensitively, against the club's own
  Participant contacts; the same new name twice makes two Contacts.

And question 5 / question 18, which the live integration sends, are wrong on part of the month:
20 submissions carry several club names run together, 17 have girls ticked but an empty name
list, 2 carry another club's girls, some carry a bare shared name or a typed spelling.

## The freeze (2026-09-30 12:16 UTC)
Two seconds after Ryan's first Salesforce CLI login, Salesforce's Automated Process froze his
user and revoked all his tokens, the three Jotform ones included (Setup audit trail; no flow or
Apex in the org does this). Salesforce freezes a user whose app or API connection comes from an
anonymising VPN or proxy (in force since April 2026); Ryan's logins came from three countries in
three days. Until another administrator unfreezes him **no submission reaches Salesforce**, so
the set to back-fill has no end date yet. After that: no VPN for anything that talks to
Salesforce from the Mac, Jotform re-authorised on the five forms, and only then a CLI login.

## Files that change
- `tools/sf_backfill.py` - new: `snapshot`, `plan`, `send`, `close`, `status`.
  `test/sf_backfill_test.py` (64 offline tests, a fake org that follows the processor's rules),
  one import line in `test/python_test.py`.
- `tools/backfill_resolve.py` and its tests - new, by session jotform-glow-sync-54.
- `docs/RUNBOOK.md` ("Back-fill of attendance into Salesforce"; the connector bullet under "Club
  accounts in Salesforce"), `docs/DECISIONS.md`, `.claude/skills/live-systems/SKILL.md`, this plan.
- Nothing under `appsscript/`, no form, no sheet.

## Design
Two tools, both dry by nature or by default, files under `data/backfill_2026-09/` (never
committed, owner-only; `resolved.json`, `plan.json` and `sent_names.json` hold girls' names).

1. **Form side: the resolver** - `tools/backfill_resolve.py` (session jotform-glow-sync-54).
   GET only. Every submission becomes one row per ticked roster: the club is the **roster that
   holds the ticks**, the Salesforce name is what that roster's picker entry sends today, the
   names are the ticks themselves (never question 18), the module is the stored module answer
   (not the translated copy). Submissions with nobody ticked are listed, never sent. Output
   `resolved.json`, a counts-only report.
2. **Salesforce side: the loader** - `tools/sf_backfill.py`:
   - `snapshot` (live, read-only): accounts, batches, attendance per club and day, participant
     counts. No Contact name or other personal field is ever selected: counts and ids only.
   - `plan` (offline): one session per club and day. Reports of one session with the same
     module and week are joined (a girl counts once). A session goes to `held.csv` with **every**
     reason that holds it; a line in `decisions.csv` releases only what it names (`skip`,
     `use <submission id>`, `date yyyy-mm-dd`, `accept <reason>`). What Salesforce already has
     is skipped only when the counts agree; an empty or failed batch on the day is a hold.
   - `send`: dry run by default. `--apply --vpn-off` sends **one batch per request**, a club's
     sessions in date order, small clubs first. For each one it proves the name leads to exactly
     its one Club account, that the club and day are still empty and that nobody else added
     girls; writes a `sending` line to the ledger; inserts; reads the batch back (Success, the
     right account, one row per girl, the expected number of new girls, the contacts it
     created); closes the ledger line. It stops at the first thing that is not as planned:
     a refusal that saved nothing parks that club; a lost answer stops everything until the
     next run has looked the batch up by its marker; a batch that is in Salesforce but not
     right stops everything until it is `close`d as removed or accepted.
   - New girls are counted exactly only for a club whose every participant this run created;
     any other club (the pilot clubs, a club with an accepted or removed batch) is held for an
     `accept club_has_earlier_contacts` per session and checked by bounds.
   - `status`: what was sent, and the rollback list by id (batches in `ledger.csv`, the
     contacts each batch created in `created_contacts.csv`).
   - Access: the Salesforce CLI's stored login; the token goes to curl on stdin (`-q`, no
     proxy), never onto a command line or disk. `--apply` is caught by the live gate like every
     other writer; both live commands also refuse without `--vpn-off`.
   - Each batch carries `Creator__c` "Jotform back-fill <account id> <submission ids>" (the processor never
     reads that field; live batches say "Jotform"), fuzzy matching off, no photo. A Salesforce
     status message is never printed or stored, only its kind: it can quote a girl's name.

Held, never sent without Ryan's line in `decisions.csv`:

| reason | what it is | how it is released | 09-30 count |
|---|---|---|---|
| `same_day_different_module` | one club and day reported with different module/week | `use <id>` | 16 sessions |
| `date_before_september` | attendance dated before 09-01 (some look like day and month swapped) | `date`, `accept` or `skip` | 9 |
| `several_rosters_ticked` | one submission with girls ticked in two clubs | `accept` | 1 submission |
| `more_new_girls_than_proven` | more than 22 new girls in one batch | `accept` | up to 10 |
| `similar_names` | two girls the Contact duplicate rule would take for one | `accept`, or `--dup-rule-ok` once the rule no longer alerts | about 8 clubs |
| `club_has_earlier_contacts` | the club's participants are not all this run's (pilot clubs) | `accept`, per session | 5-6 clubs |
| `name_unknown_to_roster` | a ticked name the Roster never had | `accept` | up to 7 ticks |
| `salesforce_has_different_count`, `later_report_of_sent_session`, `submission_already_sent` | Salesforce or this run already has the day, but not the same girls | `skip` (nothing can be added to a day) | - |
| `salesforce_has_empty_or_failed_batch` | a batch without attendance blocks the day | remove that batch in Salesforce | - |
| `batch_outcome_open`, `earlier_session_held` | this run has a batch for the session whose outcome is open; an earlier session of the club is held | settle, close, or decide the earlier one | - |
| account problems, bad names, a missing date or module | never expected; refused rather than guessed | fix the cause | 0 |

The Contact duplicate rule "First & Last & Account" (read 2026-09-30): on insert it **allowed**
with **Alert** and Report. An alert refuses an insert made by code, so a girl whose first name
resembles a club-mate's with the same last name made the processor fail mid-batch - in the
back-fill and in the live flow alike. On Ryan's go it was switched to **Report only** on
2026-10-01 11:26 UTC (deploy 0AfRP000002foFp0AI; read back: Allow, Report, no alert; proven with
two similar fictional test contacts on the test account: both saved, one duplicate reported, both
deleted). From then on `plan --dup-rule-ok`: two similar names are two girls, and a pair that is
really one girl spelled twice is listed in Salesforce's duplicate reports, not refused.

## Order of work
1. Ryan is unfrozen; VPN off; Jotform re-authorised; `integration_status.py` and a live
   submission arriving prove the flow.
2. Ryan's decisions (below) go into `decisions.csv`.
3. Resolver run, `snapshot`, `plan`; the report and `held.csv` go to Ryan (counts only).
4. With Ryan's go: `send --apply --vpn-off --limit 1` (the smallest club), read it in Salesforce, then
   the queue. Held sessions follow as Ryan decides them.
5. `status`, the totals against the resolver's, then the test report
   "Jotform Monthly Attendance (test)" ([clubs plan](2026-09-30-salesforce-clubs.md), Follow-up).

## Ryan's decisions (2026-09-30)
"September is test data for the org; the processes must work for October" - so: nothing is
guessed, and what is doubtful is left out rather than chased.
1. Attendance dated before September (9 sessions): left out (`skip`).
2. A club day reported twice with different weeks (16): the later report counts (`use`).
3. More than 22 new girls in one batch: sent last, one at a time, smallest first (`accept`) -
   it is also what October's live flow will meet.
4. No photos. The `Creator__c` marker stays.
5. The four form-side fixes (names dictionary, stale roster names in question 18, at least one
   tick, module values) follow after the September data is in.

## Risks
- **Anything sent is processed at once** into Contacts and attendance rows. A rollback removes,
  by id, the batches in `ledger.csv` with their rows and the contacts listed in
  `created_contacts.csv` - never by a time window (live submissions create contacts as the same
  user) - with Ryan's go, then `close <key> --removed` for each.
- **A live submission for the same club and day during the run** wins or loses by order; the
  pre-check sees it and stops.
- **The duplicate rule alerts** and so refuses a girl mid-batch: `similar_names` stays held until
  the rule is Report only.
- **Back-filled batches carry the day they were sent as created date**; the attendance date is
  the session's.
- **The tool was reviewed three times by independent reviewers** (the first review led to a
  rewrite, the second to 16 fixes and 26 more tests, the third to 6 fixes and 4 more tests, among
  them a marker that names the club as well as the reports); what it cannot rule out is met by the pre-check
  before and the read-back after every single batch, and by stopping at the first surprise.

## Proof
- `python3 tools/sf_backfill.py plan` → the counts; `send` → `dry run: nothing was sent`
- after the run: `status` → batches = the plan's, every ledger row `ok`; Salesforce counts of
  batches and attendance rows equal the ledger's
- `make check` → `CHECK PASSED` (64 offline tests of the loader, fictional data)

## Result (2026-10-02)
Sent after the zero-girl guard and the question-18 rule order were live on all five forms
(checked here with `form_status.py`: all CLEAN, every roster required), with the resolver from
main (fetched 02:16 UTC, roster export of 02:15) and the delegated decisions in `decisions.csv`.

- **Pass 1** (02:17-02:38 UTC): 327 batches, 4,170 attendance rows, 1,905 new girls, 131 clubs,
  all Success, no stop.
- **Pass 2**: the 26 sessions of clubs whose girls the live flow had made (`accept
  club_has_earlier_contacts`; only 18 of 299 girls were new, so the spellings matched), then the
  sessions with more than 22 new girls: two with 23 went through; **Vision GLOW Club 2026-09-07
  (27 new girls) was refused** with HTTP 400 CANNOT_INSERT_UPDATE_ACTIVATE_ENTITY and nothing was
  saved (checked: no batch, no contact for that club). The run stopped there as designed.
- **In Salesforce now** (reconciled with the ledger): 355 back-fill batches, 4,515 attendance
  rows, 1,969 new participants, 145 clubs; 364 Club accounts, still only the 2 known ones without
  a partner. The duplicate rule (Report only since 10-01) logged 17 similar pairs instead of
  failing them.
- **Waiting**: Vision GLOW Club (4 sessions) and San Carlos (2 sessions: 29 and 47 girls) - more
  new girls than one batch can create; 10 sessions in the five pilot clubs (spelling of the pilot
  contacts unknown); Queens of Quest's 2 sessions (13 roster options the live form still alters).
- **Not sent by decision**: 9 sessions dated before September, 17 reports set aside by `use`, one
  submission's second club; 67 submissions with nobody ticked.
- **Learned for October**: a club's first live submission that creates more than about 25 girls
  at once fails in the processor the same way, and the Jotform action then errors with nothing in
  Salesforce. Most active clubs now have their girls; big clubs that never submitted in September
  are the ones at risk.

### After the processor fix (2026-10-02 03:26 UTC)
The refusal was NPSP's own query limit, hit because the processor created each new girl with its
own insert - not a name (proven with made-up names; [plan](2026-10-02-attendance-processor-one-insert.md)).
After the fix the six waiting sessions went through. **Final**: 361 batches, 4,712 attendance
rows, 2,052 new girls, 147 clubs, every batch verified and reconciled. Still held on purpose: 10
sessions in the five pilot clubs and Queens of Quest's 2 (until the names-dictionary repair). The
test report "Jotform Monthly Attendance (test)" (deployed 02:44 UTC, Attendance folder) shows
September: 4,932 attendance rows, 24 partners, 149 clubs (back-fill plus live).
The October risk noted above is gone: a club's first big submission no longer fails.

2026-12-27: Queens of Quest's 2 went on 2026-10-07. The pilot clubs' sessions (12 by the last count)
and three of the nine dated before September, typed day first, are still on Jotform only (RUNBOOK
"Back-fill of attendance into Salesforce", The whole season compared).

2026-12-28: those 15 sessions, and four more of the season, were sent on Ryan's yes (`BATCH-003077` to
`BATCH-003095`, 181 rows, 2 new contacts; same section).

## From the RUNBOOK (moved 2026-10-09)

What `docs/RUNBOOK.md` carried for this plan until its 2026-10-09 restructure (the procedure as run, or its history), word for word (links re-pointed to this folder); the RUNBOOK keeps a stub that links here.

### "Back-fill of attendance into Salesforce": the procedure

For Jotform submissions that never reached Salesforce (first case: September 2026, when the
connection was dead - [plan](2026-09-30-september-backfill.md)). Never replay a submission
as Jotform stored it: question 5 and the name list are wrong on part of the month, and
Salesforce turns whatever it gets into accounts, contacts and attendance at once.

**Before anything talks to Salesforce from the Mac: VPN off.** Salesforce freezes a user whose
app or API connection comes from an anonymising VPN and revokes all their tokens, the Jotform
connection's included (it happened 2026-09-30 12:16 UTC). Only another administrator can
unfreeze; afterwards Jotform is re-authorised on the five forms and `integration_status.py` run.
The two live commands below refuse without `--vpn-off`: the word that you checked.

```bash
python3 tools/backfill_resolve.py --roster data/roster_<date>.csv   # Jotform, GET only -> resolved.json
python3 tools/sf_backfill.py snapshot --vpn-off       # Salesforce, read-only counts -> sf_state.json
python3 tools/sf_backfill.py plan                     # offline -> plan.json, held.csv, a counts-only report
python3 tools/sf_backfill.py send                     # dry run: the queue
python3 tools/sf_backfill.py send --apply --vpn-off --limit 1   # Ryan's go; one batch, then look at it
python3 tools/sf_backfill.py send --apply --vpn-off   # the rest, one batch per request, each read back
python3 tools/sf_backfill.py status                   # what was sent; what a rollback would remove
```

Everything is in `data/backfill_2026-09/` (never committed; owner-only files).

- The club is the roster that holds the ticks, the names are the ticks; one batch per club and
  day; no batch without names (since 2026-10-07 03:22 UTC the processor refuses one anyway:
  `Failed` "No participants submitted", no rows); nothing for a club and day Salesforce already
  has - a batch of any status, or rows.
- `held.csv` lists what waits, with **every** reason. Ryan decides in `decisions.csv`
  (`key,decision`; several clauses joined with `;`), then `plan` again:
  `skip` - leave it out; `use <submission id>[+<id>]` - which report(s) of a day reported twice
  count; `date yyyy-mm-dd` - the right attendance date; `accept <reason>[+<reason>]` - send
  although that reason applies. A clause releases only what it names. Reasons that cannot be
  accepted (an unknown club name, a name with a comma, a day Salesforce holds an empty or failed
  batch for) need their cause removed.
- The login is the Salesforce CLI's (`sf org login web --alias glow`, by Ryan, VPN off). To check
  it: `sf org display --target-org glow` (it hides the secrets). Never run `sf org auth
  show-access-token`, `show-sfdx-auth-url` or `show-user-password` in a Claude session, and never
  set `SF_TEMP_SHOW_SECRETS`: they print the token. The live gate catches `--apply`; it does not
  catch a direct `sf` or `curl` call to Salesforce, so none is made outside this tool without
  Ryan's go.
- The date of a report that a `date` line moved is changed on that line (its original key), not
  on the key of the day it now sits on; `use` picks among the reports of its own line's day.
- The ledger (`ledger.csv`, append-only; a session's last line is its state):
  - `ok` - sent and read back as planned.
  - `not_saved` - **"refused the batch ... saved nothing"**: Salesforce rolled everything back
    (a limit, most likely a very large club). That club waits, the others go on. Decide with
    Ryan, then `send --apply --vpn-off --retry <key>`.
  - `unknown` - **"A BATCH MAY BE IN SALESFORCE"**: the answer or the read-back was lost.
    Nothing more is sent; the next `send --apply --vpn-off` looks the batch up by its own marker
    (`Creator__c` "Jotform back-fill <account id> <submission ids>") before anything else, and calls it
    "saved nothing" only ten minutes after the request, when Salesforce can no longer be working
    on it.
  - `CHECK` - **"is in Salesforce but not as planned"**: the batch exists and may hold part of
    the attendance; its rows block that club and day. A `Failed` batch without rows blocks
    nothing in Salesforce (the processor's duplicate check reads `Success` batches only), but this
    tool still never adds to its day. On a `Success` the read-back also compares
    `Girls_Present__c` with the batch's rows (since 2026-10-07): a different or empty count is a
    `CHECK` too. Read its status message in Salesforce
    (the tool never prints it: it can quote a girl's name). Then either remove the batch, its
    attendance rows and the contacts it made (Ryan's go) and `close <key> --removed`, or, if it
    is right after all, `close <key> --accepted`. After either: `snapshot` and `plan` again (a
    plan made before a `close` is refused), and that club's later sessions are held for an
    `accept club_has_earlier_contacts`.
- **Rollback**: by id, never by a time window. `ledger.csv` has every batch id,
  `created_contacts.csv` every contact a batch created. Remove the attendance rows of those
  batches, the batches, then those contacts - only with Ryan's go - and `close <key> --removed`
  for each.
  - **WARNING (since 2026-10-07): the back-fill's contacts now carry live rows.** Every girl
    ticked on a form since 2026-10-02 is booked on her existing contact, which is often the one
    the back-fill made, and after the duplicate merge ("Duplicate girls in Salesforce", below)
    the contact that stays is the back-fill's wherever a group had one. `Attendance__c.Contact__c`
    is master-detail: **deleting a back-fill contact deletes every attendance row on it, the live
    ones included.** Before removing a contact listed in `created_contacts.csv`, count its rows
    whose batch is not in `ledger.csv`; if there is any, do not delete that contact (remove only
    the back-fill's own rows and batches). A guard in `sf_backfill.py` for this is BACKLOG 78.
