---
title: Question 331 (Partner) filled with the picked club's partner on the forms with the Club picker
author: Claude (ticket #236)
status: done          # live on the template and the three regional forms 2026-11-23
done: 2026-11-23
created: 2026-11-23
intent: ticket #236, the prerequisite of #225 - the photo subfolders are named `{Partner} | {Club Name} | {Date} | {Week}`, and q331 is blank on every form with the Club picker
---

# Plan: The Partner fill (q331)

Ticket #236, the prerequisite of #225 (the Google Drive photo folders by partner and month,
[plan](2026-11-19-photo-folders-partner-month.md)). Procedures:
RUNBOOK "Club names two partners share" (the typed Partner box) and "Backup and restore
(Jotform)".

## Context

- Jotform's Google Drive integration names each photo subfolder from the submission's fields,
  `{Partner} | {Club Name} | {Date} | {Week}`. On a form with the Club picker question 331
  (`glow/sync.py PARTNER`) is hidden since 2026-09-30 and nothing fills it: the folder's partner,
  and the staff notification e-mail's "Partner" row, are blank.
- The change: `build_conditions` gains section E. On a form with the fill, one calculation per
  partner: its clubs' picker entries (`picker equals <entry>`, any of them) -> the partner's name,
  as text, into q331. Appended after every other rule and minted last, so no rule of today moves.
  The partner is the data's - the Roster's for a club in the export, else the one the form's rules
  name (as the summary's `sf_names`) - never split out of an entry at " - ". No fill for a retired
  roster, a roster whose partner nobody knows, or rosters the typed box still tells apart; a
  partner whose name holds `{`, `}`, `[` or `]` gets no rule and a `!` line.
- The switch: `--partner-fill`, by hand, once per form. Afterwards the form's own rules (a
  calculation into q331) keep it on, so the runner, which never passes the flag, keeps it and adds
  each new club to its partner's rule in the run that creates it. A form not rolled out never gets
  it from the runner: no flag, nothing in its rules.
- Refused before any write, dry run or apply: `--partner-fill` on a form without the Club picker,
  and on a form where a rule still shows q331 (run `--same-name-switch` first, or in the same run).
  A form whose rules hold the fill but whose rosters are told apart by the box again: no fill rules,
  a `!` line naming q331, the run goes on.
- q331 stays hidden; the HIDE of the box is unchanged. q5 is untouched: the fill writes only q331.
- Two runtime readings, unproven until the template's test below: a calculation whose condition
  turns false does not blank q331 (a mentor who picks one club, then another partner's club), and
  a literal-text equation (no `{field}` in it) is written as is.
- A partner renamed with no roster change is a rules-only difference: the runner reads the form
  as `in-sync` and does not apply it until the next roster change on that form (or a hand apply).

## Rollout (live)

Every step on Ryan's go, one form at a time, after the PR has landed. The runner keeps running:
it never adds the fill, and on a form that has it, it keeps it.

1. **Template** `262352490535154`: today's exports (`tools/sheets_client.py export Roster` and
   `Partners`), then `python3 backup_forms.py --form 262352490535154`.
2. Dry run: `python3 sync_attendance_form.py data/roster_<date>.csv --roster --partners
   data/partners_<date>.csv --form 262352490535154 --partner-fill`. Expected: `Partner fill: q331
   (Partner) is filled from the Club picker - N rule(s), one per partner` (N = the partners with a
   club on the form), `conditions: K kept, N new, 0 dropped`, and the only call `REPLACE conditions
   (K+N rules)`; no question-5 line, no `HIDE`.
3. The same command with `--apply`, then `python3 tools/form_status.py --form 262352490535154
   --roster data/roster_<date>.csv --partners data/partners_<date>.csv`: rules CLEAN, and a second
   dry run without the flag says `(conditions unchanged - skipping the rewrite)`.
4. One test submission on the template, arranged to change nothing in Salesforce (the recipe in
   RUNBOOK "Photos", step 3): pick first a club of the alphabetically first partner in the fill's
   order (its rule runs last in Jotform's walk: index 0 runs last), then, before submitting,
   switch to a club of a partner in the middle of the order, so both readings are caught: a
   condition turned false blanks q331, and the picker's listener runs every fill rule. Check that
   the submission's q331 holds the second club's partner (proves the false-turned condition does
   not blank q331, and that the literal text is written as is), that q5 is the second club's entry
   as before the fill, and that the staff e-mail's "Partner" row shows the partner. Then delete
   the test submission.
5. Each regional form in turn (Latin America `262383455778067`, Asia `262383129464057`, Africa
   `262382821971058`; U.S `262382706852058` is disabled, `--disabled-ok`): steps 1-3 with
   `--region '<region>'` and its form id. No test submission on a regional form: the read-back is
   the first real submission's staff e-mail, its "Partner" row filled.
6. `python3 tools/auto_sync.py` (dry run): every region `in-sync`.

## Rollback

Per form, in one sitting:

1. `python3 restore_conditions.py --form <id> --from properties-<stamp>.json`, the stamp Rollout
   step 1's `backup_forms.py` printed (`Snapshot <stamp> -> backups/`; it writes no
   `conditions-<stamp>.json`, only the runner does), dry run then `--apply`: the rules as they
   were before the fill. Not the default `properties-latest.json`: a later snapshot overwrites it.
   It refuses a snapshot that tests a club the picker no longer offers (renamed or retired since
   Rollout step 1); then add `--force` - step 2 rebuilds those rules.
