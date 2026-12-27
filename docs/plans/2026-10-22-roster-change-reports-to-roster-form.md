---
title: Roster changes sent as problem reports point their sender to the Club Roster Form, and girls "not on the form" count as one
author: Claude (ticket #110)
status: in-progress      # ticket #110; deployed 2026-10-23; the e-mail reaches nobody until the problem form asks for an address (BACKLOG 43; Result)
created: 2026-10-22
intent: none - ticket #110 (a 2026-10 report of girls who attended but were "not on the form" was missed)
---

# Plan: roster-change reports point their sender to the Club Roster Form

Ticket #110. A problem report of 2026-10 said girls who attended were "not on the form": a
roster change with no change word, so `looksLikeRosterChange_` (`appsscript/FormHandlers.gs`)
missed it and nothing reached the ReviewQueue. And a report that is recognised still leaves the
sender waiting on staff. And a report that the form itself is not working was e-mail only, so
nobody counted or worked it (Ryan, 2026-10-22, from #67 Q3). Three changes, all in the deployed
Apps Script, nothing on the forms or in the sheet's data:

- The classifier also takes girls "not on the form / list / roster", "not in the portal",
  "missing from the form / list" (Spanish "no aparece(n) / no está(n) en la lista, el
  formulario, el portal") when they are said of people — a people word, or a girl's name (two
  capitalised words), in the clause before the phrase, or in the clause before that when it is
  only a person pronoun ("two girls came but they are not on the form") or has no subject at
  all ("vinieron dos niñas pero no aparecen"); a thing word in that clause ("Golden Wings Girls
  Club", "the number of girls", "the attendance of the girls" — the attendance and the register
  are things with the girls named in them), a thing pronoun ("I marked all 14 girls present but
  it is not on the form": the attendance lost) and any subject with neither sign ("today's
  attendance", "our mentor", "my name") stay bug reports (the PR #117 review: the first cut took
  anything not on its thing list as people; the re-review: the second let "it" stand for the
  girls before it). The accepted misses and false alarms are in the comment above `RC_ABSENT`
  and in `docs/DECISIONS.md` (2026-10-23).
- `handleFeedback_` e-mails the sender of a roster-change report, when the reply box holds an
  address, a short note naming the Club Roster Form with its published link
  (`existingForm_(PROP.ROSTER_FORM).getPublishedUrl()`; FormApp is already a pinned service, so
  no new OAuth scope). It is sent after the staff e-mail (the step that throws and is retried),
  so a retry never sends it twice; it never echoes the report, the typed club or partner; a
  failure is one Audit row `sendRosterFormPointer_: could not e-mail the mentor about Feedback!N`
  (addresses masked) and the handler still returns `emailed staff; roster change queued`. No
  roster form saved, or one that does not open: the note goes without a link. The note also
  says a misspelled name is fixed there by removing the wrong spelling and adding the right one
  (Ryan, 2026-10-22). The ReviewQueue item, the staff e-mail and its Audit row are as before;
  the FormLog result gains `; sender pointed to the Club Roster Form` or `; sender NOT e-mailed
  (see Audit)`. A report that chose the Club Roster Form gets the note only when its "what
  happened" itself asks for the change ("please remove X from the roster"): a mentor whose
  Club Roster Form broke ("the partner dropdown is empty") is not told to use it (the PR #117
  review); her report is queued and e-mailed to staff as before.
- A report that says the form is not working — it does not load or submit, a blank page, an
  empty dropdown, an error message, in English or Spanish — becomes a ReviewQueue item of its
  own, `Form not working report` (new in `REVIEW_ISSUES`, its own heading in the Monday e-mail),
  through the roster-change item's path: queued before the staff e-mail under the `[#Feedback!N]`
  tag (a retry adds no second row), detail naming the form she chose and never her words, the
  staff e-mail with `Staff note: looks like the form is not working; on the ReviewQueue as
  Feedback!N.`, FormLog `emailed staff; form problem queued` (`… NOT queued (see Audit)` with the
  ReviewQueue down, the e-mail saying "add it by hand"). Nothing to the sender: the pointer is
  for roster changes. The rule (`looksLikeFormProblem_`) is a form thing that fails — the form's
  own doing negated ("does not load", "cannot be submitted", "no se puede enviar"), an error, or
  a form thing in a failed state in the same clause ("the page is blank", "the dropdown is
  empty", "no hay ningún club en la lista") — never a list of sentences; the form working, a
  wish, a question or news of the session stay e-mail only. The negated doing is the form's
  when its subject is a form thing, "it", the impersonal Spanish "se" or nothing at all; with
  a person as its subject (I, we, they, the girls, our club; the elided Spanish first person)
  it is news or something not sent, not a failure ("half the girls did not show up", "we did
  not submit last week because there was no session", "no envié la asistencia") — except the
  reporter's own inability ("I could not submit", "no pude enviar": she tried), which counts
  unless a "because / porque" clause gives the reason, when that clause decides on its own
  (the PR #117 re-review: the second cut queued every negated form verb). A roster change
  wins: one item per report, the roster-change one, also when it says the form fails.

Staff still own the items (RUNBOOK "Working the ReviewQueue"): for a roster change, enter it or
confirm the partner sent it; for a form problem, try the form, fix or escalate, answer the
sender; then resolve.

## Rollout (live; each step on Ryan's go)
1. After the land: `/deploy-appsscript` from `main` at a quiet moment (`.claude/skills/deploy-appsscript/SKILL.md`:
   `make gs` and `make check` first, then `npm run clasp:push`, Node 18; no new Google service,
   so no re-authorization and no trigger outage).
2. One problem report on a test club, sent from the problem form with a reply address Ryan
   owns, worded as a roster change ("Two girls are not on the form"), the test club typed as
   the club. Read back: the Audit row `feedbackForm: emailed … ; ReviewQueue [#Feedback!N]`,
   the FormLog result ending `sender pointed to the Club Roster Form`, the ReviewQueue row
   (tagged `[#Feedback!N]`, no report text), the staff e-mail with its "Staff note" line, and
   the reply address's e-mail naming the Club Roster Form with the live form's link.
3. Resolve that ReviewQueue row (`resolved <date> by Ryan: test of #110`); never delete it.

## Rollback
The previous deployed commit pushed again (`git checkout <previous appsscript-deployed-* tag> --
appsscript && npm run clasp:push`, then `git checkout HEAD -- appsscript`; the skill's Rollback,
RUNBOOK "Rolling back `appsscript/`"): never below the floors `7a175c4` / `986a325`, and held
new clubs dealt with first. Nothing else to undo: no sheet column, no form change, no Script
Property. An e-mail already sent to a mentor is not recalled; the ReviewQueue rows stay.

## Risks
- A false alarm now also e-mails the sender (a thing the classifier does not list, "the date is
  not on the form"): the note says "if your report was about something else, there is nothing
  more to do"; staff resolve the item "not a roster change" as before.
- The mentor and staff both enter the change: the Club Roster Form reports the second as
  "already on the roster" / "already removed" — no double rows.
- A report naming girls is never echoed: the e-mail carries the form's name and link only, and
  Audit masks addresses (`previewError_`).
- The Forms service slow or down at submit time: `rosterFormUrl_` catches it and the note goes
  without the link; the handler never fails for it.
- A false alarm on the form-problem rule (a human "error", a box the mentor left blank, a
  Spanish done-form with its subject left out, "no envió la asistencia"; a reason given without
  "because") is an item staff resolve "not a form problem"; a miss ("it is blank", a verb the
  lists do not name, "the photo of the girls did not upload") is e-mail only, as today. Nothing
  is sent to that sender either way.

## Proof
Offline: `scripts/harness_tests.sh test/forms_logic_test.js` (the "which reports are roster
changes" table, 178 wordings with the PR #117 review's 68, and the re-review's 14 probes, 381
built things — girls then "it" / "eso", the attendance of the girls, the elided subject after
the attendance — against 133 built people nearby; the block "a roster-change report points its
sender to the Club Roster Form (#110)"; the block "a "form not working" report becomes a
ReviewQueue item of its own (#110)", 277 reports through the handler — 217 form problems, 53
neither, 7 roster changes that also say the form fails — plus the end-to-end row, the retry, the
ReviewQueue down and the Monday e-mail; the re-review's blocks: 7 attendance-lost reports through
the handler with no roster item and no pointer, and 177 reports of session news or something not
sent against 228 failures nearby, each a "Form not working report") green; `make gs` (services
unchanged); `scripts/verify.sh` ends `CHECK PASSED`. Live: step 2's read-back.

## Result
- Deployed 2026-10-23 (tag `appsscript-deployed-2026-10-23`).
- Step 2's read-back is still open. No pointer e-mail can go out: the problem form has no
  reply-address question (its public page, read 2026-12-27), and none of the 53 reports up to
  2026-12-22 carries an address. Ryan's one-time menu run puts the question back (BACKLOG 43).
