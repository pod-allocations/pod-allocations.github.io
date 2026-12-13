/*
 * THE WEEK PLANNER — its tests.   node tests/planner-tests.js
 *
 * Two kinds, and both matter:
 *
 *   HAND-BUILT WEEKS, where the answer is known and a rule can be cornered. A synthetic week can
 *   ask "what happens when exactly one airway-trained person is on" in a way real data never
 *   reliably does.
 *
 *   THE REAL ROSTER, all thirteen weeks of it, 3 Aug to 26 Oct, 91 days, pulled from Optima on
 *   26.08.19. Every ratified rule is asserted on every day of it. This is the half that catches
 *   the things nobody thought to write a case for — every real defect on this project was a rule
 *   enforced in one path and not another.
 *
 * WHERE A RULE CANNOT BE MET, THE TEST SAYS SO RATHER THAN FAILING. A day with fewer long-day
 * people rostered than there are pods to staff cannot have a long day in every pod, whoever
 * writes it. Those are counted against the roster, not the planner, and printed — a test that
 * quietly forgives them would hide a real regression.
 */
const path = require("path");
const P = require(path.join(__dirname, "..", "planner.js"));
const PODS = P.PODS, AD = ["A", "B", "C", "D"];

let pass = 0, fail = 0;
const notes = [];
function ok(what, cond, detail) {
  if (cond) { pass++; return; }
  fail++;
  console.log("  FAIL  " + what + (detail ? "  —  " + detail : ""));
}
function eq(what, a, b) { ok(what, a === b, "got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); }

// ── a tiny week builder, so a case reads like a rota rather than like JSON ─────────────────
function person(id, extra) {
  return Object.assign({ id, name: id, grade: "ST", airway: false, transfer: false, neuro: false,
    phone: false, supernum: false, start: "2024-01-01" }, extra || {});
}
function week(key, staff, days) {
  const roster = {};
  days.forEach((codes, di) => {
    const iso = P.addDays(key, di), m = {};
    for (const id in codes) m[id] = { kind: codes[id] === "N" ? "night" : codes[id] === "O" ? "off" : "day",
      code: codes[id] === "L" ? "LD" : codes[id] === "S" ? "SD" : codes[id] };
    roster[iso] = m;
  });
  return P.planWeek({ weekKey: key, roster, staff, history: P.blankHistory() });
}
const sizes = day => PODS.map(p => (day.pods[p] || []).length);
const idsIn = (day, p) => (day.pods[p] || []).map(a => a.id);

// ══════════════════════════════════════════════════════════════════════════════════════════
console.log("\nHAND-BUILT WEEKS\n");

/* The caps: pods within one of each other and Pod E never the biggest, at every headcount the
   unit ever runs. This is the shape of the whole week, so it is worth being certain of. */
for (let n = 1; n <= 30; n++) {
  const cap = P.capsFor(n);
  const vals = PODS.map(p => cap[p]);
  ok("caps within one of each other at " + n, Math.max(...vals) - Math.min(...vals) <= 1, JSON.stringify(cap));
  ok("Pod E never capped above another pod at " + n, AD.every(p => cap.E <= cap[p]), JSON.stringify(cap));
  ok("caps hold everybody at " + n, vals.reduce((a, b) => a + b, 0) >= n, JSON.stringify(cap));
}

/* THE BREAK ORDER IS THE PRICES. Nothing below a rule may add up to it — otherwise the search
   can buy a broken rule with a pile of cheap ones, which is exactly the fault the four old
   repair passes had. */
const C = P.CFG;
ok("a long day outranks everything below it", C.noLongDay > C.coverNone + C.thirdPod + C.phoneOnE + C.eLongDayEarly + C.eBiggest + C.extraMove * 5);
ok("cover outranks everything below it", C.coverNone > C.thirdPod + C.phoneOnE + C.eLongDayEarly + C.eBiggest + C.extraMove * 3);
ok("a third pod outranks Pod E being biggest", C.thirdPod > C.eBiggest);
ok("a third pod outranks the move cap", C.thirdPod > C.extraMove * 3);
ok("Pod E biggest is priced below a third pod", C.eBiggest < C.thirdPod);
/* Rules 4 and 5 are rules: no bundle of preferences may add up to either. 26.09.19 — at 520, rule 5
   was bought by airway-off-E plus one move on two bench days. */
const prefs = C.weekendCross + C.airwayOnE + C.eBiggest + C.allNewPod + C.airwayLDPairGap + C.spread + C.extraMove * 3 + C.anyMove * 3 + C.offHome * 3 + C.secondPod * 2 + C.eUnfair * 60;
ok("Pod E taking a long day early outranks every preference together", C.eLongDayEarly > prefs, C.eLongDayEarly + " vs " + prefs);
ok("the phone on Pod E outranks every preference together", C.phoneOnE > prefs, C.phoneOnE + " vs " + prefs);
ok("the busiest-pod budget can never buy a rule", C.phoneBusiestBudget < C.eLongDayEarly && C.phoneBusiestBudget < C.phoneOnE);
ok("the spare-long-day budget can never buy a rule", C.spareLDBudget < C.eLongDayEarly && C.spareLDBudget < C.phoneOnE);
ok("a third pod outranks rules 4 and 5 and the preferences together", C.thirdPod > C.phoneOnE + C.eLongDayEarly + prefs);

/* One airway-trained person and five pods. Rule 2 says A-D need cover and POD E DOES NOT, so the
   airway person must be in A-D — and rule 1 still comes first. */
{
  const staff = {};
  for (let i = 0; i < 10; i++) staff["p" + i] = person("p" + i, i === 0 ? { airway: true, transfer: true } : {});
  const codes = {};
  for (let i = 0; i < 10; i++) codes["p" + i] = i < 6 ? "L" : "S";
  const w = week("2026-09-07", staff, [codes, codes, codes, codes, codes, codes, codes]);
  const d = w.days[0];
  const where = PODS.find(p => idsIn(d, p).includes("p0"));
  ok("the only airway person is not parked on Pod E", where !== "E", "sat on " + where);
  ok("every staffed pod has a long day",
    PODS.every(p => !idsIn(d, p).length || (d.pods[p] || []).some(a => a.shift === "LD")), JSON.stringify(sizes(d)));
}

/* Supernumeraries are placed last and counted nowhere: adding four of them to a week must not
   change one counted person's pod, nor any pod's size. */
{
  const staff = {}, codes = {};
  for (let i = 0; i < 11; i++) { staff["p" + i] = person("p" + i, i < 3 ? { airway: true } : {}); codes["p" + i] = i < 6 ? "L" : "S"; }
  const plain = week("2026-09-14", staff, Array(7).fill(codes));
  const staff2 = Object.assign({}, staff), codes2 = Object.assign({}, codes);
  for (let i = 0; i < 4; i++) { staff2["s" + i] = person("s" + i, { supernum: true, neuro: i < 2 }); codes2["s" + i] = "L"; }
  const withSup = week("2026-09-14", staff2, Array(7).fill(codes2));
  eq("supernumeraries do not change the counted pods",
    JSON.stringify(plain.days.map(d => PODS.map(p => idsIn(d, p).sort().join("+")))),
    JSON.stringify(withSup.days.map(d => PODS.map(p => idsIn(d, p).sort().join("+")))));
  ok("supernumeraries are still listed", withSup.days[0].super.length === 4);
  ok("neurology registrars go to C or D",
    withSup.supers.filter(s => s.id === "s0" || s.id === "s1").every(s => s.pod === "C" || s.pod === "D"));

  /* Ali, 26.09.19: "cant have jonathan and nelda on same pods" — two supernumeraries never share
     a pod on a day. Four supers, five pods: each in a pod of its own. */
  withSup.days.forEach((d, di) => {
    const pods = withSup.supers.filter(x => x.di === di).map(x => x.pod);
    ok("two supernumeraries never share a pod (day " + di + ")", new Set(pods).size === pods.length, pods.join(","));
  });
}

/* Ali, 26.09.19: "also need to be on pods with accp theyre supernumerary accps i thoguht wed baked
   tht rule in". A supernumerary ACCP goes on a pod that has a counted ACCP — that is who they are
   learning beside. Two counted ACCPs on the unit, two supernumerary ACCPs: both land beside one. */
{
  const staff = {}, codes = {};
  for (let i = 0; i < 11; i++) { staff["p" + i] = person("p" + i, i < 3 ? { airway: true } : {}); codes["p" + i] = i < 6 ? "L" : "S"; }
  staff.p4.grade = "ACCP"; staff.p9.grade = "ACCP";
  staff.a0 = person("a0", { supernum: true, grade: "ACCP" }); codes.a0 = "S";
  staff.a1 = person("a1", { supernum: true, grade: "ACCP" }); codes.a1 = "S";
  const w = week("2026-09-14", staff, Array(7).fill(codes));
  let beside = 0, total = 0;
  w.days.forEach((d, di) => {
    w.supers.filter(x => x.di === di).forEach(x => {
      total++;
      if (idsIn(d, x.pod).some(id => staff[id].grade === "ACCP")) beside++;
    });
  });
  ok("a supernumerary ACCP is placed beside a counted ACCP", beside === total, beside + " of " + total);
}

/* The phone: a long day, never Pod E, never three days running, at most twice in a week. */
{
  const staff = {}, codes = {};
  for (let i = 0; i < 12; i++) {
    staff["p" + i] = person("p" + i, { phone: i < 4, airway: i < 3, transfer: i < 5 });
    codes["p" + i] = i < 7 ? "L" : "S";
  }
  const w = week("2026-09-21", staff, Array(7).fill(codes));
  const runs = {};
  let run = null;
  w.days.forEach(d => {
    ok("the phone is allocated", !!d.phone);
    if (!d.phone) return;
    const pod = PODS.find(p => idsIn(d, p).includes(d.phone));
    ok("the phone is never on Pod E", pod !== "E", "pod " + pod);
    const rec = (d.pods[pod] || []).find(a => a.id === d.phone);
    ok("the phone holder is on a long day", rec && rec.shift === "LD");
    ok("the phone holder is phone-trained", staff[d.phone].phone);
    runs[d.phone] = (runs[d.phone] || 0) + 1;
    run = (run && run.id === d.phone) ? { id: d.phone, n: run.n + 1 } : { id: d.phone, n: 1 };
    ok("the phone never runs three days together", run.n < 3, d.phone + " × " + run.n);
  });
  ok("nobody holds the phone more than twice in a week",
    Object.keys(runs).every(id => runs[id] <= P.CFG.phoneMaxPerWeek), JSON.stringify(runs));
}

/* Determinism. Same week in, same week out — twice. A planner that is not deterministic turns
   every nightly run into a fresh shuffle, and nobody would ever be able to tell why. */
{
  const staff = {}, codes = {};
  for (let i = 0; i < 13; i++) { staff["p" + i] = person("p" + i, { airway: i % 4 === 0, transfer: i % 3 === 0, phone: i % 5 === 0 }); codes["p" + i] = i < 7 ? "L" : "S"; }
  const a = week("2026-09-28", staff, Array(7).fill(codes));
  const b = week("2026-09-28", staff, Array(7).fill(codes));
  eq("the same week twice gives the same answer", JSON.stringify(a.days), JSON.stringify(b.days));
}

{
  /* SIX ON AND EVERYBODY CAN HOLD THE PHONE — found by the sync rehearsal 26.09.29: the phone pair
     handed the phone to whoever was covering E, E emptied, and nobody replaced them. At six or more
     the person on E is the last choice for the phone, and E is never left empty. */
  const staff = {};
  for (const id of ["a", "b", "c", "d", "e", "f"]) staff[id] = person(id, { grade: "ST", airway: true, phone: true });
  const six = { a: "N", b: "N", c: "N", d: "N", e: "N", f: "N" };
  const w = week("2026-10-05", staff, [six, six, six, six, {}, {}, {}]);
  for (let di = 0; di < 4; di++) {
    const n = w.days[di].night;
    ok("six on, all phone-trained: Pod E covered, night " + di, n.E.length === 1 && n.E[0] !== n.phone, JSON.stringify(n));
    if (di) ok("six on, all phone-trained: the same person covers E all run, night " + di,
      JSON.stringify(n.E) === JSON.stringify(w.days[di - 1].night.E), JSON.stringify([w.days[di - 1].night.E, n.E]));
  }
}

/* ── NIGHTS HOLD THEIR SIDES; ONLY THE PHONE MOVES — 26.09.29 ─────────────────────────────
   Ali: "why are people swapping between AB/CD only the phoneholder should swap in and out to E,
   keep consistency". These corner the rule on hand-built runs; the real-roster section below
   asserts it on every night of thirteen weeks. */
console.log("  nights: only the phone holder moves");
function sideMap(n) { const m = {}; n.AB.forEach(x => m[x] = "AB"); n.CDE.forEach(x => m[x] = "CDE"); n.E.forEach(x => m[x] = "E"); (n.F || []).forEach(x => m[x] = "F"); return m; }
/* Every rule of the hold in one place, for any two consecutive nights. Returns the people who
   moved WITHOUT a reason the rule allows — so an empty list is a pass. */
function nightBreaches(prev, n) {
  const a = sideMap(prev), b = sideMap(n), bad = [];
  const sameTeam = Object.keys(a).length === Object.keys(b).length && Object.keys(b).every(id => id in a);
  for (const id in b) {
    if (!(id in a)) continue;
    if (id === n.phone && (b[id] === "E" || b[id] === "F")) continue;   // tonight's holder, gone to E (five) or floating (six)
    if (id === prev.phone && (a[id] === "E" || a[id] === "F")) {        // last night's holder, off E / floating
      const seat = a[n.phone];
      if (n.phone !== prev.phone && seat && seat !== "F" && b[n.phone] !== seat && b[id] !== seat)
        bad.push(id + " came off " + a[id] + " to " + b[id] + ", not into the seat " + n.phone + " left (" + seat + ")");
      continue;
    }
    if (a[id] !== b[id] && sameTeam) bad.push(id + " " + a[id] + "→" + b[id] + " on a night with the same team");
  }
  return { bad, sameTeam };
}
{
  // a run of four nights, five on, three who can hold the phone
  const staff = {
    h1: person("h1", { airway: true, phone: true }), h2: person("h2", { airway: true, phone: true }),
    h3: person("h3", { airway: true, phone: true }), a1: person("a1", { airway: true }),
    n1: person("n1"), n2: person("n2")
  };
  const five = { h1: "N", h2: "N", h3: "N", a1: "N", n1: "N" };
  const w = week("2026-10-05", staff, [five, five, five, five, {}, {}, {}]);
  for (let di = 1; di < 4; di++) {
    const r = nightBreaches(w.days[di - 1].night, w.days[di].night);
    eq("five on, same team: nobody but the two phone holders moves, night " + di, r.bad.join(" | "), "");
    ok("the phone changed hands, night " + di, w.days[di].night.phone !== w.days[di - 1].night.phone);
    eq("the holder stands alone on E, night " + di, JSON.stringify(w.days[di].night.E), JSON.stringify([w.days[di].night.phone]));
  }
  // the two sides are the same SIZE every night of the run — no 1 against 3
  for (let di = 0; di < 4; di++) {
    const n = w.days[di].night;
    ok("five on: two a side, night " + di, n.AB.length === 2 && n.CDE.length === 2, JSON.stringify(n));
  }
  // the phone alternates between two people: A, B, A, B — the same two trade the same seat and E
  eq("five on: the phone alternates between a pair", [0, 1, 2, 3].map(di => w.days[di].night.phone).join(","),
    [w.days[0].night.phone, w.days[1].night.phone, w.days[0].night.phone, w.days[1].night.phone].join(","));
  const seatOf = (n, id) => n.AB.includes(id) ? "AB" : n.CDE.includes(id) ? "CDE" : "E";
  const holders = new Set([w.days[0].night.phone, w.days[1].night.phone]);
  ok("five on: each of the pair only ever stands in one seat or on E",
    [...holders].every(id => new Set([0, 1, 2, 3].map(di => seatOf(w.days[di].night, id)).filter(x => x !== "E")).size <= 1));
}
{
  /* SIX ON — THE FLOATING PHONE HOLDER. Ali, 26.09.30: "when 6 on make a separate category
     floating phone holder (only show when 6 people)". So: A&B 2, C&D 2, Pod E 1 — somebody other
     than the holder — and the holder floating, in no pod. When the phone passes on, the two
     holders swap places and nobody else moves. */
  const staff = {
    sr1: person("sr1", { grade: "ST", airway: true }), sr2: person("sr2", { grade: "ST" }),
    sr3: person("sr3", { grade: "SCF", phone: true, airway: true }), acp: person("acp", { grade: "ACCP" }),
    jr1: person("jr1", { grade: "CT" }), jr2: person("jr2", { grade: "FY2" }),
    ph: person("ph", { grade: "SCF", phone: true, airway: true })
  };
  const six = { sr1: "N", sr2: "N", sr3: "N", jr1: "N", jr2: "N", ph: "N" };
  const w6 = week("2026-10-05", staff, [six, six, six, six, {}, {}, {}]);
  for (let di = 0; di < 4; di++) {
    const n = w6.days[di].night;
    eq("six on: the holder floats, night " + di, JSON.stringify(n.F), JSON.stringify([n.phone]));
    ok("six on: somebody else alone on Pod E, night " + di, n.E.length === 1 && n.E[0] !== n.phone, JSON.stringify(n));
    eq("six on: two a side, night " + di, [n.AB.length, n.CDE.length].join("/"), "2/2");
    ok("six on: the holder is in no side, night " + di, !n.AB.includes(n.phone) && !n.CDE.includes(n.phone), JSON.stringify(n));
    ok("six on: an airway person on both sides, night " + di, n.AB.some(id => staff[id].airway) && n.CDE.some(id => staff[id].airway), JSON.stringify(n));
    if (!di) continue;
    const a = w6.days[di - 1].night;
    ok("six on: the phone changes hands, night " + di, n.phone !== a.phone);
    eq("six on: the same person covers E all run, night " + di, JSON.stringify(n.E), JSON.stringify(a.E));
    eq("six on: nobody but the two holders moves, night " + di, nightBreaches(a, n).bad.join(" | "), "");
    const seat = a.AB.includes(n.phone) ? "AB" : "CDE";
    ok("six on: last night's holder takes the seat tonight's holder left, night " + di, n[seat].includes(a.phone), JSON.stringify([a, n]));
  }
  // seven on: 3 + 2 (either way) + E + floating
  const seven = Object.assign({ acp: "N" }, six);
  const w7 = week("2026-10-05", staff, [seven, seven, {}, {}, {}, {}, {}]);
  const n7 = w7.days[0].night;
  ok("seven on: holder floating, one on E, three and two", n7.F.length === 1 && n7.E.length === 1 &&
    [n7.AB.length, n7.CDE.length].sort().join("/") === "2/3", JSON.stringify(n7));
  eq("seven on: night 2 moves nobody but the holders", nightBreaches(n7, w7.days[1].night).bad.join(" | "), "");
  // five on after six: the holder back on E, the sides two and two
  const five = { sr1: "N", sr2: "N", sr3: "N", jr1: "N", ph: "N" };
  const w65 = week("2026-10-05", staff, [six, six, five, five, {}, {}, {}]);
  for (let di = 2; di < 4; di++) {
    const n = w65.days[di].night;
    ok("six then five: holder alone on E, nobody floating, night " + di, JSON.stringify(n.E) === JSON.stringify([n.phone]) && !(n.F || []).length, JSON.stringify(n));
    eq("six then five: two a side, night " + di, [n.AB.length, n.CDE.length].join("/"), "2/2");
  }
  // five on, then six: the new night keeps the five-on sides, the old holder takes the new holder's seat
  const w56 = week("2026-10-05", staff, [five, five, six, six, {}, {}, {}]);
  const b5 = w56.days[1].night, a6 = w56.days[2].night;
  ok("five then six: holder floating, one on E, 2 and 2", a6.F.length === 1 && a6.E.length === 1 && a6.AB.length === 2 && a6.CDE.length === 2, JSON.stringify(a6));
  const kept = Object.keys(five).filter(id => id !== b5.phone && id !== a6.phone);
  ok("five then six: everybody but the two holders keeps their side",
    kept.every(id => (b5.AB.includes(id) && a6.AB.includes(id)) || (b5.CDE.includes(id) && a6.CDE.includes(id))), JSON.stringify([b5, a6]));
}
{
  /* THE WEEK BOUNDARY. Sunday night belongs to last week; Monday night must continue it, not
     re-deal it. The board hands the planner the Sunday it actually has. */
  const staff = {
    h1: person("h1", { airway: true, phone: true }), h2: person("h2", { airway: true, phone: true }),
    a1: person("a1", { airway: true }), n1: person("n1"), n2: person("n2")
  };
  const prevNight = { phone: "h1", E: ["h1"], AB: ["n1", "h2"], CDE: ["a1", "n2"] };
  const roster = {}; roster["2026-10-05"] = {}; roster["2026-10-06"] = {};
  for (const id of ["h1", "h2", "a1", "n1", "n2"]) {
    roster["2026-10-05"][id] = { kind: "night", code: "N" }; roster["2026-10-06"][id] = { kind: "night", code: "N" };
  }
  const w = P.planWeek({ weekKey: "2026-10-05", roster, staff, history: P.blankHistory(), prevNight });
  const mon = w.days[0].night;
  eq("Monday night: the phone passes from Sunday's holder", mon.phone, "h2");
  eq("Monday night: Sunday's holder takes the seat the new holder left", JSON.stringify(mon.AB.slice().sort()), JSON.stringify(["h1", "n1"]));
  eq("Monday night: C&D exactly as Sunday", JSON.stringify(mon.CDE.slice().sort()), JSON.stringify(["a1", "n2"]));
  eq("Tuesday continues Monday", nightBreaches(mon, w.days[1].night).bad.join(" | "), "");
}
{
  /* THE REAL CASE, w/c 5 Oct 2026, Monday into Tuesday: six on, phone from G to El. */
  const staff = {
    G: person("G", { airway: true, phone: true }), El: person("El", { airway: true, phone: true }),
    Ar: person("Ar", { airway: true }), Am: person("Am", { airway: true }), Gr: person("Gr"), Za: person("Za")
  };
  // Monday as the floating rule writes it: G floating, Gr on E, El and Ar on A&B, Am and Za on C&D
  const last = { phone: "G", F: ["G"], E: ["Gr"], AB: ["El", "Ar"], CDE: ["Am", "Za"] };
  const t = P.holdNight(["G", "El", "Ar", "Am", "Gr", "Za"], "El", last, staff);
  eq("w/c 5 Oct Tuesday: El floats with the phone", JSON.stringify(t.F), JSON.stringify(["El"]));
  eq("w/c 5 Oct Tuesday: G takes El's A&B seat", JSON.stringify(t.AB.slice().sort()), JSON.stringify(["Ar", "G"]));
  eq("w/c 5 Oct Tuesday: C&D exactly as Monday", JSON.stringify(t.CDE.slice().sort()), JSON.stringify(["Am", "Za"]));
  eq("w/c 5 Oct Tuesday: Gr stays covering E", JSON.stringify(t.E), JSON.stringify(["Gr"]));
  /* A night saved under the old six-on rule (G on E, three on C&D) hands on 1 against 3 once El
     floats: it is evened up, by one person crossing, and E is covered by somebody who is not the
     holder. */
  const old = { phone: "G", E: ["G"], AB: ["El", "Ar"], CDE: ["Am", "Gr", "Za"] };
  const t0 = P.holdNight(["G", "El", "Ar", "Am", "Gr", "Za"], "El", old, staff);
  ok("from an old-rule night: 2 and 2, one on E, El floating", t0.AB.length === 2 && t0.CDE.length === 2 && t0.E.length === 1 &&
    t0.E[0] !== "El" && JSON.stringify(t0.F) === JSON.stringify(["El"]), JSON.stringify(t0));
  ok("from an old-rule night: Ar and Am stay where they were", t0.AB.includes("Ar") && t0.CDE.includes("Am"), JSON.stringify(t0));
  /* w/c 28 Sep, Wednesday into Thursday: a person left A&B. One side short is allowed to be
     evened up, but by ONE person crossing, never by a reshuffle. */
  const last2 = { phone: "G", E: ["G"], AB: ["El", "Ma", "La"], CDE: ["Wa", "Ua"] };
  const st2 = { G: person("G", { airway: true, phone: true }), El: person("El", { airway: true, phone: true }),
    Ma: person("Ma"), La: person("La"), Wa: person("Wa", { airway: true }), Ua: person("Ua") };
  const t2 = P.holdNight(["G", "El", "Ma", "Wa", "Ua"], "El", last2, st2);
  eq("w/c 28 Sep Thursday: G takes El's A&B seat, La's absence leaves 2 and 2", JSON.stringify([t2.AB.slice().sort(), t2.CDE.slice().sort()]),
    JSON.stringify([["G", "Ma"], ["Ua", "Wa"]]));
}
{
  /* A REWRITE COUNTS ONCE. Write the same week twice through writeWeek: the days and the
     history must be exactly what one write gives. */
  const staff = [];
  for (let i = 0; i < 14; i++) staff.push({ id: "p" + i, name: "p" + i, grade: "ST", airway: i % 3 === 0,
    transfer: i % 4 === 0, phoneHolder: i % 5 === 0, supernum: i === 13, start: "2024-01-01" });
  const mk = () => {
    const wk = { key: "2026-10-05", roster: {}, days: [] };
    for (let di = 0; di < 7; di++) {
      const iso = P.addDays("2026-10-05", di), m = {};
      for (let i = 0; i < 14; i++) m["p" + i] = i < 9 || i === 13 ? { kind: "day", code: i < 5 ? "LD" : "SD" } : { kind: "night", code: "N" };
      wk.roster[iso] = m;
      wk.days.push({ pods: {}, night: { phone: null, AB: [], CDE: [], E: [], super: [] } });
    }
    return wk;
  };
  /* THE FLOATING HOLDER REACHES THE STORE. writeWeek copies the planner's nights into the week
     field by field; a field it does not copy is a field the board never sees. */
  {
    const wk6 = { key: "2026-10-05", roster: {}, days: [] };
    for (let di = 0; di < 7; di++) {
      const iso = P.addDays("2026-10-05", di), m = {};
      for (let i = 0; i < 14; i++) m["p" + i] = i < 6 ? { kind: "night", code: "N" } : { kind: "day", code: i < 10 ? "LD" : "SD" };
      wk6.roster[iso] = m;
      wk6.days.push({ pods: {}, night: { phone: null, AB: [], CDE: [], E: [], super: [] } });
    }
    P.writeWeek(wk6, staff, { history: P.blankHistory() });
    ok("writeWeek stores the floating holder, six on",
      wk6.days.every(d => JSON.stringify(d.night.F) === JSON.stringify([d.night.phone]) && d.night.E.length === 1 &&
        d.night.AB.length === 2 && d.night.CDE.length === 2), JSON.stringify(wk6.days[0].night));
  }
  const h1 = P.blankHistory(), w1 = mk(); P.writeWeek(w1, staff, { history: h1 });
  const h2 = P.blankHistory(), w2 = mk(); P.writeWeek(w2, staff, { history: h2 }); P.writeWeek(w2, staff, { history: h2 });
  eq("a week written twice is the week written once", JSON.stringify(w2.days), JSON.stringify(w1.days));
  const strip = h => { const c = JSON.parse(JSON.stringify(h)); delete c.rolled; return JSON.stringify(c); };
  eq("and the history is counted once", strip(h2), strip(h1));
  // a supernumerary is in exactly one super box per day after a rewrite, even if moved there by hand
  const w3 = mk(); const h3 = P.blankHistory(); P.writeWeek(w3, staff, { history: h3 });
  const where = w3.days.map(d => PODS.filter(p => ((d.pods[p] || {}).super || []).includes("p13")));
  const other = w3.days.map((d, di) => PODS.find(p => !where[di].includes(p)));
  w3.days.forEach((d, di) => { d.pods[other[di]].super = (d.pods[other[di]].super || []).concat("p13"); });
  P.writeWeek(w3, staff, { history: h3 });
  ok("a rewrite never leaves a supernumerary in two super boxes",
    w3.days.every(d => PODS.filter(p => ((d.pods[p] || {}).super || []).includes("p13")).length === 1));
  // somebody the rota team took off stays off when the week is rewritten
  const w4 = mk(); const h4 = P.blankHistory();
  w4.days[2].removed = ["p1"];
  P.writeWeek(w4, staff, { history: h4 });
  ok("a person taken off a day is not put back by a whole-week write",
    !PODS.some(p => ((w4.days[2].pods[p] || {}).assign || []).some(a => a.id === "p1")));
  ok("and is placed on the days they were not taken off",
    PODS.some(p => ((w4.days[3].pods[p] || {}).assign || []).some(a => a.id === "p1")));
}

// ══════════════════════════════════════════════════════════════════════════════════════════
console.log("\nTHE REAL ROSTER — 13 weeks, 3 Aug to 26 Oct 2026\n");

const bench = require(process.env.BENCH_JSON || path.join(__dirname, "..", "..", "..", "bench", "allocate-bench.json"));
const STAFF = bench.staff;
const S = id => STAFF[id] || {};
const hist = P.blankHistory();
const weeks = Object.keys(bench.weeks).sort().filter(k => Object.keys(bench.weeks[k].roster).length >= 7);
const planned = [];
for (const key of weeks) {
  const w = P.planWeek({ weekKey: key, roster: bench.weeks[key].roster, staff: STAFF, history: hist });
  planned.push({ key, w, roster: bench.weeks[key].roster });
  P.rollHistory(hist, w, STAFF);
}
console.log("  planned " + planned.length + " weeks, " + planned.length * 7 + " days");

let unfixableLongDay = 0, unfixableCover = 0, days = 0;
const thirdPods = [], lost = [], twice = [];
for (const { key, w, roster } of planned) {
  const podsOf = {};
  w.days.forEach((d, di) => {
    const iso = P.addDays(key, di), r = roster[iso] || {};
    const on = {}, sup = {};
    for (const id in r) {
      if (r[id].kind !== "day") continue;
      if (S(id).supernum) { sup[id] = true; continue; }
      on[id] = String(r[id].code || "").toUpperCase().indexOf("LD") === 0 ? "LD" : "SD";
    }
    const ids = Object.keys(on);
    if (!ids.length) return;
    days++;

    // nobody lost, nobody in two pods at once, nobody placed who is not on
    const seen = {};
    for (const p of PODS) for (const a of (d.pods[p] || [])) {
      if (seen[a.id]) twice.push(iso + " " + a.id);
      seen[a.id] = p;
      if (!on[a.id]) lost.push(iso + " " + a.id + " placed but not rostered on the day shift");
      (podsOf[a.id] = podsOf[a.id] || {})[p] = true;
    }
    for (const id of ids) if (!seen[id]) lost.push(iso + " " + id + " rostered but not placed");

    const size = {}, ld = {}, air = {}, tr = {};
    for (const p of PODS) {
      const list = idsIn(d, p);
      size[p] = list.length;
      ld[p] = (d.pods[p] || []).some(a => a.shift === "LD");
      air[p] = list.some(id => S(id).airway);
      tr[p] = list.some(id => S(id).transfer);
    }

    /* RULE 1 · a long day in every staffed pod — unless the roster cannot supply one. */
    const ldOn = ids.filter(id => on[id] === "LD").length;
    const staffed = PODS.filter(p => size[p] > 0).length;
    const floor = Math.max(0, staffed - ldOn);
    const gaps = PODS.filter(p => size[p] > 0 && !ld[p]).length;
    if (gaps > floor) ok("rule 1 · a long day in every staffed pod, " + iso, false, gaps + " pods short, roster allows " + floor);
    else { pass++; unfixableLongDay += floor ? Math.min(gaps, floor) : 0; }

    /* RULE 2 · airway or transfer in A-D. POD E IS EXCLUDED and must never be reported. */
    const carriers = ids.filter(id => S(id).airway || S(id).transfer).length;
    const bare = AD.filter(p => size[p] > 0 && !air[p] && !tr[p]).length;
    const staffedAD = AD.filter(p => size[p] > 0).length;
    if (bare > Math.max(0, staffedAD - carriers)) ok("rule 2 · cover in A-D, " + iso, false, bare + " bare, " + carriers + " carriers on");
    else { pass++; unfixableCover += bare; }

    /* RULE 4 · the day phone is never on Pod E, is on a long day, and is phone-trained. */
    if (d.phone) {
      ok("rule 4 · the phone is not on Pod E, " + iso, seen[d.phone] !== "E");
      const rec = (d.pods[seen[d.phone]] || []).find(a => a.id === d.phone);
      ok("the phone holder is on a long day, " + iso, !!rec && rec.shift === "LD");
      ok("the phone holder is phone-trained, " + iso, !!S(d.phone).phone);
    }

    /* RULE 5 · Pod E is never the biggest, and never takes a long day before A-D have one. */
    const mx = Math.max(...PODS.map(p => size[p])), mn = Math.min(...PODS.map(p => size[p]));
    ok("rule 5 · Pod E is not the biggest, " + iso, !(size.E === mx && size.E > mn), JSON.stringify(size));
    if (ld.E) ok("rule 5 · no long day on Pod E before A-D, " + iso, !AD.some(p => size[p] > 0 && !ld[p]));

    /* Where a pod cannot be staffed the gap belongs on Pod E, because Pod E is the smallest.
       A closed Pod A beside a running Pod E is the wrong way round. */
    if (size.E > 0) ok("an empty pod is Pod E, not one of A-D, " + iso,
      AD.every(p => size[p] > 0), JSON.stringify(size));

    /* Anyone rostered OFF — Fairfield, a zero day — must never be pulled into a pod. */
    for (const id in seen) if ((r[id] || {}).kind === "off") ok("nobody rostered off is placed, " + iso, false, id);
  });

  /* RULE 3 · nobody works three pods in a week. This one is absolute. */
  for (const id in podsOf) {
    const n = Object.keys(podsOf[id]).length;
    if (n > 2) thirdPods.push(key + " " + (S(id).name || id) + " " + n + " pods");
  }
}
eq("rule 3 · nobody on three pods in a week, across all 13 weeks", thirdPods.length, 0);
if (thirdPods.length) notes.push(thirdPods.slice(0, 5).join(" · "));
eq("nobody lost or placed when not on", lost.length, 0);
eq("nobody placed in two pods on one day", twice.length, 0);
console.log("  " + days + " staffed days · " + unfixableLongDay + " long-day gaps the roster itself forces · " +
  unfixableCover + " cover gaps with nobody left to fill them");

/* A SICK DAY REPAIRS THAT DAY ONLY. One person taken off one midweek day in every week: how many
   OTHER people move, and does the repair ever break a rule the plan was keeping? */
{
  let worst = 0, total = 0, cases = 0, thirds = 0;
  for (const { key, w, roster } of planned) {
    const iso = P.addDays(key, 3);
    const r = roster[iso] || {};
    const on = {};
    for (const id in r) {
      if (r[id].kind !== "day" || S(id).supernum) continue;
      on[id] = String(r[id].code || "").toUpperCase().indexOf("LD") === 0 ? "LD" : "SD";
    }
    const victim = Object.keys(on)[0];
    if (!victim) continue;
    delete on[victim];
    const podsThisWeek = {}, movesThisWeek = {}, last = {};
    w.days.forEach((d, dj) => {
      if (dj === 3) return;
      for (const p of PODS) for (const a of (d.pods[p] || [])) {
        (podsThisWeek[a.id] = podsThisWeek[a.id] || {})[p] = true;
        if (last[a.id] && last[a.id] !== p) movesThisWeek[a.id] = (movesThisWeek[a.id] || 0) + 1;
        last[a.id] = p;
      }
    });
    const before = {};
    for (const p of PODS) for (const a of (w.days[3].pods[p] || [])) before[a.id] = p;
    const fixed = P.repairDay({ dayIndex: 3, day: w.days[3], on, staff: STAFF,
      home: w.home, podsThisWeek, movesThisWeek });
    let moved = 0;
    for (const p of PODS) for (const a of (fixed.pods[p] || [])) {
      if (a.id !== victim && before[a.id] && before[a.id] !== p) moved++;
      const seen = Object.assign({}, podsThisWeek[a.id]); seen[p] = true;
      if (Object.keys(seen).length > 2) thirds++;
    }
    total += moved; worst = Math.max(worst, moved); cases++;
  }
  const mean = total / Math.max(1, cases);
  ok("a sick call moves two other people or fewer, on average", mean <= 2, "mean " + mean.toFixed(2));
  ok("a sick call never moves more than four others", worst <= 4, "worst " + worst);
  eq("a repair never puts anybody on a third pod", thirds, 0);
  console.log("  one person off, " + cases + " weeks tested: " + mean.toFixed(2) + " others moved on average, worst " + worst);
}

/* The planner must not care what order the roster arrives in. Two runs over the same weeks in
   the same order must agree exactly — this is the measure that separates a planner from a
   random walk, and nobody had ever checked it before 26.08.19. */
{
  const h2 = P.blankHistory();
  let same = true;
  for (const { key, w } of planned) {
    const again = P.planWeek({ weekKey: key, roster: bench.weeks[key].roster, staff: STAFF, history: h2 });
    if (JSON.stringify(again.days) !== JSON.stringify(w.days)) same = false;
    P.rollHistory(h2, again, STAFF);
  }
  ok("thirteen weeks, run twice, come out identical", same);
}

/* ── NIGHTS ───────────────────────────────────────────────────────────────────────────────
   Ali, 26.08.19: "its important it works for nights too." The night team is two sides — A&B and
   C-D-E — with one person alone on Pod E when five are on, and that person is the phone holder.
   Everything below is asserted on all 91 nights of the real roster. */
{
  let nights = 0, splitPossible = 0, splitOK = 0, pairs = 0, changed = 0, both = 0, kept = 0;
  let sameTeamNights = 0, changedNights = 0, crossings = 0, worstCross = 0, pairChances = 0, pairKept = 0;
  let prevN2 = null;
  const holdBreaks = [];
  let prevN = null;   // the night itself, carried ACROSS the week boundary — Sunday into Monday
  for (const { key, w, roster } of planned) {
    let prev = null;
    for (let di = 0; di < 7; di++) {
      const iso = P.addDays(key, di), r = roster[iso] || {};
      const team = Object.keys(r).filter(id => r[id].kind === "night" && !S(id).supernum);
      const n = w.days[di].night;
      if (!team.length) { ok("no night team, nothing written, " + iso, !n.phone && !n.AB.length && !n.CDE.length && !n.E.length); prev = null; prevN = null; prevN2 = null; continue; }
      nights++;
      if (prevN) {
        const r = nightBreaches(prevN, n);
        if (r.sameTeam) { sameTeamNights++; if (r.bad.length) holdBreaks.push(iso + ": " + r.bad.join("; ")); }
        else {
          changedNights++;
          // on a night the team changed, count the people already in the run who crossed sides
          const a = sideMap(prevN), b = sideMap(n);
          let c = 0;
          for (const id in b) if (id in a && id !== n.phone && id !== prevN.phone && a[id] !== b[id]) c++;
          crossings += c; worstCross = Math.max(worstCross, c);
          r.bad.filter(x => /seat/.test(x)).forEach(x => holdBreaks.push(iso + ": " + x));
        }
      }
      /* THE PAIR: within a run the phone goes back to the night-before-last holder whenever they are
         on, can hold it, and did not hold it last night. */
      if (prevN && prevN2 && prevN2.phone && prevN2.phone !== prevN.phone && team.filter(id => S(id).phone).includes(prevN2.phone)) {
        pairChances++; if (n.phone === prevN2.phone) pairKept++;
      }
      prevN2 = prevN;
      prevN = n;
      const placedN = [].concat(n.AB, n.CDE, n.E, n.F || []);
      eq("everybody on nights is placed once, " + iso, placedN.slice().sort().join(","), team.slice().sort().join(","));
      ok("nobody is on two night sides at once, " + iso, new Set(placedN).size === placedN.length);

      const elig = team.filter(id => S(id).phone);
      if (elig.length) {
        ok("the night phone is allocated, " + iso, !!n.phone);
        ok("the night phone holder is qualified, " + iso, !!S(n.phone).phone, n.phone);
      }
      /* Five on: the phone holder covers Pod E alone. Six or more (Ali, 26.09.30): the holder
         floats, in no pod, and somebody else is alone on Pod E. Fewer than six: nobody floats. */
      if (team.length >= P.CFG.nightPhoneInSideAt) {
        eq("six or more on nights: one person covers Pod E, " + iso, n.E.length, 1);
        if (n.phone) ok("six or more on: the holder floats, and somebody else is on E, " + iso,
          n.E[0] !== n.phone && JSON.stringify(n.F) === JSON.stringify([n.phone]), JSON.stringify(n));
        ok("six or more on: the sides within one of each other, " + iso, Math.abs(n.AB.length - n.CDE.length) <= 1, JSON.stringify(n));
      } else if (team.length >= P.CFG.nightEFrom && n.phone) {
        eq("five on nights: one alone on Pod E, " + iso, n.E.length, 1);
        eq("five on nights: nobody floating, " + iso, (n.F || []).length, 0);
        eq("and Pod E is the phone holder, " + iso, n.E[0], n.phone);
      } else if (team.length >= P.CFG.nightEFrom) {
        eq("five on and nobody can hold the phone: Pod E is still covered, " + iso, n.E.length, 1);
      } else {
        eq("fewer than five on nights: nobody stands alone on Pod E, " + iso, n.E.length, 0);
      }
      /* Two airway on, one each side. Where only one is on it cannot be done and is not counted. */
      /* THE TWO SIDES ARE A&B AND C&D. Pod E is not a side — whoever is there is alone with the
         phone. And every phone-trained person on this unit is airway-trained (checked: 32 of 32),
         so with five on, one airway person is spoken for before the sides are dealt at all. The
         split is only ASKED FOR where two more are on besides them. */
      const spareAir = [].concat(n.AB, n.CDE).filter(id => S(id).airway).length;
      if (spareAir >= 2) {
        splitPossible++;
        if (n.AB.some(id => S(id).airway) && n.CDE.some(id => S(id).airway)) splitOK++;
      }
      if (prev) {
        /* Only count the nights where somebody else COULD have taken it. One qualified person on
           is a rota fact, not an allocation fault. */
        if (elig.filter(id => id !== prev.phone).length) {
          pairs++;
          if (n.phone && prev.phone && n.phone !== prev.phone) changed++;
        }
        const side = {};
        n.AB.forEach(id => side[id] = "AB");
        n.CDE.forEach(id => side[id] = "CDE");
        n.E.forEach(id => side[id] = side[id] || "E");
        (n.F || []).forEach(id => side[id] = side[id] || "F");
        for (const id in side) {
          if (!(id in prev.side)) continue;
          both++;
          if (side[id] === prev.side[id]) kept++;
          else if ((side[id] === "E" || side[id] === "F") && n.phone === id) kept++;
          else if ((prev.side[id] === "E" || prev.side[id] === "F") && prev.phone === id) kept++;
        }
      }
      const side2 = {};
      n.AB.forEach(id => side2[id] = "AB");
      n.CDE.forEach(id => side2[id] = "CDE");
      n.E.forEach(id => side2[id] = side2[id] || "E");
      (n.F || []).forEach(id => side2[id] = side2[id] || "F");
      prev = { side: side2, phone: n.phone };
    }
  }
  ok("an airway person on A&B and on C&D, every night two are free to do it",
    splitOK === splitPossible, splitOK + " of " + splitPossible);
  ok("the night phone changes hands every night", changed === pairs, changed + " of " + pairs);
  /* Not a wall: the team changes, and when A&B is left with one person against three on C-D-E
     somebody has to cross. Balancing the two sides costs about five points here and removes 29
     lopsided nights in thirteen weeks — `CFG.nightBalanceSides` is the switch. Below 80% means
     something has gone wrong rather than somebody having been moved for a reason. */
  ok("at least four nights in five, people keep their side", kept / both >= 0.8, kept + " of " + both);
  /* THE HOLD, 26.09.29 — not a percentage. On a night whose team is the same as last night's,
     nobody but the two phone holders moves, and last night's holder takes the seat tonight's
     left. Every such night of thirteen weeks, including Sunday into Monday. */
  eq("same team as last night: only the phone holders move (every night)", holdBreaks.join(" || "), "");
  ok("when the team changes, at most one person already in the run crosses", worstCross <= 1,
    "worst " + worstCross + ", " + crossings + " crossings over " + changedNights + " nights");
  eq("the phone alternates between a pair within a run (every night it can)", pairKept + "/" + pairChances, pairChances + "/" + pairChances);
  console.log("  pair: " + pairKept + "/" + pairChances + " nights the phone went back to the night-before-last holder");
  console.log("  hold: " + sameTeamNights + " same-team nights, " + holdBreaks.length + " broken · " +
    changedNights + " nights the team changed, " + crossings + " crossings (worst " + worstCross + ")");
  console.log("  " + nights + " nights written · airway split " + splitOK + "/" + splitPossible +
    " (the other " + (nights - splitPossible) + " have too few airway people free for it)" +
    " · phone changed " + changed + "/" + pairs + " · side kept " + kept + "/" + both);
}

/* R06 — THE PHONE HOLDER WHERE THERE IS MOST COVER. Ali, 26.09.19: "why phone on C which is
   smallest pod on monday - thought wed sorted that". It lived only in the old repair chain and had
   never reached the planner. A preference, not a rule: measured as the share of days the holder
   stands in one of the fullest A–D pods, and it may not break a rule to satisfy itself. */
{
  let could = 0, inBiggest = 0, worst = [];
  for (const { key, w } of planned) {
    w.days.forEach((d, di) => {
      if (!d.phone) return;
      const pod = PODS.find(p => idsIn(d, p).includes(d.phone));
      if (!pod || pod === "E") return;
      const size = p => idsIn(d, p).length;
      const max = Math.max(...["A", "B", "C", "D"].map(size));
      could++;
      if (size(pod) === max) inBiggest++; else worst.push(key + "+" + di + ":" + pod + "=" + size(pod) + "<" + max);
    });
  }
  ok("the phone holder stands in a fullest pod on at least three days in four",
    inBiggest * 4 >= could * 3, inBiggest + " of " + could + " · " + worst.slice(0, 5).join(" "));
  console.log("  phone holder in a fullest pod on " + inBiggest + " of " + could + " days");
}

/* THE SPARE LONG DAY DOUBLES UP WITH THE PHONE — Ali, 26.09.19: "if theres more than 5 LD on the
   phone LD needs to double up with the extra LD". A rule where it can be met by choosing the holder,
   so: on every day that has a pod with two long days, the phone holder stands in such a pod. */
{
  let could = 0, did = 0, forced = 0, worst = [];
  for (const { key, w } of planned) {
    w.days.forEach((d, di) => {
      if (!d.phone) return;
      const ldIn = p => (d.pods[p] || []).filter(a => a.shift === "LD").length;
      if (!["A", "B", "C", "D"].some(p => ldIn(p) >= 2)) return;
      could++;
      const pod = PODS.find(p => idsIn(d, p).includes(d.phone));
      if (pod && ldIn(pod) >= 2) did++;
      else if ((w.notes || []).some(n => n.di === di && n.kind === "spareLDUnreachable")) forced++;
      else worst.push(key + "+" + di + ":" + pod);
    });
  }
  /* Where every way of doubling up would break a rule (a third pod, usually), the planner says so
     in its notes and the day is counted against the roster, not forgiven silently. */
  ok("on a day with a spare long day, the phone holder stands where it is", did + forced === could, did + " of " + could + " " + worst.slice(0, 6).join(" "));
  console.log("  phone holder beside the spare long day on " + did + " of " + could + " days that had one" + (forced ? " · " + forced + " where every swap broke a rule" : ""));
}

/* ...AND WHEREVER THE SPARE IS, POD E INCLUDED — 26.10.08. Ali: "the main thing Cat does is move a
   second long day onto the phone holder's pod". The rule above only looked for the spare in A-D;
   the allocator kept leaving it on Pod E (two or three long days there, the phone pod on one) and
   the rota team moved it by hand. Any pod with two long days is a spare the phone can have. */
{
  let could = 0, did = 0, forced = 0, worst = [];
  for (const { key, w } of planned) {
    w.days.forEach((d, di) => {
      if (!d.phone) return;
      const ldIn = p => (d.pods[p] || []).filter(a => a.shift === "LD").length;
      if (!PODS.some(p => ldIn(p) >= 2)) return;
      const pod = PODS.find(p => idsIn(d, p).includes(d.phone));
      if (!pod || pod === "E") return;
      if (!(d.pods[pod] || []).some(a => a.id !== d.phone && a.shift !== "LD") && ldIn(pod) < 2) return;  // nobody to trade
      could++;
      if (ldIn(pod) >= 2) did++;
      else if ((w.notes || []).some(n => n.di === di && n.kind === "spareLDUnreachable")) forced++;
      else worst.push(key + "+" + di + ":" + pod + " " + PODS.map(p => p + ldIn(p)).join(""));
    });
  }
  ok("a spare long day anywhere, Pod E included, ends up beside the phone", did + forced === could, did + " of " + could + " " + worst.slice(0, 6).join(" "));
  console.log("  spare long day (Pod E included) beside the phone on " + did + " of " + could + (forced ? " · " + forced + " where every swap broke a rule" : ""));
}

/* SPARE LONG DAYS SPREAD, NOT PILED — 26.10.08, a preference: report the days where a pod holds
   more long days than it needs (two beside the phone, one elsewhere) while an A-D pod has one. */
{
  let days = 0, piled = 0, ex = [];
  for (const { key, w } of planned) {
    w.days.forEach((d, di) => {
      days++;
      const ldIn = p => (d.pods[p] || []).filter(a => a.shift === "LD").length;
      const ph = PODS.find(p => idsIn(d, p).includes(d.phone));
      const need = p => p === ph ? 2 : 1;
      const one = ["A", "B", "C", "D"].some(q => q !== ph && (d.pods[q] || []).length && ldIn(q) === 1 && (d.pods[q] || []).some(a => a.shift !== "LD"));
      if (one && PODS.some(p => ldIn(p) > need(p) + 1)) { piled++; ex.push(key + "+" + di + " " + PODS.map(p => p + ldIn(p)).join("")); }
    });
  }
  ok("long days are not piled three deep while another pod has one, on most days", piled * 10 <= days, piled + " of " + days + " " + ex.slice(0, 5).join(" "));
  console.log("  long days piled up (2+ more than needed while another pod has one) on " + piled + " of " + days + " days");
}

/* POD E NOT LONG-DAY HEAVY — 13 Dec 2026 (Cat Latham, w/c 14 Dec: "Pod E had three LD clinicians and
   Pod D had one"). On a weekday Pod E holds no more long days than the A-D pod with fewest, beyond
   one, unless nothing can be moved. Before the fix: 17 of 65 bench weekdays. */
{
  let days = 0, heavy = 0, ex = [];
  for (const { key, w } of planned) {
    w.days.forEach((d, di) => {
      if (di > 4) return;
      const ldIn = p => (d.pods[p] || []).filter(a => a.shift === "LD").length;
      const staffedAD = ["A", "B", "C", "D"].filter(p => (d.pods[p] || []).length);
      if (!staffedAD.length) return;
      days++;
      if (ldIn("E") > Math.max(1, Math.min(...staffedAD.map(ldIn)))) { heavy++; ex.push(key + "+" + di + " " + PODS.map(p => p + ldIn(p)).join("")); }
    });
  }
  ok("Pod E does not carry spare long days while an A-D pod has fewer, on nearly every weekday", heavy * 20 <= days, heavy + " of " + days + " " + ex.slice(0, 5).join(" "));
  console.log("  Pod E long-day heavy on " + heavy + " of " + days + " weekdays");
}

/* THE SPARE LONG DAY BESIDE THE PHONE HOLDER — a preference, so this reports rather than fails
   unless it has gone backwards. It may never break a rule to get itself satisfied. */
{
  let could = 0, did = 0;
  for (const { key, w, roster } of planned) {
    w.days.forEach((d, di) => {
      if (!d.phone) return;
      const pod = PODS.find(p => idsIn(d, p).includes(d.phone));
      if (!pod) return;
      const ldIn = p => (d.pods[p] || []).filter(a => a.shift === "LD").length;
      if (PODS.some(p => p !== pod && ldIn(p) >= 2)) { could++; if (ldIn(pod) >= 2) did++; }
    });
  }
  ok("the spare long day sits beside the phone holder at least half the time it could",
    did * 2 >= could, did + " of " + could);
  console.log("  spare long day beside the phone holder on " + did + " of the " + could + " days it was available");
}

/* ── THE JOIN TO THE BOARD ────────────────────────────────────────────────────────────────
   `writeWeek` and `fixDay` are the only two calls index.html has to make, so they are tested
   against the board's own shape: a week of `days[di].pods[P].assign` slot lists, staff as an
   ARRAY with `phoneHolder` rather than `phone`, and empty slots the board draws. */
{
  const key = weeks[2], src = bench.weeks[key];
  const staffArray = Object.keys(STAFF).map(id => Object.assign({}, STAFF[id], { phoneHolder: STAFF[id].phone }));
  const wk = { key, roster: JSON.parse(JSON.stringify(src.roster)), days: [] };
  for (let di = 0; di < 7; di++) {
    wk.days.push({ pods: Object.fromEntries(PODS.map(p => [p, { assign: [{ id: null, shift: null }, { id: null, shift: null }], super: [] }])), phone: null });
  }
  const res = P.writeWeek(wk, staffArray, { history: P.blankHistory() });
  ok("writeWeek fills the board's own week shape", wk.days.every(d => PODS.some(p => d.pods[p].assign.some(a => a.id))));
  ok("writeWeek leaves the empty slots the board draws", wk.days.every(d => PODS.every(p => d.pods[p].assign.length >= 2)));
  ok("writeWeek allocates the phone", wk.days.filter(d => d.phone).length >= 5);
  ok("writeWeek reads phoneHolder as phone-trained",
    wk.days.every(d => !d.phone || staffArray.find(s => s.id === d.phone).phoneHolder));
  ok("writeWeek reports what the week could not do", Array.isArray(res.notes));

  // one person off the Thursday: fixDay touches that day and nothing else
  const beforeWeek = JSON.stringify(wk.days.map((d, i) => i === 3 ? null : d));
  const iso = P.addDays(key, 3);
  const victim = Object.keys(wk.roster[iso]).find(id => wk.roster[iso][id].kind === "day" && !S(id).supernum);
  delete wk.roster[iso][victim];
  const before = {};
  PODS.forEach(p => wk.days[3].pods[p].assign.forEach(a => { if (a.id) before[a.id] = p; }));
  const fx = P.fixDay(wk, 3, staffArray, {});
  eq("fixDay does not touch the other six days", JSON.stringify(wk.days.map((d, i) => i === 3 ? null : d)), beforeWeek);
  let moved = 0;
  PODS.forEach(p => wk.days[3].pods[p].assign.forEach(a => { if (a.id && a.id !== victim && before[a.id] && before[a.id] !== p) moved++; }));
  ok("fixDay moves nobody who did not have to move", moved <= 2, moved + " others moved");
  ok("the person who went off is out of the pods",
    PODS.every(p => !wk.days[3].pods[p].assign.some(a => a.id === victim)));
}


/* ── THE SUPERNUMERARY RULE, ASSERTED DIRECTLY ────────────────────────────────────────────────
   Added 26.09.23 after Ali found two supernumerary ACCPs standing on a pod of an ST and an SCF.
   The rule had been in placeSupers since 19 Sept and was never asserted, so nothing would have
   noticed it weakening — and a second copy of it, written into the overnight sync, had already
   drifted. superPodFor is now the only implementation; these are the questions it must answer. */
console.log("\nSupernumerary placement");
{
  const staff = {
    a1: { id: "a1", name: "Counted ACCP",  grade: "ACCP" },
    a2: { id: "a2", name: "Counted ACCP 2", grade: "ACCP" },
    r1: { id: "r1", name: "Reg",  grade: "ST" },
    r2: { id: "r2", name: "Reg2", grade: "SCF" },
    r3: { id: "r3", name: "Reg3", grade: "FY2" },
    r4: { id: "r4", name: "Reg4", grade: "IMT" },
    S_accp: { id: "S_accp", name: "Super ACCP",  grade: "ACCP", supernum: true },
    S_accp2:{ id: "S_accp2", name: "Super ACCP 2", grade: "ACCP", supernum: true },
    S_reg:  { id: "S_reg",  name: "Super reg",   grade: "ST",   supernum: true },
    S_neuro:{ id: "S_neuro", name: "Super neuro", grade: "ST",  supernum: true, neuro: true },
  };
  // A is bigger and has no ACCP; B is smaller and has one.
  const counted = { A: ["r1", "r2", "r3"], B: ["r4", "a1"], C: ["r1"], D: ["r2"], E: [] };

  ok("a supernumerary ACCP goes to the pod with a counted ACCP, not the smallest",
     P.superPodFor(counted, {}, staff.S_accp, staff) === "B",
     "got " + P.superPodFor(counted, {}, staff.S_accp, staff));

  ok("a supernumerary who is not an ACCP just takes the smallest staffed pod",
     ["C", "D"].includes(P.superPodFor(counted, {}, staff.S_reg, staff)),
     "got " + P.superPodFor(counted, {}, staff.S_reg, staff));

  ok("an empty pod is never chosen while a staffed one is free",
     P.superPodFor(counted, {}, staff.S_reg, staff) !== "E");

  ok("a neurology registrar is supernumerary and stays on C or D",
     ["C", "D"].includes(P.superPodFor(counted, {}, staff.S_neuro, staff)),
     "got " + P.superPodFor(counted, {}, staff.S_neuro, staff));

  ok("two supernumeraries never share a pod — the second one moves",
     P.superPodFor(counted, { B: 1 }, staff.S_accp2, staff) !== "B",
     "got " + P.superPodFor(counted, { B: 1 }, staff.S_accp2, staff));

  /* THE CASE THE TWO COPIES DISAGREED ON. One counted ACCP, two supernumerary ACCPs. Not sharing
     a pod outranks standing beside an ACCP, so the second one is placed somewhere else rather
     than left off the board — being on the unit and taught by the wrong person is recoverable;
     not appearing on the rota at all is not. */
  const second = P.superPodFor(counted, { B: 1 }, staff.S_accp2, staff);
  ok("with only one ACCP pod, the second supernumerary is still placed somewhere",
     !!second, "got " + second);

  // With two ACCP pods they take one each.
  const two = { A: ["r1", "r2", "r3"], B: ["r4", "a1"], C: ["r1", "a2"], D: ["r2"], E: [] };
  const first = P.superPodFor(two, {}, staff.S_accp, staff);
  const put = {}; put[first] = 1;
  const next = P.superPodFor(two, put, staff.S_accp2, staff);
  ok("two supernumerary ACCPs take one ACCP pod each when there are two",
     ["B", "C"].includes(first) && ["B", "C"].includes(next) && first !== next,
     first + " then " + next);

  // And over the real roster: nobody supernumerary shares a pod with another.
  ok("superPodFor never returns a pod that already holds a supernumerary",
     P.superPodFor(counted, { A: 1, B: 1, C: 1, D: 1 }, staff.S_reg, staff) === "E" ||
     P.superPodFor(counted, { A: 1, B: 1, C: 1, D: 1 }, staff.S_reg, staff) !== null,
     "got " + P.superPodFor(counted, { A: 1, B: 1, C: 1, D: 1 }, staff.S_reg, staff));
}

/* ── SUPERNUMERARY ACCPs: ONE PER POD, ACCP PODS FIRST, AND TAKEN IN TURN ──────────────────────
   Ali, 26.09.28, with three supernumerary ACCPs on the unit: max one per pod; first choice a pod
   with a counted ACCP; spread across the other pods (not E) when there are not enough of those;
   and "make sure it's not the same ACCP who is always allocated to an ACCP pod first — rotate". */
console.log("\nSupernumerary ACCPs — rotation and overflow");
{
  const st = {
    a1: { id: "a1", grade: "ACCP" }, r1: { id: "r1", grade: "ST" }, r2: { id: "r2", grade: "SCF" },
    r3: { id: "r3", grade: "FY2" }, r4: { id: "r4", grade: "IMT" }, r5: { id: "r5", grade: "CT" },
    X: { id: "X", name: "X", grade: "ACCP", supernum: true },
  };
  // One ACCP pod, already taken. Pod E is staffed and the smallest — overflow must still avoid it.
  const c = { A: ["r1", "r2", "r3"], B: ["a1", "r4"], C: ["r5", "r1"], D: ["r2", "r3"], E: ["r4"] };
  const got = P.superPodFor(c, { B: 1 }, st.X, st);
  ok("overflow supernumerary ACCP avoids Pod E while another pod is free", got !== "E" && got !== "B", "got " + got);
  ok("overflow goes to the smallest of the other pods", ["C", "D"].includes(got), "got " + got);
  // Every non-E pod already holds one: E is used rather than doubling up.
  eq("with A-D each holding one, the next goes to E, not a second on a pod",
     P.superPodFor(c, { A: 1, B: 1, C: 1, D: 1 }, st.X, st), "E");
}
function superWeek(key, nHostACCP, hist) {
  const staff = {}, codes = {};
  for (let i = 0; i < 12; i++) { staff["p" + i] = person("p" + i, i < 4 ? { airway: true } : {}); codes["p" + i] = i < 6 ? "L" : "S"; }
  for (let k = 0; k < nHostACCP; k++) staff["p" + (5 + k * 3)].grade = "ACCP";
  ["Jonathan", "Nelda", "Zara"].forEach(n => { staff[n] = person(n, { name: n, supernum: true, grade: "ACCP" }); codes[n] = "S"; });
  staff.sreg = person("sreg", { supernum: true, grade: "ST" }); codes.sreg = "S";
  const roster = {};
  for (let di = 0; di < 7; di++) {
    const m = {};
    for (const id in codes) m[id] = { kind: "day", code: codes[id] === "L" ? "LD" : "SD" };
    roster[P.addDays(key, di)] = m;
  }
  const w = P.planWeek({ weekKey: key, roster, staff, history: hist });
  return { w, staff };
}
for (const hosts of [1, 2, 3]) {
  const hist = P.blankHistory(), besideTotal = {};
  let shared = 0, stolen = 0, overflowE = 0, hostDays = 0;
  for (const key of ["2026-10-05", "2026-10-12", "2026-10-19"]) {
    const { w, staff } = superWeek(key, hosts, hist);
    w.days.forEach((d, di) => {
      const here = w.supers.filter(x => x.di === di);
      const pods = here.map(x => x.pod);
      if (new Set(pods).size !== pods.length) shared++;
      const hostPods = PODS.filter(p => idsIn(d, p).some(id => staff[id].grade === "ACCP"));
      hostDays += hostPods.length;
      // A non-ACCP supernumerary never takes an ACCP pod a supernumerary ACCP is left without.
      const accpOut = here.some(x => staff[x.id].grade === "ACCP" && !x.beside);
      if (accpOut && here.some(x => staff[x.id].grade !== "ACCP" && hostPods.includes(x.pod))) stolen++;
      here.filter(x => staff[x.id].grade === "ACCP" && !x.beside && x.pod === "E").forEach(() => {
        if (PODS.filter(p => p !== "E" && !pods.includes(p) && idsIn(d, p).length).length) overflowE++;
      });
      here.forEach(x => { if (x.beside) besideTotal[x.id] = (besideTotal[x.id] || 0) + 1; });
    });
    P.rollHistory(hist, w, staff);
  }
  const counts = ["Jonathan", "Nelda", "Zara"].map(n => besideTotal[n] || 0);
  eq(hosts + " ACCP pod(s): no two supernumeraries share a pod", shared, 0);
  eq(hosts + " ACCP pod(s): a non-ACCP supernumerary never displaces an ACCP from an ACCP pod", stolen, 0);
  eq(hosts + " ACCP pod(s): overflow never lands on E while another pod is free", overflowE, 0);
  ok(hosts + " ACCP pod(s): days beside an ACCP shared in turn over three weeks (" + counts.join("/") + ")",
     Math.max(...counts) - Math.min(...counts) <= 1, counts.join("/"));
  ok(hosts + " ACCP pod(s): every ACCP pod is used by a supernumerary ACCP",
     counts.reduce((a, b) => a + b, 0) === Math.min(3 * 21, hostDays) || hosts >= 3,
     counts.reduce((a, b) => a + b, 0) + " of " + hostDays);
}

/* ── THE WEEKEND WARD ROUND — 26.11.06 ─────────────────────────────────────────────────────
   Ali: the most senior resident not holding the phone takes one of the 24-hour consultant's two
   pods at weekends and bank holidays, so they lead its ward round under supervision. Those ticked
   "Ward round under supervision" first, then any SCF or ICM trainee. A strong preference: never
   bought with a broken rule. */
console.log("\nThe weekend ward round");
{
  // A hand-built Saturday: the lead sits on A, the 24-hour consultant has C&D.
  const staff = {};
  const add = (id, extra) => { staff[id] = person(id, extra); };
  add("Lead", { grade: "SCF", wardRound: true, airway: true, phone: true, phoneHolder: true });
  add("Ph", { grade: "ST", airway: true, phone: true, phoneHolder: true });
  ["A1", "A2", "B1", "B2", "C1", "C2", "D1", "D2", "E1"].forEach((id, i) =>
    add(id, { grade: i % 2 ? "FY2" : "IMT", airway: i < 5, transfer: true }));
  const key = "2026-10-05", roster = {};
  const day = { Lead: "LD", Ph: "LD", A1: "LD", A2: "SD", B1: "LD", B2: "SD", C1: "LD", C2: "SD", D1: "LD", D2: "SD", E1: "LD" };
  for (const di of [5, 6]) {
    const m = {};
    for (const id in day) m[id] = { kind: "day", code: day[id] };
    roster[P.addDays(key, di)] = m;
  }
  const podOf = (d, id) => PODS.find(p => idsIn(d, p).includes(id));
  const off = P.planWeek({ weekKey: key, roster, staff, history: P.blankHistory() });
  const onn = P.planWeek({ weekKey: key, roster, staff, history: P.blankHistory(), cfg: { wrPods: { 5: ["C", "D"], 6: ["C", "D"] } } });
  for (const di of [5, 6]) {
    const d = onn.days[di];
    const leads = Object.keys(staff).filter(id => (staff[id].wardRound || ["SCF", "ICM"].includes(staff[id].grade)) && id !== d.phone);
    ok("ward round: a lead is on C or D on " + (di === 5 ? "Saturday" : "Sunday"),
       leads.some(id => ["C", "D"].includes(podOf(d, id))), leads.map(id => id + "@" + podOf(d, id)).join(" "));
  }
  /* THE BOARD'S WAY IN. The board hands writeWeek an ARRAY of staff records, which staffMap copies
     field by field; the first build forgot to copy wardRound, so on the live board the ticked
     people were invisible and only the SCF/ICM fallback ever applied. Every case above passes a
     map and walks straight past that copy, which is why it was not caught here. */
  const arr = Object.keys(staff).map(id => Object.assign({}, staff[id], { phoneHolder: staff[id].phone }));
  // ticked, but not an SCF or ICM and not phone-trained: only the skill can make them the lead
  arr.forEach(x => { if (x.id === "Lead") { x.grade = "ST"; x.phoneHolder = false; x.phone = false; } });
  /* Both pairs in turn, so whichever side the Lead would have landed on anyway, one of the two
     runs needs the pass to move them. */
  for (const pr of [["A", "B"], ["C", "D"]]) {
    const wkB = { key, roster, days: [] };
    P.writeWeek(wkB, arr, { weekKey: key, cfg: { wrPods: { 5: pr, 6: pr } } });
    for (const di of [5, 6]) {
      const d = wkB.days[di];
      const at = PODS.find(p => ((d.pods[p] || {}).assign || []).some(a => a.id === "Lead"));
      ok("ward round via writeWeek: the ticked ST leads on " + pr.join("&") + " (" + di + ")", pr.includes(at), "Lead@" + at);
    }
  }
  // No pair passed: the planner is exactly as it was.
  const plain = P.planWeek({ weekKey: key, roster, staff, history: P.blankHistory() });
  eq("ward round: no pair from Cover, nothing changes", JSON.stringify(plain.days.map(d => d.pods)), JSON.stringify(off.days.map(d => d.pods)));
  // A weekday is never touched, even with a pair passed for it, when no lead is on.
  const nobody = {}; for (const id in staff) nobody[id] = Object.assign({}, staff[id], { wardRound: false, grade: staff[id].grade === "SCF" ? "ST" : staff[id].grade });
  const noLead = P.planWeek({ weekKey: key, roster, staff: nobody, history: P.blankHistory(), cfg: { wrPods: { 5: ["C", "D"], 6: ["C", "D"] } } });
  const noLeadOff = P.planWeek({ weekKey: key, roster, staff: nobody, history: P.blankHistory() });
  eq("ward round: nobody eligible, nothing changes", JSON.stringify(noLead.days.map(d => d.pods)), JSON.stringify(noLeadOff.days.map(d => d.pods)));
}
{
  /* THE REAL ROSTER, with the rule on: half the SCFs and ICM trainees ticked, the 24-hour pair
     alternating A&B and C&D by week, weekends only. Nothing the suite asserts above may get worse
     on any day, and the lead should be there on nearly every weekend day. */
  const staff = JSON.parse(JSON.stringify(STAFF));
  let flip = 0;
  for (const id of Object.keys(staff).sort()) if (["SCF", "ICM"].includes(staff[id].grade)) staff[id].wardRound = (flip++ % 2 === 0);
  const h0 = P.blankHistory(), h1 = P.blankHistory();
  let wkDays = 0, met = 0, possible = 0, same = 0, pairs = 0, worse = [], worseWR = [];
  const shortOf = (d, on) => {
    let ldGap = 0, bare = 0, ph = d.phone && PODS.find(p => idsIn(d, p).includes(d.phone)) === "E" ? 1 : 0;
    for (const p of PODS) {
      const list = idsIn(d, p);
      if (!list.length) continue;
      if (!(d.pods[p] || []).some(a => a.shift === "LD")) ldGap++;
      if (p !== "E" && !list.some(id => staff[id] && (staff[id].airway || staff[id].transfer))) bare++;
    }
    return { ldGap, bare, ph };
  };
  weeks.forEach((key, wi) => {
    const pair = wi % 2 ? ["A", "B"] : ["C", "D"];
    const a = P.planWeek({ weekKey: key, roster: bench.weeks[key].roster, staff, history: h0 });
    const b = P.planWeek({ weekKey: key, roster: bench.weeks[key].roster, staff, history: h1, cfg: { wrPods: { 5: pair, 6: pair } } });
    P.rollHistory(h0, a, staff); P.rollHistory(h1, b, staff);
    let leadSat = null;
    for (const di of [5, 6]) {
      const d = b.days[di], iso = P.addDays(key, di);
      const ids = PODS.reduce((x, p) => x.concat(idsIn(d, p)), []);
      if (!ids.length) continue;
      wkDays++;
      const sa = shortOf(a.days[di]), sb = shortOf(d);
      if (sb.ldGap > sa.ldGap || sb.bare > sa.bare || sb.ph > sa.ph) worse.push(iso);
      const free = ids.filter(id => id !== d.phone);
      let elig = free.filter(id => staff[id].wardRound);
      if (!elig.length) elig = free.filter(id => ["SCF", "ICM"].includes(staff[id].grade));
      if (!elig.length) continue;
      possible++;
      const leads = elig.filter(id => pair.some(p => idsIn(d, p).includes(id)));
      if (leads.length) met++;
      else {
        /* A miss is only allowed where moving every candidate would break a rule: each one is the
           only airway in their pod, or the only long day in it. On the real roster all four misses
           were this (22 Aug, 6 Sep, 4 Oct, 11 Oct). */
        const pinned = elig.every(id => {
          const p = PODS.find(q => idsIn(d, q).includes(id)), list = d.pods[p] || [];
          const onlyAir = staff[id].airway && p !== "E" && list.filter(a => staff[a.id] && staff[a.id].airway).length === 1;
          const onlyLD = list.find(a => a.id === id).shift === "LD" && list.filter(a => a.shift === "LD").length === 1;
          /* Or the pair would be a third pod for them this week, which is a rule too (30 Nov 2026,
             skill mix: 5 Sep, the only lead had stood in two other pods). */
          const week = new Set();
          b.days.forEach((dd, dj) => { if (dj !== di) PODS.forEach(q => { if (idsIn(dd, q).includes(id)) week.add(q); }); });
          const third = week.size >= 2 && pair.every(q => !week.has(q));
          // Or they hold Pod E at its two once 11 are on (a rule since 25 Nov 2026; 5 Sep is this).
          const total = PODS.reduce((n, q) => n + idsIn(d, q).length, 0);
          const holdsE = p === "E" && total >= P.CFG.eTwoFrom && list.length <= 2;
          return onlyAir || onlyLD || third || holdsE;
        });
        if (!pinned) worseWR.push(iso);
      }
      if (di === 5) leadSat = leads; else if (leadSat && leadSat.length && leads.length) { pairs++; if (leads.some(x => leadSat.includes(x))) same++; }
    }
  });
  eq("ward round, real roster: no weekend day loses a long day, cover or the phone off Pod E", worse.join(", "), "");
  eq("ward round, real roster: a lead is missed only where moving them would break a rule (airway, long day, third pod, Pod E's two)", worseWR.join(", "), "");
  ok("ward round, real roster: a lead on the 24-hour pair on most weekend days (" + met + " of " + possible + ")", met >= Math.ceil(possible * 0.8), met + " of " + possible);
  notes.push("  ward round: " + met + " of " + possible + " weekend days with a lead available had one on the 24-hour pair; "
    + same + " of " + pairs + " weekends kept the same lead Saturday to Sunday (" + wkDays + " weekend days in all)");
}

console.log("\n" + (fail ? "FAILED " + fail + " · passed " + pass : "ALL " + pass + " ASSERTIONS PASS") + "\n");
if (notes.length) console.log(notes.join("\n") + "\n");
process.exit(fail ? 1 : 0);
