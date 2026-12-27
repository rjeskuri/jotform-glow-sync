#!/usr/bin/env node
'use strict';
/**
 * Offline tests for ticket #276: a submission subfolder whose partner part is blank,
 * `| <Club> | <MM-DD-YYYY> | <Week>` (question 331 arrived blank), is filed under the partner its
 * club's OTHER submission subfolders of the same region carry. drive-sync/*.gs are loaded together
 * in a vm sandbox, as in test/drive_sync_layout_test.js (the layout itself, #225, is tested there).
 *
 * The orchestrator's rulings, pinned here:
 *
 *   R1  partnersOf_(names), pure, top level: {<Club>: <Partner>} for each club whose layout names
 *       (those photoPath_ places) all carry one partner; a club with two is not in it. Parts trimmed,
 *       otherwise the text as it is. Any other name is no evidence. A club called like an object's
 *       own member (constructor, __proto__, toString) is a club like any other.
 *   R2  photoPath_(name, partners): a blank partner part, a club, a real date, that club in
 *       `partners` -> [<that partner>, 'YYYY-MM']; otherwise as without `partners`.
 *   R3  planMoves_ reads the map from sourceFolders[i].partners (absent: none) and works out none.
 *   R4  The mover builds a region's map from ALL its submission subfolder names, live and in the
 *       trash, before it places any subfolder of that region; a region's names count there only.
 *   R5  The subfolder keeps its name; partner and month folders found or made as for any layout
 *       name; it merges into the folder of its name at that place, one in the region folder not counting.
 *   R6  The log: one NO_PARTNER line, with the region and the name, for each blank-partner layout
 *       name moved or merged directly into the region folder, dry run and real run; for no other name.
 *       It names the place to move it to by hand: `<Region>/<Partner>/<YYYY-MM>`, the session's month
 *       and `<Partner>` as it stands. None for a subfolder that waits or is refused (nothing of it is
 *       filed yet), and none for a merge that moves no file, its photos all there already (the line
 *       would come back every 15 minutes).
 *   R7  Drive is asked nothing it is not asked for the same name with its partner in it.
 *   R8  A run cut short by its time budget files a subfolder only where it read; a blank-partner one
 *       never in the region folder because the names were not all read: it waits for the next run.
 *   R9  A blank-partner subfolder in the trash with a photo in it (the rescue, #144): the same.
 *
 * The test-author's readings (the coder follows them):
 *
 *   T1  "As today" (R7): a run lists each source folder's live subfolders once and those in the
 *       trash once, and each live subfolder's files and folders once.
 *   T2  "Waits for the next run" (R8) ends: on a slow Drive, run after run, every photo gets filed.
 *
 * Every partner, club and file name is fictional (test/fixtures/make_fixture.py's word lists).
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const loadGs = require('./load_gs');
const { check, finish } = require('./helpers/js/check');

const DIR = path.join(__dirname, '..', 'drive-sync');
const GS = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => f.endsWith('.gs')).sort().map(f => path.join(DIR, f)) : [];
const MIN = 60 * 1000;
const OLD = 600;   // minutes: settled under the mover's 10-minute settle time
const PREFIX = 'Attendance photos - ';
const FOLDER = 'application/vnd.google-apps.folder';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (a, b) => 'got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b);
const none = (label, problems) => check(label, !problems.length,
  problems.length ? problems.length + ' wrong; first: ' + problems.slice(0, 3).join(' ;; ') : '');

const ALPHA = 'Fixture Partner Alpha', BETA = 'Fixture Partner Beta', GAMMA = 'Fixture Partner Gamma - North',
      DELTA = 'Fixture Partner Delta';

// ---------------------------------------------------------------- loading: the pure functions, no Google service
const touched = [];
const trap = name => new Proxy({}, { get(_, k) { touched.push(name + '.' + String(k)); throw new Error(name + ' touched'); } });
const trapped = {};
for (const s of ['DriveApp', 'Drive', 'PropertiesService', 'ScriptApp', 'LockService', 'CacheService', 'UrlFetchApp']) trapped[s] = trap(s);
let ctx = null, loadError = '';
try { ctx = loadGs.sandbox(GS, trapped); } catch (e) { loadError = e.message; }
console.log('drive-sync/ — loads (#276)');
check('drive-sync/*.gs load with no Google service touched', !!ctx && !touched.length, loadError || touched.join(', '));
const fn = name => (ctx && typeof ctx[name] === 'function' ? ctx[name] : null);
const partnersOf = fn('partnersOf_'), photoPath = fn('photoPath_'), planMoves = fn('planMoves_');
check('partnersOf_ is a top-level function (R1)', !!partnersOf, ctx ? typeof ctx.partnersOf_ : 'not loaded');
// what goes in is made in the sandbox: from JSON, where a key "__proto__" is an own key like any other
const revive = ctx ? vm.runInContext(
  '(function (s) { return JSON.parse(s, function (k, v) { return k === "updated" ? new Date(v) : v; }); })', ctx) : s => JSON.parse(s);
const inward = x => (x === undefined ? undefined : revive(JSON.stringify(x)));
const CtxDate = ctx ? vm.runInContext('Date', ctx) : Date;
const attempt = (f, what, run) => {
  if (!f) return { got: null, error: what + ' is not defined' };
  try { return { got: run(), error: '' }; } catch (e) { return { got: null, error: String(e && e.message || e) }; }
};
/** partnersOf_(names) as its own entries, sorted: [[club, partner]]. */
const mapOf = names => attempt(partnersOf, 'partnersOf_', () => {
  const m = partnersOf(inward(names));
  return Object.keys(m).sort().map(k => [k, m[k]]);
});
const pathOf = (name, partners) => attempt(photoPath, 'photoPath_', () => {
  const got = partners === undefined ? photoPath(name) : photoPath(name, partners);
  return Array.isArray(got) ? Array.from(got) : got;
});
/** {club: partner} with every club an own key, "__proto__" too. */
const mapFrom = entries => {
  const m = Object.create(null);
  for (const [club, partner] of entries) m[club] = partner;
  return m;
};

