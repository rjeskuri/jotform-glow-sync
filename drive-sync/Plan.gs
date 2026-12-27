/**
 * The photo mover's decisions, with no Google service: which submission subfolders of Ryan's My
 * Drive go to which region folder of the Shared Drive (ticket #89,
 * docs/plans/2026-10-21-drive-photo-mover.md), which emptied ones go to the trash (#144), and
 * which photos and emptied folders under the Shared Drive's region folders go to its trash once
 * 90 days old (planTrash_, retentionFolders_: #181, epic #179,
 * docs/plans/2026-10-30-photo-retention.md; Mover.gs reads the Shared Drive for them and logs the
 * plan, #182, and the real run trashes it, each item re-checked just before, #185).
 * Mover.gs reads Drive, calls planMoves_ and does what the plan says; the dry run only logs it.
 * Tested offline in test/drive_sync_test.js.
 *
 *   planMoves_(sourceFolders, targetFolders, now, settleMinutes)
 *     -> {moves, merges, waiting, refused, unknown, remove}
 *
 * sourceFolders  [{id, name, partners, subfolders: [{id, name, updated, folders: [{id, name}], trashed,
 *                                                    files: [{id, name, size, updated}]}]}]
 *                Jotform's `Attendance photos - <Region>` folders (any other folder is ignored).
 *                `partners`: partnersOf_ of that region's names (absent: none known, #276).
 *                A subfolder's `updated` is when the folder itself last changed; `folders` its own
 *                subfolders (Mover.gs leaves it out when it cannot tell the folder is empty: a
 *                file in the trash is still in it); `trashed` true when the folder is in Drive's
 *                trash, its `files` then what Jotform wrote into it after the mover trashed it
 *                (#144, the rescue), never a file a person trashed
 * targetFolders  {<Region>: {id, subfolders: [{id, name, path, files: [{id, name, size}]}]}}
 *                the Shared Drive's region folders; their subfolders need only be the ones whose
 *                name a source subfolder has, at that subfolder's path (Mover.gs looks those up by
 *                name). path: the folder's place below the region folder ([] or absent: directly
 *                in it; [<Partner>, <YYYY-MM>]: in those two folders)
 *
 * The layout (#225, docs/plans/2026-11-19-photo-folders-partner-month.md): a subfolder named
 * `<Partner> | <Club Name> | <MM-DD-YYYY> | <Week>` (each form's Drive integration names it; the
 * week blank or left out for a special event) is filed at `<Region>/<Partner>/<YYYY-MM>/`, the
 * month from its session date (question 17). When the partner is blank (question 331 arrived
 * blank, #276, docs/plans/2026-12-27-photo-blank-partner.md) it is the one partner the club's
 * other submission subfolders in that region carry. No partner known, or two, and any other name:
 * directly in the region folder. photoPath_ gives that path. A subfolder's name is never changed.
 * Same-name matching (merge, refused, one per name per run) is by name AND path: a folder of that
 * name at another path does not count.
 *
 * moves    [{region, id, name, path, to, files}]  the name is not yet at its path: Mover.gs makes
 *          a folder of that name there (first the path's folders under the region folder `to`,
 *          when missing) and moves `files` (ALL the subfolder's file ids) into it, since Drive
 *          cannot move a My Drive folder into a Shared Drive (#132); the emptied subfolder stays
 *          in My Drive until a later run removes it
 * merges   [{region, id, name, path, into, files, kept}]  the name is already at its path once:
 *          `files` (ids) move into that folder, `kept` (ids) stay because a file of the same name
 *          and size is already there; nothing on the Shared Drive is ever replaced
 * waiting  [{region, id, name, path}]  a file changed less than settleMinutes ago (still
 *          uploading), or a subfolder of the same name in that region is moved, or merged with
 *          files, this run (a merge whose files are all kept moves nothing and never waits)
 * refused  [{region, id, name, path}]  two or more subfolders of that name at its path already
 * unknown  [{id, name}]          `Attendance photos - <x>` where x is no region, or has no target
 * remove   [{region, id, name}]  (#144) not in the trash, no file, no subfolder, and the folder
 *          itself unchanged for at least settleMinutes: Mover.gs re-lists it and, still empty,
 *          moves it to the trash. Without `updated` or `folders` it is never removed (refuse
 *          rather than guess). A subfolder this run moves files out of had files, so it is
 *          removed on a later run, once it has settled
 *
 * A subfolder in the trash with files is planned like any other (moved, merged, waiting or
 * refused; one per name per run with a live one of its name). One in the trash with no file,
 * and a live one with no file that is not removed, are in no list.
 *
 *   retentionFolders_(drive, now, retentionDays) -> [folder id]
 *   planTrash_(drive, now, retentionDays, maxFiles) -> {files, folders, capped, outside}
 *
 * drive      {regions: {<Region>: <folder id>}, rootId, folders: [{id, name, parent, created, complete}],
 *             files: [{id, parent, created}]}
 *            regions: the TARGET_FOLDER_<KEY> ids; only a region of PHOTO_REGIONS that is an own key
 *            with a non-empty string id counts. rootId: the Shared Drive's id (its root). folders:
 *            EVERY untrashed folder on the Shared Drive, the region folders included, so a folder's
 *            child folders are always all known. files: the untrashed files the reader saw.
 *            parent: the item's one parent id, null when Drive gave none or more than one.
 *            created: a Date (Drive's createdTime); anything else (null, a string, an Invalid Date)
 *            is no date. complete: true when every untrashed FILE whose parent is this folder is in
 *            `files`; anything but true is not
 * walk up    from an item's parent: rootId, null, an id not in `folders` or an id already met means
 *            the item is outside (never trashed); otherwise the first configured region folder met
 *            is its region. A region folder's id and rootId are never in the plan, whatever they
 *            are listed as (a folder, a file, a region folder inside another region's)
 * due        now - max(file.created, created of the folder that is its parent) >= retentionDays *
 *            86,400,000 ms: no time zone, due at exactly that moment; never without both dates
 *
 * retentionFolders_  the ids of the folders strictly below a region folder whose own created is at
 *            least retentionDays old, in the order of `folders` (the reader lists their files in
 *            full); `complete` and `files` play no part
 * files      [{region, id, parent, top, due}]  the due files below a region folder, earliest due
 *            moment first, then id; at most maxFiles. top: the region folder's direct subfolder the
 *            file is under, null when it sits directly in the region folder (Mover.gs logs by it,
 *            ruling R14); due: its due moment, a Date
 * folders    [{region, id, name, parent, top}]  the folders to trash, deepest first (children
 *            before parents): strictly below a region folder, complete === true, itself at least
 *            retentionDays old, every file in it in `files` and every folder in it earlier in
 *            `folders`; top: the region folder's direct subfolder it is, or is under
 * capped     how many due files maxFiles left out (the folders above them stay)
 * outside    how many files of drive.files reach no region folder on the walk up
 *
 * Both throw when retentionDays is not a whole number of at least RETENTION_MIN_DAYS, planTrash_
 * also when maxFiles is not a whole number of at least 1. Like planMoves_, they touch no Google
 * service and do not change their inputs.
 *
 *   layoutOf_(name) -> {partner, club, month: 'YYYY-MM'} for a layout name, null for any other
 *   partnersOf_(names) -> {<Club>: <Partner>}
 *   photoPath_(name, partners) -> [<Partner>, 'YYYY-MM'], or [] (directly in the region folder)
 *
 * A layout name: split at `|`, each part trimmed; three parts (partner, club, date) or four (the
 * week last: any text, blank allowed); the club not blank, the partner '' when blank; the date
 * MM-DD-YYYY and a real calendar date. Anything else (a legacy `<Club> <MM-DD-YYYY>` or the club
 * alone, 02-30-2026, 2026-10-30, five parts) is none.
 *
 * partnersOf_  each club whose layout names with a partner all carry the same one; a club with two
 *            is left out. Clubs and partners are compared as written. No prototype, so a club
 *            called `constructor` is a club like any other
 * photoPath_   a layout name's own partner, else its club's in `partners` (optional), and its
 *            month; [] with neither, and for any other name
 */