2. At once, the sync by hand without `--partner-fill` (Rollout step 2's command on today's
   exports, with `--region '<region>'` for a regional form as in Rollout step 5; dry run then
   `--apply`). The dry run must print no `Partner fill:` line: it prints one while any
   calculation into q331 is left, and the sync would keep the fill - then the restored snapshot
   postdates the fill: do not apply, go back to step 1 with the right stamp. With none left the
   fill stays off, and every picker entry gets its rules back. Not optional: a club added since
   Rollout step 1 passes the restore without its show rule, its question 18 operand and its
   club-guard term, and the runner reads that rules-only difference as `in-sync` - its roster
   would never show and, on a guarded form, its mentors could not submit.
3. `python3 tools/form_status.py` (Rollout step 3's command): rules CLEAN, and a second sync dry
   run prints no `Partner fill:` line and `(conditions unchanged - skipping the rewrite)`.
   `form_status.py` does not see the fill (it reads CLEAN with it on): the dry run is that check.

A revert of the code alone does not remove the fill from a form that has it until that form's next
rewrite: roll the forms back first.

## Risks

- A calculation into q331 that Jotform's runtime blanks when its condition turns false: q331
  blank or wrong for a mentor who changed club. Step 4 tests exactly that on the template before
  any regional form; if it fails, roll the template back and stop.
- A partner name a calculation misreads (`{`, `}`, `[`, `]`): no rule, a `!` line; its clubs'
  q331 stays blank, as today.
- A form where the typed box tells rosters apart: refused with the flag, no fill without it.
- The runner: never passes `--partner-fill` (a test pins it); on a filled form a new club joins
  its partner's rule in the same run.

## Proof

Offline (2026-11-23): `scripts/harness_tests.sh test/partner_fill_test.py` - 14 tests OK; the
neighbouring suites (`sync_conditions_test`, `same_name_test`, `form_status_test`,
`auto_sync_test`, `runbook_test`, `doc_refs_test`) OK; `ruff check .` clean.

## Result

Live on all four forms on 2026-11-23, each step on Ryan's go. Code: `d15cd35` (PR #260).
Counts only.

- **Template** (`262352490535154`): backup `properties-2026-11-23T203311.json`. The dry run also
  planned the template's catch-up with the Roster, because the runner never syncs the template:
  1 new roster, 3 rosters and the Club picker updated, and the rules that go with them. Ryan
  chose to apply both together. The apply wrote `conditions: 372 kept, 50 new, 6 dropped` (46 of
  the new rules are the fill, one per partner) and `REPLACE conditions (422 rules)`. Read back:
  `form_status` CLEAN, 0 flagged; the second dry run without the flag: `Partner fill: ... 46
  rule(s)`, `nothing to do`.
- **Test submission (step 4)**, Ryan: club picked first from the alphabetically first partner,
  then switched to a mid-order partner's club with a `Success` batch on 2026-11-22, one girl
  already on that batch ticked. The staff e-mail showed Partner = the second club's partner and
  Club Name = the second club. Salesforce: the test batch was `Failed` "Duplicate" with 0 rows;
  the original was unchanged (12 rows, `Girls_Present__c` 12); partner-less Club accounts
  unchanged (2). The test batch was deleted with the write connector on Ryan's go and read back
  as gone. Ryan deletes the test submission in Jotform.
- **Regional forms**, each applied and read back before the next (backups, stamps on the Mac's clock in JST: `2026-11-23T205457`,
  `T205507`, `T205510`):

  | Form | Fill rules | Conditions | `form_status` | Second dry run |
  |---|---|---|---|---|
  | Latin America | 9 | 72 kept, 9 new, 0 dropped (81) | CLEAN | nothing to do |
  | Asia | 10 | 132 kept, 10 new, 0 dropped (142) | CLEAN | nothing to do |
  | Africa | 21 | 235 kept, 21 new, 0 dropped (256) | CLEAN | nothing to do |

- `tools/auto_sync.py` (dry run): Africa, Asia and Latin America `in-sync`; U.S `skipped -
  form DISABLED`.
- Ryan changed the Google Drive integration's naming to include Partner and Week on 2026-11-23,
  after the template test. The regional forms' read-back is their first real submission's staff
  e-mail, with its Partner row filled, and its photo subfolder filed under `<Region>/<Partner>/
  <YYYY-MM>/` by the mover.
- 2026-12-27 (#276): a few reports still arrive with question 331 blank, 13 of about 860 since
  2026-11-24. The rules are not the cause: every Club picker entry on the three regional forms has
  its partner rule. The likely cause, not proved, is a browser showing a copy of the page from before
  the fill. The photo mover now files such a subfolder by its club's other subfolders
  ([plan](2026-12-27-photo-blank-partner.md)).

Live: Partner fill on the template, Latin America, Asia and Africa, 2026-11-23 11:44-11:58
UTC, Ryan's go.