function prng(seed) {   // mulberry32
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const picker = r => a => a[Math.floor(r() * a.length)];
function shuffled(r, list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
const p2 = x => String(x).padStart(2, '0');
/** The k-th day from 2026-10-01: its text in a name and its month folder, worked out from the parts. */
function day(k) {
  const d = new Date(Date.UTC(2026, 9, 1 + k));
  const y = d.getUTCFullYear(), m = p2(d.getUTCMonth() + 1);
  return { text: m + '-' + p2(d.getUTCDate()) + '-' + y, month: y + '-' + m };
}

// ---------------------------------------------------------------- partnersOf_
console.log('\npartnersOf_ — a club\'s one partner, from its layout names (R1)');
{
  const CASES = [
    ['no name at all', [], []],
    ['a week, a special event with a blank week, one with none',
     [ALPHA + ' | Bright Stars | 10-30-2026 | 4', BETA + ' | Golden Wings | 11-02-2026 | ', GAMMA + ' | River Roots | 12-31-2026'],
     [['Bright Stars', ALPHA], ['Golden Wings', BETA], ['River Roots', GAMMA]]],
    ['one partner in every name of the club, whatever the date',
     [ALPHA + ' | Bright Stars | 10-30-2026 | 4', ALPHA + ' | Bright Stars | 01-05-2027 | 9', ALPHA + ' | Bright Stars | 10-30-2026 | 4'],
     [['Bright Stars', ALPHA]]],
    ['two partners: the club is left out, another club is not',
     [ALPHA + ' | Bright Stars | 10-30-2026 | 4', BETA + ' | Bright Stars | 11-06-2026 | 5', BETA + ' | Golden Wings | 11-06-2026 | 5'],
     [['Golden Wings', BETA]]],
    ['two partners, then the first (or the second) again: still left out',
     [ALPHA + ' | Bright Stars | 10-30-2026 | 4', BETA + ' | Bright Stars | 11-06-2026 | 5', ALPHA + ' | Bright Stars | 11-13-2026 | 6',
      ALPHA + ' | Ocean Lights | 10-30-2026 | 4', BETA + ' | Ocean Lights | 11-06-2026 | 5', BETA + ' | Ocean Lights | 11-13-2026 | 6'], []],
    ['the parts are trimmed', ['  ' + ALPHA + '   |  Silver Voices  |  10-30-2026  |  2  ', ALPHA + '|Silver Voices|11-06-2026|3'],
     [['Silver Voices', ALPHA]]],
    ['another spelling or capitals: another club, and another partner',
     [ALPHA + ' | Bright Stars | 10-30-2026 | 4', BETA + ' | bright stars | 10-30-2026 | 4',
      ALPHA + ' | Rising Flames | 10-30-2026 | 4', ALPHA.toLowerCase() + ' | Rising Flames | 11-06-2026 | 5'],
     [['Bright Stars', ALPHA], ['bright stars', BETA]]],
    ['a name photoPath_ does not place is no evidence, for a club or against it',
     [ALPHA + ' | Bright Stars | 10-30-2026 | 4', BETA + ' | Bright Stars | 13-40-2026 | 4', BETA + ' | Bright Stars | 02-29-2027 | 4',
      BETA + ' | Bright Stars', BETA + ' | Bright Stars | 10-30-2026 | 4 | extra', ' | Bright Stars | 10-30-2026 | 4', 'Bright Stars 10-30-2026',
      BETA + ' | Golden Wings | 02-30-2026 | 1', BETA + ' |  | 10-30-2026 | 1', '', 'Golden Wings'],
     [['Bright Stars', ALPHA]]],
    ['a club called like an object\'s own member, with one partner and with two',
     [ALPHA + ' | constructor | 10-30-2026 | 4', BETA + ' | __proto__ | 10-30-2026 | 4', ALPHA + ' | toString | 10-30-2026 | 4',
      BETA + ' | toString | 11-06-2026 | 5', 'constructor | Bright Stars | 10-30-2026 | 4'],
     [['Bright Stars', 'constructor'], ['__proto__', BETA], ['constructor', ALPHA]]],
  ];
  for (const [label, names, want] of CASES) {
    const r = mapOf(names);
    check(label, !r.error && same(r.got, want), r.error || (same(r.got, want) ? '' : show(r.got, want)));
  }
}

// ---------------------------------------------------------------- photoPath_ with partners
console.log('\nphotoPath_(name, partners) — a blank partner taken from the map (R2)');
{
  const MAP = [['Bright Stars', ALPHA], ['Golden Wings', BETA], ['River Roots', GAMMA], ['', DELTA]];
  const CASES = [
    [' | Bright Stars | 10-30-2026 | 4', [ALPHA, '2026-10']],
    ['| Bright Stars | 11-02-2027 | 4', [ALPHA, '2027-11']],
    ['   |  Golden Wings  | 01-05-2027 | Week 12', [BETA, '2027-01']],
    ['| Golden Wings | 10-31-2026 | ', [BETA, '2026-10']],
    ['| River Roots | 02-29-2028', [GAMMA, '2028-02']],
    // the club is not in the map
    [' | Silver Voices | 10-30-2026 | 4', []],
    [' | bright stars | 10-30-2026 | 4', []],
    [' | constructor | 10-30-2026 | 4', []],
    [' | toString | 10-30-2026 | 4', []],
    [' | __proto__ | 10-30-2026 | 4', []],
    // no layout name for another reason
    [' |  | 10-30-2026 | 4', []],
    [' | Bright Stars | 02-30-2026 | 4', []],
    [' | Bright Stars |  | 4', []],
    [' | Bright Stars', []],
    [' | Bright Stars | 10-30-2026 | 4 | extra', []],
    ['Bright Stars | 10-30-2026', []],
    ['Bright Stars 10-30-2026', []],
    ['Bright Stars', []],
    // its own partner is never changed
    [BETA + ' | Bright Stars | 10-30-2026 | 4', [BETA, '2026-10']],
    [DELTA + ' | Silver Voices | 10-30-2026', [DELTA, '2026-10']],
  ];
  const map = inward(mapFrom(MAP));
  for (const [name, want] of CASES) {
    const r = pathOf(name, map);
    check(JSON.stringify(name) + ' -> ' + JSON.stringify(want), !r.error && same(r.got, want), r.error || (same(r.got, want) ? '' : show(r.got, want)));
  }
  const bare = pathOf(' | Bright Stars | 10-30-2026 | 4'), empty = pathOf(' | Bright Stars | 10-30-2026 | 4', inward({}));
  check('a blank partner without `partners`, and with an empty map: [] as today', same(bare.got, []) && same(empty.got, []),
        bare.error || empty.error);
}

console.log('\npartnersOf_ and photoPath_ — generated names against an oracle that never parses them');
{
  const CLUBS = ['Bright Stars', 'bright stars', 'Golden Wings', 'River Roots - ' + BETA, 'Ocean Lights', 'constructor', '__proto__', 'toString'];
  const PARTNERS = [ALPHA, ALPHA.toLowerCase(), BETA, GAMMA, 'constructor'];
  const wrongMaps = [], wrongPaths = [], tally = { one: 0, two: 0, none: 0 };
  for (let seed = 1; seed <= 200; seed++) {
    const r = prng(27600 + seed), pick = picker(r);
    const pad = s => ' '.repeat(Math.floor(r() * 3)) + s + ' '.repeat(Math.floor(r() * 3));
    const join = parts => parts.map(pad).join('|');
    const week = () => pick([[], [''], [String(1 + Math.floor(r() * 40))], ['W-12 / Term 2']]);
    const names = [], has = new Map(CLUBS.map(c => [c, new Set()]));
    for (const club of CLUBS) {
      const mine = shuffled(r, PARTNERS).slice(0, pick([0, 1, 1, 1, 2, 3]));
      for (const partner of mine) {
        has.get(club).add(partner);
        for (let i = 0; i <= Math.floor(r() * 3); i++) names.push(join([partner, club, day(Math.floor(r() * 400)).text].concat(week())));
      }
      // no evidence, each with a partner the club may not have
      const other = pick(PARTNERS), good = day(Math.floor(r() * 400)).text;
      if (r() < 0.5) names.push(join([other, club, pick(['13-40-2026', '02-30-2027', '2026-10-30', '']), '3']));
      if (r() < 0.3) names.push(join([other, club, good, '3', 'extra']));
      if (r() < 0.3) names.push(join([other, club]));
      if (r() < 0.5) names.push(join(['', club, good].concat(week())));
      if (r() < 0.3) names.push(club + ' ' + good);
    }
    const input = shuffled(r, names);
    const one = CLUBS.filter(c => has.get(c).size === 1);
    for (const c of CLUBS) tally[has.get(c).size === 1 ? 'one' : has.get(c).size ? 'two' : 'none']++;
    const want = one.slice().sort().map(c => [c, [...has.get(c)][0]]);
    const got = mapOf(input);
    if (got.error || !same(got.got, want)) wrongMaps.push('seed ' + seed + ': ' + (got.error || show(got.got, want)));
    const oracleMap = inward(mapFrom(want));
    for (const club of CLUBS) {
      const d = day(Math.floor(r() * 400)), name = join(['', club, d.text].concat(week()));
      const place = has.get(club).size === 1 ? [[...has.get(club)][0], d.month] : [];
      const p = pathOf(name, oracleMap);
      if (p.error || !same(p.got, place)) wrongPaths.push(JSON.stringify(name) + ': ' + (p.error || show(p.got, place)));
    }
  }
  none('200 generated regions: partnersOf_ holds exactly the clubs with one partner', wrongMaps);
  none('…and with such a map each blank-partner name of a club gives its one partner and month, or []', wrongPaths);
  check('the generated clubs have no partner, one, and two or more', Object.values(tally).every(n => n > 100), JSON.stringify(tally));
}

// ---------------------------------------------------------------- planMoves_
const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);
const plan = (sources, targets) => attempt(planMoves, 'planMoves_', () => planMoves(inward(sources), inward(targets), new CtxDate(NOW), 10));
const pathKey = e => JSON.stringify(e.path === undefined ? [] : Array.from(e.path || ['<not an array>']));
const ids = xs => (xs || []).map(f => (f && typeof f === 'object' ? f.id : f)).sort().join(',');
function norm(p) {
  const L = k => (p && Array.isArray(p[k]) ? p[k] : []);
  return {
    moves: L('moves').map(m => [m.region, m.id, m.name, m.to, ids(m.files), pathKey(m)].join('|')).sort(),
    merges: L('merges').map(m => [m.region, m.id, m.name, m.into, ids(m.files), ids(m.kept), pathKey(m)].join('|')).sort(),
    waiting: L('waiting').map(m => [m.region, m.id, m.name, pathKey(m)].join('|')).sort(),
    refused: L('refused').map(m => [m.region, m.id, m.name, pathKey(m)].join('|')).sort(),
  };
}
const file = (id, name, size, ageMin) => ({ id, name, size, updated: NOW - (ageMin === undefined ? OLD : ageMin) * MIN });
const sub = (id, name, files) => ({ id, name, updated: NOW - OLD * MIN, folders: [], trashed: false, files });

console.log('\nplanMoves_ — the partner from the source folder\'s `partners`, by name AND path (R3, R5)');
{
  const NAME = ' | Bright Stars | 10-30-2026 | 4', PATH = [ALPHA, '2026-10'], pk = JSON.stringify(PATH);
  const run = (targets, o) => {
    o = o || {};
    const src = { id: 'src-africa', name: PREFIX + 'Africa', subfolders: [
      sub('s1', NAME, [file('a', 'IMG_1.jpg', 100, o.ageMin), file('b', 'IMG_2.jpg', 200)])].concat(o.more || []) };
    if (o.partners !== null) src.partners = o.partners || { 'Bright Stars': ALPHA, 'Golden Wings': BETA };
    return plan([src].concat(o.sources || []), Object.assign({ Africa: { id: 'tgt-africa', subfolders: targets } }, o.targets));
  };
  const at = (id, p, files) => ({ id, name: NAME, path: p, files: files || [] });
  const dup = [{ id: 't1', name: 'IMG_1.jpg', size: 100 }];
  const EMPTY = { moves: [], merges: [], waiting: [], refused: [] };
  const CASES = [
    ['not on the Shared Drive yet: a move to its partner and month, under its own name', run([]),
     { moves: ['Africa|s1|' + NAME + '|tgt-africa|a,b|' + pk] }],
    ['once at its place: a merge there, the photo already there kept', run([at('n1', PATH, dup)]),
     { merges: ['Africa|s1|' + NAME + '|n1|b|a|' + pk] }],
    ['only in the region folder (filed there before): that one does not count, a move', run([at('r1', [], dup)]),
     { moves: ['Africa|s1|' + NAME + '|tgt-africa|a,b|' + pk] }],
    ['in the region folder, under another partner and at its place: a merge at its place',
     run([at('r1', []), at('x1', [BETA, '2026-10']), at('n1', PATH)]), { merges: ['Africa|s1|' + NAME + '|n1|a,b||' + pk] }],
    ['twice at its place: refused, with its path', run([at('n1', PATH), at('n2', PATH)]), { refused: ['Africa|s1|' + NAME + '|' + pk] }],
    ['still uploading: waits, with its path', run([], { ageMin: 2 }), { waiting: ['Africa|s1|' + NAME + '|' + pk] }],
    // as before
    ['no `partners`: the region folder, though a subfolder beside it names the partner (the planner works out no map)',
     run([at('r1', [], dup)], { partners: null, more: [sub('s2', ALPHA + ' | Bright Stars | 10-09-2026 | 1', [file('c', 'IMG_3.jpg', 300)])] }),
     { moves: ['Africa|s2|' + ALPHA + ' | Bright Stars | 10-09-2026 | 1|tgt-africa|c|' + pk], merges: ['Africa|s1|' + NAME + '|r1|b|a|[]'] }],
    ['a map without the club: the region folder', run([], { partners: { 'Golden Wings': BETA } }), { moves: ['Africa|s1|' + NAME + '|tgt-africa|a,b|[]'] }],
    ['another region\'s map is not used',
     run([], { partners: null, targets: { Asia: { id: 'tgt-asia', subfolders: [] } },
               sources: [{ id: 'src-asia', name: PREFIX + 'Asia', partners: { 'Bright Stars': BETA },
                           subfolders: [sub('s9', NAME, [file('z', 'IMG_9.jpg', 9)])] }] }),
     { moves: ['Africa|s1|' + NAME + '|tgt-africa|a,b|[]', 'Asia|s9|' + NAME + '|tgt-asia|z|' + JSON.stringify([BETA, '2026-10'])] }],
  ];
  for (const [label, got, want] of CASES) {
    const w = Object.assign({}, EMPTY, want), g = norm(got.got);
    check(label, !got.error && same(g, w), got.error || (same(g, w) ? '' : show(g, w)));
  }
  const s = inward([{ id: 'src-africa', name: PREFIX + 'Africa', partners: { 'Bright Stars': ALPHA },
                      subfolders: [sub('s1', NAME, [file('a', 'IMG_1.jpg', 100)])] }]);
  const t = inward({ Africa: { id: 'tgt-africa', subfolders: [] } });
  const before = JSON.stringify([s, t]);
  touched.length = 0;
  const p = attempt(planMoves, 'planMoves_', () => planMoves(s, t, new CtxDate(NOW), 10));
  check('pure: no Google service touched, its inputs left as they were', !p.error && !touched.length && JSON.stringify([s, t]) === before,
        p.error || touched.join(', '));
}

console.log('\nplanMoves_ — generated runs against the oracle');
{
  const CLUBS = ['Bright Stars', 'Golden Wings', 'River Roots', 'Ocean Lights', 'Silver Voices', 'constructor'];
  const wrong = [], tally = {};
  for (let seed = 1; seed <= 40; seed++) {
    const r = prng(276000 + seed), pick = picker(r);
    let n = 0;
    const id = p => p + (++n);
    const sources = [], targets = {}, want = { moves: [], merges: [], waiting: [], refused: [] };
    for (const region of ['Africa', 'Asia']) {
      const known = CLUBS.filter(() => r() < 0.6).map(c => [c, pick([ALPHA, BETA, GAMMA])]);
      const partnerOf = new Map(known);
      const src = { id: id('src'), name: PREFIX + region, partners: mapFrom(known), subfolders: [] };
      if (seed % 8 === 0) { delete src.partners; partnerOf.clear(); }
      const tgt = { id: 'tgt-' + region, subfolders: [] };
      sources.push(src);
      targets[region] = tgt;
      for (let i = 0; i < 9; i++) {
        const club = pick(CLUBS), d = day(i * 11 + Math.floor(r() * 11)), kind = pick(['blank', 'blank', 'blank', 'own', 'bad date', 'legacy']);
        const own = pick([ALPHA, BETA, DELTA]);
        const name = { 'blank': pick(['', ' ']) + '| ' + club + ' | ' + d.text + ' | ' + (i + 1), 'own': own + ' | ' + club + ' | ' + d.text + ' | ' + (i + 1),
                       'bad date': ' | ' + club + ' | 13-40-2026 | ' + (i + 1), 'legacy': club + ' ' + d.text }[kind];
        const place = kind === 'own' ? [own, d.month] : kind === 'blank' && partnerOf.has(club) ? [partnerOf.get(club), d.month] : [];
        const elsewhere = place.length ? pick([[], [DELTA + ' (old)', d.month], [place[0], '2031-01']]) : [ALPHA, d.month];
        const fresh = r() < 0.1;
        const files = [1, 2].map(k => file(id('f'), 'IMG_' + k + '.jpg', 1000 * k, fresh ? 2 : OLD));
        const s = sub(id('s'), name, files);
        src.subfolders.push(s);
        const put = p => {
          const t = { id: id('t'), name, path: p, files: r() < 0.5 ? [{ id: id('x'), name: 'IMG_1.jpg', size: 1000 }] : [] };
          tgt.subfolders.push(t);
          return t;
        };
        const here = [], sit = pick(['none', 'here', 'elsewhere', 'both', 'twice']);
        if (sit === 'elsewhere' || sit === 'both') put(elsewhere);
        if (sit !== 'none' && sit !== 'elsewhere') here.push(put(place));
        if (sit === 'twice') here.push(put(place));
        const key = JSON.stringify(place);
        const outcome = fresh ? 'waiting' : here.length > 1 ? 'refused' : here.length ? 'merges' : 'moves';
        const tag = (kind === 'blank' ? 'blank ' + (place.length ? 'known ' : 'unknown ') : 'other ') + outcome;
        tally[tag] = (tally[tag] || 0) + 1;
        const isDup = f => here.length === 1 && here[0].files.some(x => x.name === f.name && x.size === f.size);
        const between = outcome === 'moves' ? [tgt.id, ids(files)] :
          outcome === 'merges' ? [here[0].id, ids(files.filter(f => !isDup(f))), ids(files.filter(isDup))] : [];
        want[outcome].push([region, s.id, name].concat(between, key).join('|'));
      }
    }
    const got = plan(sources, targets), g = norm(got.got);
    for (const k of Object.keys(want)) {
      want[k].sort();
      if (!got.error && same(g[k], want[k])) continue;
      const more = g[k].filter(x => !want[k].includes(x)), fewer = want[k].filter(x => !g[k].includes(x));
      wrong.push('seed ' + seed + ' ' + k + ': ' + (got.error || show(more.slice(0, 2), fewer.slice(0, 2))));
    }
  }
  none('40 generated runs: every move, merge, waiting and refused entry has the oracle\'s path', wrong);
  check('they hold each outcome for a blank partner that is known and one that is not',
        ['known', 'unknown'].every(k => ['moves', 'merges', 'waiting', 'refused'].every(o => tally['blank ' + k + ' ' + o] > 2)), JSON.stringify(tally));
}

// ---------------------------------------------------------------- the mover on a fake Drive
/**
 * A trimmed copy of test/drive_sync_layout_test.js's fake Drive (My Drive and one Shared Drive, DriveApp and the
 * advanced service's Files; a list page holds two items; unknown members and forbidden doors throw), plus:
 *   calls   every listing, query, get and write as text, items by their folder names: '<shared|mine> <op> <what> …'
 *   clock   the sandbox's `new Date()` and Date.now(). env.cutAt = n: 3 minutes pass right after the n-th Drive read (past
 *           the half of the run's time budget it may read for, short of the whole); env.cost(op, item): the minutes a read takes
 */
const ROOT = 'drive-root-276';
const REGIONS = ['Africa', 'Asia'];
const TGT = { Africa: 'tgt-africa', Asia: 'tgt-asia' };
const SRC = { Africa: 'src-africa', Asia: 'src-asia' };

function parseDriveQuery(q) {
  const src = String(q), toks = [];
  const re = /\s*(?:'((?:[^'\\]|\\.)*)'|(!=|=|\(|\))|([A-Za-z]+))/y;
  let i = 0;
  while (i < src.length && src.slice(i).trim()) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error('fake Files.list: cannot read the query at "' + src.slice(i, i + 20) + '"');
    i = re.lastIndex;
    toks.push(m[1] !== undefined ? { str: m[1].replace(/\\(.)/g, '$1') } : m[2] ? { op: m[2] } : { word: m[3] });
  }
  let p = 0;
  const fail = what => { throw new Error('fake Files.list: unsupported query (' + what + '): ' + src); };
  const isWord = w => !!toks[p] && toks[p].word !== undefined && toks[p].word.toLowerCase() === w;
  const clause = () => {
    const t = toks[p++];
    if (!t) fail('a term expected');
    if (t.str !== undefined) {
      if (!isWord('in') || !toks[p + 1] || toks[p + 1].word !== 'parents') fail('`in parents` expected');
      p += 2;
      return m => m.parent === t.str;
    }
    const op = toks[p++], v = toks[p++];
    if (!op || (op.op !== '=' && op.op !== '!=') || !v) fail('operator and value');
    const get = { trashed: m => String(m.trashed), name: m => m.name, mimeType: m => (m.isFolder ? FOLDER : 'image/jpeg') }[t.word];
    if (!get) fail('the term ' + JSON.stringify(t));
    const want = t.word === 'trashed' ? v.word : v.str;
    if (want === undefined) fail('the value');
    return op.op === '=' ? m => get(m) === want : m => get(m) !== want;
  };
  const unary = () => {
    if (!(toks[p] && toks[p].op === '(')) return clause();
    p++;
    const e = orExpr();
    if (!toks[p] || toks[p].op !== ')') fail('`)`');
    p++;
    return e;
  };
  const andExpr = () => { let a = unary(); while (isWord('and')) { p++; const l = a, r = unary(); a = m => l(m) && r(m); } return a; };
  function orExpr() { let a = andExpr(); while (isWord('or')) { p++; const l = a, r = andExpr(); a = m => l(m) || r(m); } return a; }
  const test = orExpr();
  if (p !== toks.length) fail('trailing terms');
  return test;
}