const PHOTO_PREFIX = 'Attendance photos - ';
const PHOTO_REGIONS = ['Africa', 'Asia', 'Latin America', 'U.S', 'Template'];
const RETENTION_MIN_DAYS = 90;

function planMoves_(sourceFolders, targetFolders, now, settleMinutes) {
  const plan = { moves: [], merges: [], waiting: [], refused: [], unknown: [], remove: [] };
  const settleMs = settleMinutes * 60 * 1000;
  const nowMs = now.getTime();
  const actedOn = {};   // region -> {subfolder name: true}, one per name per run
  for (const source of sourceFolders) {
    if (source.name.indexOf(PHOTO_PREFIX) !== 0) continue;
    const region = source.name.slice(PHOTO_PREFIX.length);
    const target = photoTarget_(targetFolders, region);
    if (!target) {
      plan.unknown.push({ id: source.id, name: source.name });
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(actedOn, region)) actedOn[region] = {};
    const acted = actedOn[region];
    for (const sub of source.subfolders) {
      if (!sub.files.length) {
        if (isRemovable_(sub, nowMs, settleMs)) plan.remove.push({ region: region, id: sub.id, name: sub.name });
        continue;
      }
      const path = photoPath_(sub.name, source.partners);
      const entry = { region: region, id: sub.id, name: sub.name, path: path };
      const newest = Math.max.apply(null, sub.files.map(f => f.updated.getTime()));
      if (nowMs - newest < settleMs) {
        plan.waiting.push(entry);
        continue;
      }
      const there = target.subfolders.filter(t => t.name === sub.name && samePath_(t.path, path));
      if (there.length > 1) {
        plan.refused.push(entry);
        continue;
      }
      // the path follows from the name and the region's one `partners`: a claim per name is one per path
      const claimed = Object.prototype.hasOwnProperty.call(acted, sub.name);
      if (!there.length) {
        if (claimed) {
          plan.waiting.push(entry);
          continue;
        }
        acted[sub.name] = true;
        plan.moves.push({ region: region, id: sub.id, name: sub.name, path: path, to: target.id,
                          files: sub.files.map(f => f.id) });
        continue;
      }
      const isDuplicate = f => there[0].files.some(t => t.name === f.name && t.size === f.size);
      const merge = { region: region, id: sub.id, name: sub.name, path: path, into: there[0].id,
                      files: sub.files.filter(f => !isDuplicate(f)).map(f => f.id),
                      kept: sub.files.filter(isDuplicate).map(f => f.id) };
      // a merge that moves nothing (every file already there) changes nothing, so it does not
      // claim the name: a same-name copy with new photos still merges this run
      if (merge.files.length && claimed) {
        plan.waiting.push(entry);
        continue;
      }
      if (merge.files.length) acted[sub.name] = true;
      plan.merges.push(merge);
    }
  }
  return plan;
}