function fakeDrive() {
  const items = new Map(), logs = [], calls = [], creates = [];
  const env = { items, logs, calls, creates, clock: { t: NOW }, reads: 0, cutAt: 0, cost: null };
  let n = 0;
  env.add = (parent, name, isFolder, o) => {
    o = o || {};
    const id = o.id || (isFolder ? 'folder-' : 'file-') + (++n);
    const p = parent ? items.get(parent) : null;
    const at = env.clock.t - (o.ageMin === undefined ? OLD : o.ageMin) * MIN;
    // a file in a trashed folder reads trashed, not explicitly: what Jotform wrote in after the mover trashed the folder (#144)
    items.set(id, { id, name, isFolder, parent, size: o.size || 0, trashed: !!(o.trashed || (p && p.trashed)), explicitlyTrashed: !!o.trashed,
                    updatedAt: at, createdAt: at, shared: o.shared !== undefined ? o.shared : !!(p && p.shared) });
    return id;
  };
  env.add(null, 'Photos Shared Drive', true, { id: ROOT, shared: true });
  for (const reg of REGIONS) {
    env.add(ROOT, reg, true, { id: TGT[reg] });
    env.add(null, PREFIX + reg, true, { id: SRC[reg], shared: false });
  }
  const get = id => {
    if (!items.has(id)) throw new Error('File not found: ' + id + ' (fake)');
    return items.get(id);
  };
  const kids = id => [...items.values()].filter(m => m.parent === id);
  /** The names from the region (or source) folder down to the item's parent; the Shared Drive's root left out. */
  env.where = id => {
    const out = [];
    for (let at = get(id).parent; at && at !== ROOT; at = items.get(at).parent) out.unshift(items.get(at).name);
    return out;
  };
  env.kids = kids;
  env.snapshot = () => JSON.stringify([...items.values()].map(m => [m.id, m.name, m.parent, m.trashed]));
  const label = id => env.where(id).concat(get(id).name).join('/');
  const note = (op, id, arg) => calls.push([get(id).shared ? 'shared' : 'mine', op, label(id)].concat(arg || []).join(' '));
  const tick = (op, id) => {
    env.reads++;
    if (env.cutAt && env.reads === env.cutAt) env.clock.t += 3 * MIN;
    if (env.cost) env.clock.t += env.cost(op, get(id)) * MIN;
  };
  const read = (op, id, arg, found) => { note(op, id, arg); tick(op, id); return found; };
  const INTRO = new Set(['toString', 'valueOf', 'toJSON', 'constructor', 'then', 'inspect']);
  const guard = (type, obj) => new Proxy(obj, {
    get(t, k) {
      if (typeof k !== 'string' || INTRO.has(k) || k in t) return t[k];
      return () => { throw new Error('fake ' + type + ' has no ' + k); };
    },
  });
  const iter = (list, api) => {
    let i = 0;
    return guard('Iterator', { hasNext: () => i < list.length, next: () => { tick('next', list[i].id); return api(list[i++].id); } });
  };
  const fileApi = id => guard('File', {
    getId: () => id, getName: () => get(id).name, getSize: () => get(id).size, getLastUpdated: () => new Date(get(id).updatedAt),
    getDateCreated: () => new Date(get(id).createdAt), isTrashed: () => get(id).trashed,
  });
  const folderApi = id => guard('Folder', {
    getId: () => id, getName: () => get(id).name, isTrashed: () => get(id).trashed, getLastUpdated: () => new Date(get(id).updatedAt),
    getDateCreated: () => new Date(get(id).createdAt),
    // DriveApp's doors list what is in the trash too
    getFolders: () => iter(read('folders', id, [], kids(id).filter(k => k.isFolder)), folderApi),
    getFoldersByName: nm => iter(read('named', id, [nm], kids(id).filter(k => k.isFolder && k.name === nm)), folderApi),
    getFiles: () => iter(read('files', id, [], kids(id).filter(k => !k.isFolder)), fileApi),
    getFilesByName: nm => iter(read('files', id, [nm], kids(id).filter(k => !k.isFolder && k.name === nm)), fileApi),
  });
  const rep = m => {
    const r = { id: m.id, name: m.name, mimeType: m.isFolder ? FOLDER : 'image/jpeg', parents: m.parent ? [m.parent] : [], trashed: m.trashed,
                explicitlyTrashed: m.explicitlyTrashed, modifiedTime: new Date(m.updatedAt).toISOString(), createdTime: new Date(m.createdAt).toISOString() };
    if (!m.isFolder) r.size = String(m.size);
    if (m.shared) r.driveId = ROOT;
    return r;
  };
  const allDrives = (m, args) => {
    if (m.shared && !(args && args.supportsAllDrives === true)) throw new Error('File not found: ' + m.id + ' (fake: supportsAllDrives)');
  };
  const Files = guard('Drive.Files', {
    list(args) {
      const test = parseDriveQuery(args.q);
      const named = [...String(args.q).matchAll(/'([^']*)'\s+in\s+parents/g)].map(x => x[1]);
      if (!args.pageToken) {
        calls.push((named.length && named.every(id => !get(id).shared) ? 'mine' : 'shared') + ' list ' + named.map(label).sort().join(' + ') +
                   (/trashed\s*=\s*true/.test(args.q) && !/trashed\s*=\s*false/.test(args.q) ? ' (trash)' : ''));
      }
      tick('list', named[0] || ROOT);
      const all = args.supportsAllDrives === true && args.includeItemsFromAllDrives === true;
      const hits = [...items.values()].filter(m => m.id !== ROOT && (all || !m.shared)).filter(test);
      const start = args.pageToken ? Number(args.pageToken) : 0;
      const out = { files: hits.slice(start, start + 2).map(rep) };
      if (start + 2 < hits.length) out.nextPageToken = String(start + 2);
      return out;
    },
    get(id, args) {
      allDrives(get(id), args);
      return read('get', id, [], rep(get(id)));
    },
    create(resource, media, args) {
      const parent = get(resource.parents[0]);
      if (resource.mimeType !== FOLDER || resource.parents.length !== 1 || !parent.isFolder || parent.trashed) {
        throw new Error('fake Files.create: one live parent folder expected');
      }
      allDrives(parent, args);
      note('create', parent.id, [resource.name]);
      creates.push(resource.name);
      return rep(get(env.add(parent.id, resource.name, true, { ageMin: 0 })));
    },
    update(resource, id, media, args) {
      const m = get(id), to = args && args.addParents ? get(args.addParents) : null;
      if (Object.keys(resource || {}).some(k => k !== 'trashed')) throw new Error('fake Files.update: only `trashed` may change, nothing is renamed');
      note('update', id, [JSON.stringify(resource || {}), to ? '-> ' + label(to.id) : '']);
      if (to) {
        allDrives(to, args);
        if (m.isFolder || !to.isFolder || to.trashed || args.removeParents !== m.parent) {
          throw new Error('fake Files.update: a file from its parent into a live folder expected');
        }
        get(m.parent).updatedAt = to.updatedAt = env.clock.t;
        m.parent = to.id;
        m.shared = to.shared;
      }
      if (resource && resource.trashed !== undefined) {
        m.trashed = m.explicitlyTrashed = resource.trashed;
        for (const k of kids(id)) k.trashed = resource.trashed;
      }
      return rep(m);
    },
  });
  const props = {};
  for (const reg of REGIONS) {
    props['SOURCE_FOLDER_' + reg.toUpperCase()] = SRC[reg];
    props['TARGET_FOLDER_' + reg.toUpperCase()] = TGT[reg];
  }
  const say = (...a) => logs.push(a.map(String).join(' '));
  env.globals = {
    console: { log: say, info: say, warn: say, error: say },
    DriveApp: guard('DriveApp', { getFolderById: id => folderApi(get(id).id) }),
    Drive: guard('Drive', { Files }),
    PropertiesService: guard('PropertiesService', {
      getScriptProperties: () => guard('Properties', { getProperty: k => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null) }) }),
    LockService: guard('LockService', { getScriptLock: () => guard('Lock', { tryLock: () => true, releaseLock: () => undefined }) }),
  };
  return env;
}

/** One run in a fresh sandbox on the fake clock: {threw, text (the log), calls}. */
function runMover(env, entry) {
  const log = env.logs.length, from = env.calls.length;
  let threw = '';
  env.reads = 0;
  try {
    const c = loadGs.sandbox(GS, env.globals);
    c.__fakeClock = () => env.clock.t;
    vm.runInContext('(function () { const R = Date, now = __fakeClock; class FakeDate extends R {' +
                    ' constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } }' +
                    ' Date = FakeDate; })(); delete globalThis.__fakeClock;', c);
    vm.runInContext(entry + '();', c, { timeout: 20000 });
  } catch (e) { threw = String(e && e.message || e); }
  return { threw, text: env.logs.slice(log).join('\n'), calls: env.calls.slice(from) };
}

/**
 * Submission subfolders put in My Drive in the order given, [region, kind, name, want]. kind: 'live' (one settled photo),
 * 'uploading' (its photo 2 minutes old), 'emptied' (live, what a move left), 'trash' (in the trash, emptied) or 'rescue' (in the
 * trash, a photo written in since). want: '<Partner>/<YYYY-MM>', NO_PARTNER (directly in the region folder, with that line in
 * the log), ROOT_ONLY (there, with none) or WAITS (stays in My Drive).
 */
const NO_PARTNER = 'NO_PARTNER', ROOT_ONLY = 'the region folder', WAITS = 'waits';
function seedSubs(env, subs) {
  return subs.map(([region, kind, name, want]) => {
    const binned = kind === 'trash' || kind === 'rescue', ageMin = kind === 'uploading' ? 2 : OLD;
    const id = env.add(SRC[region], name, true, { trashed: binned });
    const row = { region, kind, name, want, id, photo: null };
    if (kind === 'live' || kind === 'uploading' || kind === 'rescue') {
      row.photo = env.add(id, 'IMG_' + (1000 + env.items.size) + '.jpg', false, { size: 5000 + env.items.size, ageMin });
    }
    return row;
  });
}
const placeOf = row => [row.region].concat(row.want.includes('/20') ? row.want.split('/') : [], row.name);
const isPlace = row => !!row.want && row.want.includes('/20');
/** Where a NO_PARTNER line says to move it by hand (R6), the month from the name's one date, MM-DD-YYYY. */
const byHand = row => row.region + '/<Partner>/' + row.name.replace(/^.*\| *(\d\d)-\d\d-(\d{4}).*$/, '$2-$1');