function layoutOf_(name) {
  const parts = String(name).split('|').map(p => p.trim());
  if (parts.length !== 3 && parts.length !== 4) return null;
  const date = /^(\d{2})-(\d{2})-(\d{4})$/.exec(parts[2]);
  if (!parts[1] || !date) return null;
  const month = Number(date[1]), day = Number(date[2]), year = Number(date[3]);
  const real = new Date(Date.UTC(year, month - 1, day));
  if (real.getUTCFullYear() !== year || real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) return null;
  return { partner: parts[0], club: parts[1], month: date[3] + '-' + date[1] };
}

function partnersOf_(names) {
  const partners = Object.create(null), two = new Set();
  for (const name of names) {
    const at = layoutOf_(name);
    if (!at || !at.partner) continue;
    if (!Object.prototype.hasOwnProperty.call(partners, at.club)) partners[at.club] = at.partner;
    else if (partners[at.club] !== at.partner) two.add(at.club);
  }
  for (const club of two) delete partners[club];
  return partners;
}

function photoPath_(name, partners) {
  const at = layoutOf_(name);
  if (!at) return [];
  const known = partners && Object.prototype.hasOwnProperty.call(partners, at.club) ? partners[at.club] : '';
  const partner = at.partner || known;
  return partner ? [partner, at.month] : [];
}

/** A target subfolder's path (absent: []) is `want`. */
function samePath_(path, want) {
  const p = Array.isArray(path) ? path : [];
  return p.length === want.length && p.every((x, i) => x === want[i]);
}

/** The region's target folder: only for a region in PHOTO_REGIONS that targetFolders has as its own key. */
function photoTarget_(targetFolders, region) {
  if (PHOTO_REGIONS.indexOf(region) < 0) return null;
  if (!Object.prototype.hasOwnProperty.call(targetFolders, region)) return null;
  return targetFolders[region] || null;
}

/** An empty subfolder (no files) the mover may trash: not in the trash, no subfolder, itself settled. */
function isRemovable_(sub, nowMs, settleMs) {
  if (sub.trashed || !Array.isArray(sub.folders) || sub.folders.length) return false;
  const at = sub.updated && typeof sub.updated.getTime === 'function' ? sub.updated.getTime() : NaN;
  return !isNaN(at) && nowMs - at >= settleMs;
}

function retentionFolders_(drive, now, retentionDays) {
  const tree = retentionTree_(drive, now, retentionDays);
  return drive.folders.filter(d => !tree.guarded(d.id) && tree.walkUp(d.parent) && tree.isOld(timeOf_(d.created)))
    .map(d => d.id);
}