/** What is wrong after a run. o.dry: a dry run; o.cut: its reading may have stopped early, so any subfolder may still wait. */
function judge(env, rows, run, o) {
  o = o || {};
  const wrong = [], lines = run.text.split('\n');
  if (run.threw) wrong.push('the run ended with an error: ' + run.threw);
  if (/IMG_\d/.test(run.text + run.threw)) wrong.push('the log names a photo');
  for (const row of rows) {
    if (!row.photo) continue;
    const tag = row.region + ' ' + JSON.stringify(row.name) + ': ';
    const flags = lines.filter(l => l.includes('NO_PARTNER') && l.includes(row.region) && l.includes(row.name)), flagged = flags.length;
    const m = env.items.get(row.photo), at = env.where(row.photo), home = [PREFIX + row.region, row.name];
    const stayed = same(at, home);
    if (o.dry) {
      const would = lines.filter(l => /\bwould (move|merge)\b/.test(l) && l.includes('"' + row.name + '"'));
      const to = row.region + '/' + row.want;
      if (isPlace(row) && !o.cut && !would.some(l => l.includes(to))) wrong.push(tag + 'no would-move line to ' + to + ': ' + JSON.stringify(would));
      if (isPlace(row) && o.cut && would.some(l => !l.includes(to))) wrong.push(tag + 'planned elsewhere than ' + to + ': ' + JSON.stringify(would));
    } else if (row.want === WAITS) {
      if (!stayed) wrong.push(tag + 'moved to ' + at.join(' / ') + ', it should wait');
    } else if (!(o.cut && stayed) && (!same(at, placeOf(row)) || m.trashed)) {
      wrong.push(tag + 'its photo is in ' + at.join(' / ') + (m.trashed ? ' (in the trash)' : '') + ', not in ' + placeOf(row).join(' / '));
    }
    if (row.want !== NO_PARTNER && flagged) wrong.push(tag + 'a NO_PARTNER line');
    if (row.want === NO_PARTNER && flagged !== 1 && !(o.cut && (o.dry || stayed))) wrong.push(tag + flagged + ' NO_PARTNER line(s), not one');
    if (row.want === NO_PARTNER && flags.some(l => !l.includes(byHand(row)))) wrong.push(tag + 'its NO_PARTNER line does not name ' + byHand(row));
  }
  // two folders of one name at one place: one of them was made without looking there first
  const seen = new Set();
  for (const m of env.items.values()) {
    if (!m.shared || !m.isFolder || m.trashed) continue;
    const key = m.parent + ' ' + m.name;
    if (seen.has(key) && !o.twins) wrong.push('two folders "' + m.name + '" in ' + env.where(m.id).join(' / '));
    seen.add(key);
  }
  return wrong;
}