function planTrash_(drive, now, retentionDays, maxFiles) {
  const tree = retentionTree_(drive, now, retentionDays);
  if (!Number.isInteger(maxFiles) || maxFiles < 1) {
    throw new Error('planTrash_ refused: maxFiles must be a whole number of at least 1, not ' +
                    typeof maxFiles + ' ' + String(maxFiles));
  }
  const due = [];
  let outside = 0;
  for (const f of drive.files) {
    const at = tree.walkUp(f.parent);
    if (!at) {
      outside++;
      continue;
    }
    if (tree.guarded(f.id)) continue;   // a reader's mistake: never planned, so its folder stays too
    const moment = Math.max(timeOf_(f.created), tree.createdOf(f.parent));   // NaN without both dates
    if (!tree.isOld(moment)) continue;
    due.push({ region: at.region, id: f.id, parent: f.parent, top: at.top, due: new Date(moment) });
  }
  due.sort((a, b) => a.due.getTime() - b.due.getTime() || compareIds_(a.id, b.id));
  const files = due.slice(0, maxFiles);
  const planned = new Set(files.map(e => e.id));
  // a folder holding anything that stays (a file not planned, a region folder, the root) stays,
  // and so does every folder above it
  const keep = new Set();
  for (const f of drive.files) if (!planned.has(f.id)) keep.add(f.parent);
  const below = [];   // the folders strictly below a region folder, with their walk up
  for (const d of drive.folders) {
    if (tree.guarded(d.id)) {
      keep.add(d.parent);
      continue;
    }
    const at = tree.walkUp(d.parent);
    if (at) below.push({ folder: d, at: at });
  }
  // deepest first, so every folder in a folder is decided before it: children before parents
  below.sort((a, b) => b.at.depth - a.at.depth || compareIds_(a.folder.id, b.folder.id));
  const folders = [];
  for (const entry of below) {
    const d = entry.folder;
    if (keep.has(d.id) || d.complete !== true || !tree.isOld(timeOf_(d.created))) {
      keep.add(d.parent);
      continue;
    }
    folders.push({ region: entry.at.region, id: d.id, name: d.name, parent: d.parent,
                   top: entry.at.top === null ? d.id : entry.at.top });
  }
  return { files: files, folders: folders, capped: due.length - files.length, outside: outside };
}

/**
 * The Shared Drive as planTrash_ and retentionFolders_ see it: the walk up (null when outside,
 * else {region, depth: the folders met below the region folder, top: the farthest of them or
 * null}), the ids never trashed, a folder's created and the clock. Refuses a retentionDays that
 * is not a whole number of at least RETENTION_MIN_DAYS.
 */
function retentionTree_(drive, now, retentionDays) {
  if (!Number.isInteger(retentionDays) || retentionDays < RETENTION_MIN_DAYS) {
    throw new Error('retention refused: retentionDays must be a whole number of at least ' + RETENTION_MIN_DAYS +
                    ', not ' + typeof retentionDays + ' ' + String(retentionDays));
  }
  const regionOf = new Map();   // configured region folder id -> region
  for (const region of PHOTO_REGIONS) {
    if (!Object.prototype.hasOwnProperty.call(drive.regions, region)) continue;
    const id = drive.regions[region];
    if (typeof id === 'string' && id) regionOf.set(id, region);
  }
  const byId = new Map(drive.folders.map(d => [d.id, d]));
  const rootId = drive.rootId;
  const nowMs = now.getTime(), retentionMs = retentionDays * 24 * 60 * 60 * 1000;
  return {
    guarded: id => regionOf.has(id) || id === rootId,
    createdOf: id => (byId.has(id) ? timeOf_(byId.get(id).created) : NaN),
    isOld: ms => nowMs - ms >= retentionMs,   // false for NaN
    walkUp: parentId => {
      const met = [];
      let id = parentId;
      for (;;) {
        // the root before the regions: a region configured as the root would take in the whole drive
        if (id === null || id === undefined || id === rootId) return null;
        if (regionOf.has(id)) {
          return { region: regionOf.get(id), depth: met.length, top: met.length ? met[met.length - 1] : null };
        }
        if (!byId.has(id) || met.indexOf(id) >= 0) return null;
        met.push(id);
        id = byId.get(id).parent;
      }
    },
  };
}

/** A Date's time in ms; NaN for anything that is not a Date (null, a string, a number) or is an Invalid Date. */
function timeOf_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' ? value.getTime() : NaN;
}

function compareIds_(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