console.log('\npreviewMoves and moveSettledPhotos — where a blank-partner subfolder goes, and the log (R4, R5, R6, R9)');
{
  const BLANK = ' | Bright Stars | 10-30-2026 | 4';
  const filler = i => DELTA + ' | Morning Flames | ' + day(i).text + ' | ' + (i + 1);
  const CASES = [
    ['known from a live subfolder listed after it',
     [['Africa', 'live', BLANK, ALPHA + '/2026-10'], ['Africa', 'live', ALPHA + ' | Bright Stars | 11-06-2026 | 5', ALPHA + '/2026-11']]],
    ['known from a live subfolder listed before it; no space before the first `|`',
     [['Africa', 'live', GAMMA + ' | Golden Wings | 10-09-2026 | 1', GAMMA + '/2026-10'],
     ['Africa', 'live', '| Golden Wings | 11-06-2026 | 5', GAMMA + '/2026-11']]],
    ['known from an emptied live subfolder only', [['Africa', 'live', BLANK, ALPHA + '/2026-10'],
      ['Africa', 'emptied', ALPHA + ' | Bright Stars | 10-09-2026 | 1']]],
    ['known from one still uploading only', [['Africa', 'live', BLANK, ALPHA + '/2026-10'],
      ['Africa', 'uploading', ALPHA + ' | Bright Stars | 10-09-2026 | 1', WAITS]]],
    ['known only from the last of the emptied subfolders in the trash (Drive lists them over several pages)',
     [['Africa', 'live', BLANK, ALPHA + '/2026-10']].concat([0, 1, 2, 3, 4].map(i => ['Africa', 'trash', filler(i)]),
                                                           [['Africa', 'trash', ALPHA + ' | Bright Stars | 10-09-2026 | 1']])],
    ['special events: a blank week, and none',
     [['Asia', 'live', '| Bright Stars | 12-05-2026 | ', BETA + '/2026-12'], ['Asia', 'live', ' | Bright Stars | 01-15-2027', BETA + '/2027-01'],
      ['Asia', 'trash', BETA + ' | Bright Stars | 10-09-2026']]],
    ['two partners, both live', [['Africa', 'live', ALPHA + ' | Bright Stars | 10-09-2026 | 1', ALPHA + '/2026-10'], ['Africa', 'live', BLANK, NO_PARTNER],
                                 ['Africa', 'live', BETA + ' | Bright Stars | 10-16-2026 | 2', BETA + '/2026-10']]],
    ['two partners, one live and one in the trash',
     [['Africa', 'live', BLANK, NO_PARTNER], ['Africa', 'live', ALPHA + ' | Bright Stars | 10-09-2026 | 1', ALPHA + '/2026-10'],
      ['Africa', 'trash', BETA + ' | Bright Stars | 10-02-2026 | 1']]],
    ['two partners, the first one again after the second',
     [['Africa', 'live', BLANK, NO_PARTNER], ['Africa', 'trash', ALPHA + ' | Bright Stars | 10-02-2026 | 1'],
      ['Africa', 'trash', BETA + ' | Bright Stars | 10-09-2026 | 2'], ['Africa', 'trash', ALPHA + ' | Bright Stars | 10-16-2026 | 3']]],
    ['no other subfolder of the club; a legacy name and one with no real date beside it get no NO_PARTNER line',
     [['Africa', 'live', BLANK, NO_PARTNER], ['Africa', 'live', ALPHA + ' | Golden Wings | 10-09-2026 | 1', ALPHA + '/2026-10'],
      ['Africa', 'live', 'Evening Lights 10-29-2026', ROOT_ONLY], ['Africa', 'live', ' | Golden Wings | 02-30-2026 | 3', ROOT_ONLY],
      ['Africa', 'live', ' | Golden Wings', ROOT_ONLY], ['Africa', 'live', BETA + ' | River Roots | 13-40-2026 | 3', ROOT_ONLY]]],
    ['only names that are no evidence: no real date, five parts, other capitals',
     [['Africa', 'live', BLANK, NO_PARTNER], ['Africa', 'trash', ALPHA + ' | Bright Stars | 13-40-2026 | 1'],
      ['Africa', 'trash', ALPHA + ' | Bright Stars | 10-09-2026 | 1 | extra'], ['Africa', 'trash', ALPHA + ' | bright stars | 10-09-2026 | 1']]],
    ['the region read first knows the club, the second does not',
     [['Africa', 'live', ALPHA + ' | Bright Stars | 10-09-2026 | 1', ALPHA + '/2026-10'], ['Asia', 'live', BLANK, NO_PARTNER]]],
    ['the region read second knows the club, the first does not',
     [['Africa', 'live', BLANK, NO_PARTNER], ['Asia', 'live', ALPHA + ' | Bright Stars | 10-09-2026 | 1', ALPHA + '/2026-10']]],
    ['each region has a club of that name, under its own partner',
     [['Africa', 'live', BLANK, ALPHA + '/2026-10'], ['Africa', 'trash', ALPHA + ' | Bright Stars | 10-09-2026 | 1'],
      ['Asia', 'live', BLANK, BETA + '/2026-10'], ['Asia', 'trash', BETA + ' | Bright Stars | 10-09-2026 | 1']]],
    ['the rescue: in the trash with a photo, known from a live one', [['Africa', 'rescue', BLANK, ALPHA + '/2026-10'],
      ['Africa', 'emptied', ALPHA + ' | Bright Stars | 10-09-2026 | 1']]],
    ['the rescue: known only from the last of 26 in the trash; another club\'s with no partner known',
     [['Africa', 'rescue', BLANK, ALPHA + '/2026-10'], ['Africa', 'rescue', ' | Silver Voices | 11-02-2026 | 5', NO_PARTNER]]
       .concat(Array.from({ length: 23 }, (_, i) => ['Africa', 'trash', filler(i)]), [['Africa', 'trash', ALPHA + ' | Bright Stars | 10-09-2026 | 1']])],
    ['a club called constructor: with no partner known, and with one',
     [['Africa', 'live', ' | constructor | 10-30-2026 | 4', NO_PARTNER], ['Asia', 'live', ' | constructor | 10-30-2026 | 4', BETA + '/2026-10'],
      ['Asia', 'trash', BETA + ' | constructor | 10-09-2026 | 1']]],
  ];
  for (const [label, subs] of CASES) {
    const env = fakeDrive(), rows = seedSubs(env, subs), before = env.snapshot();
    const dry = judge(env, rows, runMover(env, 'previewMoves'), { dry: true });
    if (env.snapshot() !== before) dry.push('the dry run changed the Drive');
    none(label + ': the dry run\'s log', dry);
    none(label + ': filed there by the real run, and its log', judge(env, rows, runMover(env, 'moveSettledPhotos')));
  }
}

console.log('\npreviewMoves and moveSettledPhotos — no partner known, and nothing filed this run: no NO_PARTNER line (R6)');
{
  const NAME = ' | Bright Stars | 10-30-2026 | 4', FILED = ' | Golden Wings | 11-06-2026 | 5';
  /** `count` folders of its name directly in the region folder, each holding a photo of the same name and size. */
  const there = (env, row, count) => {
    const photo = env.items.get(row.photo);
    for (let i = 0; i < count; i++) env.add(env.add(TGT.Africa, NAME, true), photo.name, false, { size: photo.size });
  };
  const CASES = [
    ['still uploading: it waits', 'uploading', 0, /\bwaiting\b/],
    ['its name twice in the region folder already: refused', 'live', 2, /\bREFUSED\b/],
    ['its only photo already in the folder of its name in the region folder: kept, nothing moves', 'live', 1, /\bmerge\b.*\b0 file\(s\) in, 1 kept\b/],
  ];
  for (const [label, kind, count, how] of CASES) {
    const env = fakeDrive();
    // beside it, one that is filed in the region folder and has its line
    const rows = seedSubs(env, [['Africa', kind, NAME, WAITS], ['Africa', 'live', FILED, NO_PARTNER]]);
    there(env, rows[0], count);
    for (const [entry, dry] of [['previewMoves', true], ['moveSettledPhotos', false]]) {
      const run = runMover(env, entry);
      const said = run.text.split('\n').some(l => l.includes('"' + NAME + '"') && how.test(l));
      none(label + ', ' + entry, judge(env, rows, run, { dry, twins: true }).concat(said ? [] : ['the log does not say so: ' + run.text]));
    }
  }
}

console.log('\nmoveSettledPhotos — into the folders already there (R5)');
{
  const N1 = ' | Bright Stars | 10-30-2026 | 4', N2 = ' | Bright Stars | 10-16-2026 | 2',
        N3 = ' | Golden Wings | 10-30-2026 | 4', N4 = ' | Ocean Lights | 10-30-2026 | 4';
  const env = fakeDrive();
  const month = env.add(env.add(TGT.Africa, ALPHA, true), '2026-10', true);
  const there = env.add(month, N1, true), atRoot = env.add(TGT.Africa, N1, true), known = env.add(TGT.Africa, N3, true);
  env.add(there, 'IMG_7001.jpg', false, { size: 7001 });
  env.add(atRoot, 'IMG_7002.jpg', false, { size: 7002 });
  for (const k of [1, 2]) env.add(TGT.Africa, DELTA, true, { ageMin: OLD + k });   // two partner folders of one name
  const rows = seedSubs(env, [['Africa', 'live', N1, ALPHA + '/2026-10'], ['Africa', 'live', N2, ALPHA + '/2026-10'], ['Africa', 'live', N3, NO_PARTNER],
                              ['Africa', 'live', N4, WAITS], ['Africa', 'trash', ALPHA + ' | Bright Stars | 10-09-2026 | 1'],
                              ['Africa', 'trash', DELTA + ' | Ocean Lights | 10-09-2026 | 1']]);
  const kept = env.add(rows[0].id, 'IMG_7001.jpg', false, { size: 7001 });   // already at its place
  const second = env.add(rows[0].id, 'IMG_7002.jpg', false, { size: 7002 });   // only in the region folder's: does not count
  const dry = runMover(env, 'previewMoves'), run = runMover(env, 'moveSettledPhotos');
  const merging = dry.text.split('\n').some(l => /would merge/.test(l) && l.includes(N1) && l.includes('Africa/' + ALPHA + '/2026-10'));
  none('the dry run: a merge at its place, one new folder there, one merge in the region folder',
       judge(env, rows, dry, { dry: true, twins: true }).concat(merging ? [] : ['no would-merge line for the first']));
  none('the real run: each photo at its place', judge(env, rows, run, { twins: true }));
  const parent = id => env.items.get(id).parent;
  check('the merge goes into the folder of its name at its partner and month; the one in the region folder does not count and is left alone',
        parent(rows[0].photo) === there && parent(second) === there && parent(kept) === rows[0].id && env.kids(atRoot).length === 1,
        env.where(rows[0].photo).join(' / ') + '; ' + env.where(second).join(' / '));
  check('no partner known, its name already in the region folder: merged into that folder, as today',
        parent(rows[2].photo) === known, env.where(rows[2].photo).join(' / '));
  check('its partner\'s and month\'s folders are reused: the only folder made is the one of its own name', same(env.creates, [N2]), JSON.stringify(env.creates));
  const refusal = run.text.split('\n').filter(l => /refus/i.test(l) && l.includes(N4) && l.includes(DELTA));
  check('two folders of its partner\'s name: refused and logged, like any layout name', refusal.length === 1, JSON.stringify(refusal));

  // a live one and one in the trash of the same blank-partner name: one per run, the second merges with the first
  const twice = fakeDrive();
  const pair = seedSubs(twice, [['Asia', 'live', N1, BETA + '/2026-10'], ['Asia', 'rescue', N1, BETA + '/2026-10'],
  ['Asia', 'trash', BETA + ' | Bright Stars | 10-09-2026 | 1']]);
  const first = judge(twice, pair, runMover(twice, 'moveSettledPhotos'), { cut: true });
  const waiting = pair.filter(p => p.photo && twice.where(p.photo)[0] !== 'Asia').length;
  twice.clock.t += 15 * MIN;
  none('two subfolders of one blank-partner name (live, in the trash): one moves, the other merges with it on the next run',
       first.concat(waiting === 1 ? [] : [waiting + ' waited, not one'], judge(twice, pair, runMover(twice, 'moveSettledPhotos'))));
}

console.log('\nthe mover — generated regions against the oracle: any order, live and in the trash (R4, R6, R9)');
{
  const CLUBS = ['Bright Stars', 'bright stars', 'Golden Wings', 'River Roots - ' + BETA, 'constructor'];
  const wrongDry = [], wrongRun = [], tally = { known: 0, none: 0, two: 0 };
  for (let seed = 1; seed <= 25; seed++) {
    const r = prng(2760 + seed), pick = picker(r);
    let k = 0;
    const days = shuffled(r, Array.from({ length: 90 }, (_, i) => i));   // a day each: no name is part of another
    const subs = [];
    for (const region of REGIONS) {
      for (const club of CLUBS) {
        const mine = shuffled(r, [ALPHA, BETA, GAMMA]).slice(0, pick([0, 1, 1, 2]));
        for (const partner of mine) {
          for (let i = 0; i <= Math.floor(r() * 2); i++) {
            const d = day(days[k++]);
            subs.push([region, pick(['live', 'emptied', 'trash', 'trash']), partner + ' | ' + club + ' | ' + d.text + ' | ' + k, partner + '/' + d.month]);
          }
        }
        const d = day(days[k++]);
        subs.push([region, pick(['live', 'live', 'rescue']), pick(['', ' ']) + '| ' + club + ' | ' + d.text + pick(['', ' | ', ' | ' + k]),
                   mine.length === 1 ? mine[0] + '/' + d.month : NO_PARTNER]);
        tally[mine.length === 1 ? 'known' : mine.length ? 'two' : 'none']++;
        if (r() < 0.3) subs.push([region, 'live', DELTA + ' | ' + club + ' | 02-30-2026 | ' + (++k), ROOT_ONLY]);
      }
    }
    const env = fakeDrive(), rows = seedSubs(env, shuffled(r, subs));
    wrongDry.push(...judge(env, rows, runMover(env, 'previewMoves'), { dry: true }).map(x => 'seed ' + seed + ' ' + x));
    wrongRun.push(...judge(env, rows, runMover(env, 'moveSettledPhotos')).map(x => 'seed ' + seed + ' ' + x));
  }
  none('25 generated Drives, the dry run: each place and each NO_PARTNER line', wrongDry);
  none('25 generated Drives, the real run: each photo at its place, each NO_PARTNER line', wrongRun);
  check('they hold clubs with one partner, none and two', Object.values(tally).every(n => n > 20), JSON.stringify(tally));
}

console.log('\nthe mover — asks Drive nothing new (R7)');
{
  // the same Drive twice: the partner missing from the names of MARKED, and in them
  const MARKED = [[ALPHA, ' | Bright Stars | 10-30-2026 | 4'], [ALPHA, ' | Bright Stars | 10-16-2026 | 2'], [BETA, ' | Golden Wings | 10-30-2026 | 4'],
                  [ALPHA, ' | Bright Stars | 11-06-2026 | '], [ALPHA, ' | Silver Voices | 10-30-2026 | 4'], [DELTA, ' | Ocean Lights | 10-30-2026']];
  const LEGACY = 'Evening Lights 10-29-2026';
  const world = blank => {
    const env = fakeDrive(), nm = i => (blank ? '' : MARKED[i][0]) + MARKED[i][1];
    const month = env.add(env.add(TGT.Africa, ALPHA, true), '2026-10', true);
    env.add(env.add(month, nm(0), true), 'IMG_7001.jpg', false, { size: 7001 });
    seedSubs(env, [['Africa', 'live', nm(0)], ['Africa', 'live', nm(1)], ['Africa', 'live', nm(2)], ['Africa', 'live', nm(3)],
                   ['Africa', 'live', BETA + ' | Golden Wings | 10-02-2026 | 1'], ['Africa', 'emptied', ALPHA + ' | Bright Stars | 10-02-2026 | 1'],
                   ['Africa', 'live', LEGACY],
                   ['Africa', 'rescue', nm(4)], ['Africa', 'trash', ALPHA + ' | Silver Voices | 10-02-2026 | 1'], ['Asia', 'live', nm(5)],
                   ['Asia', 'trash', DELTA + ' | Ocean Lights | 10-02-2026']]);
    return env;
  };
  /** A call with the partner taken out of the names of MARKED, the folders of one query in one order. */
  const bare = call => {
    const text = MARKED.reduce((t, [partner, blank]) => t.split(partner + blank).join(blank), call);
    const m = /^(mine|shared) list (.*?)( \(trash\))?$/.exec(text);
    return m ? m[1] + ' list ' + m[2].split(' + ').sort().join(' + ') + (m[3] || '') : text;
  };
  const diff = (got, want) => {
    const left = want.map(bare), extra = [];
    for (const x of got.map(bare)) { const i = left.indexOf(x); if (i < 0) extra.push('more: ' + x); else left.splice(i, 1); }
    return extra.concat(left.map(x => 'fewer: ' + x));
  };
  // written out by hand: each partner and month folder looked up once by name, then the subfolder's own name there, then the files of the one found
  const af = 'Africa/' + ALPHA, B = MARKED.map(x => x[1]);
  const SHARED = ['named Africa ' + ALPHA, 'named ' + af + ' 2026-10', 'named ' + af + '/2026-10 ' + B[0], 'files ' + af + '/2026-10/' + B[0],
                  'named ' + af + '/2026-10 ' + B[1], 'named Africa ' + BETA, 'named ' + af + ' 2026-11', 'named Africa ' + LEGACY,
                  'named ' + af + '/2026-10 ' + B[4],
                  'named Asia ' + DELTA].map(x => 'shared ' + x);
  const S = PREFIX + 'Africa', A = PREFIX + 'Asia';
  const live = [B[0], B[1], B[2], B[3], BETA + ' | Golden Wings | 10-02-2026 | 1', ALPHA + ' | Bright Stars | 10-02-2026 | 1', LEGACY]
    .map(x => S + '/' + x).concat(A + '/' + B[5]);
  const MINE = ['folders ' + S, 'folders ' + A, 'list ' + S + ' (trash)', 'list ' + A + ' (trash)',
                'list ' + S + '/' + B[4] + ' + ' + S + '/' + ALPHA + ' | Silver Voices | 10-02-2026 | 1 (trash)',
                'list ' + A + '/' + DELTA + ' | Ocean Lights | 10-02-2026 (trash)']
    .concat(...live.map(x => ['files ' + x, 'folders ' + x])).map(x => 'mine ' + x);
  const dry = runMover(world(true), 'previewMoves'), today = runMover(world(false), 'previewMoves');
  const on = (run, where) => run.calls.filter(c => c.startsWith(where));
  none('the partner in each name, the dry run: the calls to Drive written out here (the control)', diff(today.calls, SHARED.concat(MINE)));
  none('the partner blank, the dry run on the Shared Drive: the same, each partner, month and own name looked up once', diff(on(dry, 'shared'), SHARED));
  none('…and in My Drive the same: each source folder\'s subfolders listed once live and once in the trash, each live one read once (T1)',
       diff(on(dry, 'mine'), MINE));
  const [a, b] = [true, false].map(blank => runMover(world(blank), 'moveSettledPhotos'));
  none('the real run: the same calls to Drive, reads and writes, as with the partner in each name', (a.threw ? [a.threw] : []).concat(diff(a.calls, b.calls)));
}

console.log('\nthe mover — cut short by its time budget (R8)');
for (const blank of [false, true]) {
  // blank false, the control: the partner in every name, which the mover files today. The cuts, the clock and the bound are the same
  const what = blank ? 'the partner blank' : 'the control, the partner in every name';
  const nm = (partner, rest) => (blank ? '' : partner) + rest;
  const G1 = nm(BETA, ' | Golden Wings | 11-06-2026 | 5'), R1 = nm(BETA, ' | River Roots | 10-30-2026 | 4');
  // the evidence comes last: Bright Stars' in the trash, Golden Wings' the last live one, River Roots' second partner in the trash
  const SUBS = [['Africa', 'live', nm(ALPHA, ' | Bright Stars | 10-30-2026 | 4'), ALPHA + '/2026-10'], ['Africa', 'live', G1, BETA + '/2026-11'],
                ['Africa', 'live', R1, blank ? NO_PARTNER : BETA + '/2026-10'],
                ['Africa', 'live', ALPHA + ' | Silver Voices | 10-02-2026 | 1', ALPHA + '/2026-10'], ['Africa', 'live', 'Evening Lights 10-29-2026', ROOT_ONLY],
                ['Africa', 'live', ALPHA + ' | River Roots | 10-09-2026 | 1', ALPHA + '/2026-10'],
                ['Africa', 'live', BETA + ' | Golden Wings | 10-09-2026 | 1', BETA + '/2026-10'],
                ['Africa', 'rescue', nm(GAMMA, ' | Ocean Lights | 10-16-2026 | 3'), GAMMA + '/2026-10'],
                ['Africa', 'trash', DELTA + ' | Morning Flames | 10-02-2026 | 1'],
                ['Africa', 'trash', BETA + ' | River Roots | 10-02-2026 | 1'], ['Africa', 'trash', GAMMA + ' | Ocean Lights | 10-02-2026 | 1'],
                ['Africa', 'trash', ALPHA + ' | Bright Stars | 10-02-2026 | 1'],
                ['Asia', 'live', nm(DELTA, ' | Bright Stars | 12-04-2026 | 9'), DELTA + '/2026-12'], ['Asia', 'trash', DELTA + ' | Bright Stars | 10-02-2026 | 1']];
  const world = () => {
    const env = fakeDrive();
    // already on the Shared Drive: Golden Wings' folder at its place, River Roots' directly in the region folder
    env.add(env.add(env.add(env.add(TGT.Africa, BETA, true), '2026-11', true), G1, true), 'IMG_7001.jpg', false, { size: 7001 });
    env.add(TGT.Africa, R1, true);
    return { env, rows: seedSubs(env, SUBS) };
  };
  const again = x => !/: 0 NO_PARTNER line/.test(x);   // a subfolder an earlier run filed has its line in that run's log
  for (const entry of ['previewMoves', 'moveSettledPhotos']) {
    const dry = entry === 'previewMoves';
    const whole = world(), run = runMover(whole.env, entry), reads = whole.env.reads;
    const wrong = judge(whole.env, whole.rows, run, { dry }).map(x => 'not cut: ' + x), after = [];
    let stopped = 0, waited = 0;
    for (let n = 1; n <= reads; n++) {
      const { env, rows } = world();
      env.cutAt = n;
      const r = runMover(env, entry);
      if (/TIME_BUDGET/.test(r.text)) stopped++;
      wrong.push(...judge(env, rows, r, { dry, cut: true }).map(x => 'cut after read ' + n + ': ' + x));
      if (dry) continue;
      if (rows.slice(0, 3).some(x => env.where(x.photo)[0] !== x.region)) waited++;
      env.cutAt = 0;
      env.clock.t += 15 * MIN;
      after.push(...judge(env, rows, runMover(env, entry)).filter(again).map(x => 'cut after read ' + n + ', then: ' + x));
    }
    none(what + ', ' + entry + ', 3 minutes gone after the n-th read of Drive, for every n: each subfolder at its one place or waiting', wrong);
    if (!dry) none('…and the next run files what waited, every photo at its place', after);
    check('…the cuts do stop the reading (TIME_BUDGET)' + (dry ? '' : ', with one of the first three subfolders waiting'), stopped > 10 && (dry || waited > 0),
          stopped + ' of ' + reads + ' runs stopped' + (dry ? '' : ', ' + waited + ' with one waiting'));
  }

  // T2: every listing of a subfolder's files takes a minute, so a run reads two or three; the first three come first every run
  const { env, rows } = world();
  env.cost = (op, item) => ((op === 'files' && !item.shared) || (op === 'list' && item.parent) ? 1 : 0);
  const wrong = [];
  let runs = 0;
  for (; runs < 30 && rows.some(x => x.photo && env.where(x.photo)[0] !== x.region); runs++) {
    wrong.push(...judge(env, rows, runMover(env, 'moveSettledPhotos'), { cut: true }).filter(again).map(x => 'run ' + (runs + 1) + ': ' + x));
    env.clock.t += 15 * MIN;
  }
  const label = what + ', a slow Drive (a minute a subfolder), a run every 15 minutes: within 30 runs every photo is at its place, none ever elsewhere (T2)';
  if (!wrong.length && runs < 30) check(label, true, runs + ' runs');
  else none(label, wrong.concat(rows.filter(x => x.photo && env.where(x.photo)[0] !== x.region)
    .map(x => 'never filed: ' + x.region + ' ' + JSON.stringify(x.name))));
}

finish();
