/*
 * THE WEEK PLANNER — one file, no dependency on the board, drop-in.
 *
 * It replaces the way the pod board decides who goes where. The board decides one person at a
 * time, one day at a time, never looks back, and then runs four tidy-up passes that each move two
 * people to fix one thing. This decides the WHOLE WEEK at once, prices everything the unit cares
 * about, and keeps improving the week until it cannot find a better arrangement. Then it never
 * touches it again: a person off sick repairs that day and only that day.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 * THE RULES IT OBEYS, in the order they give way (docs/POD-STRENGTH-ALGORITHM.md, ratified).
 * Everything above costs more than any combination of everything below it, so the search can
 * never buy a higher rule with a pile of lower ones.
 *
 *   1  a long day in every pod that has people in it            never yields
 *   2  airway, or failing that transfer, in A-D                 POD E IS EXCLUDED
 *   3  nobody on three pods in a week
 *   4  the day phone never on Pod E
 *   5  Pod E never the biggest, and no long day on E before A-D
 *   6  out and back in a week allowed, but it should be uncommon
 *
 * Supernumeraries are placed LAST and counted nowhere. Locums are counted like anybody else.
 * Where a pod genuinely cannot be covered the gap is left on Pod E, and said out loud.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 * WHAT IS NEW HERE, over the from-scratch arm that won the 26.08.19 bake-off (85.4 against the
 * live board's 67.1). Each of these was one of that arm's three losing standards:
 *
 *   A SICK DAY REPAIRS THAT DAY ONLY.  `repairDay` never replans the week. The winning arm
 *      replanned, and one person going off moved fifteen others — a direct breach of a ratified
 *      rule and, on its own, a reason it could not ship.
 *
 *   THE WEEKEND MOVES WITHIN A PAIR.  If somebody must change pod between Saturday and Sunday,
 *      A-B and C-D are the cheap moves and everything else is priced.
 *
 *   THE FIVE PODS OVER A WHOLE PLACEMENT.  Not by shuffling people inside a week — that was
 *      tried, and it made both the churn and the share worse. The rotation happens BETWEEN weeks,
 *      in the choice of home pod: the pod you have done least of is the pod you are given next.
 *      It costs nothing inside a week and it is the only thing that ever moved this measure.
 *
 * Everything else is carried over deliberately, because it was swept rather than chosen: the
 * search itself, pricing every move and not just the ones past the cap, pricing a second pod, and
 * the restarts. See the header of docs/bench/claude-planner.js for those numbers.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 * PROJECT RULE 1 — nothing here needs a code edit. Every weight and every threshold is in CFG,
 * which the page overrides from Setup. The values below are the fallback, not the setting.
 */
(function (root) {
  "use strict";

  var PODS = ["A", "B", "C", "D", "E"];
  var AD = ["A", "B", "C", "D"];
  var PAIR = { A: "B", B: "A", C: "D", D: "C" };

  /* ── every number, all in one place ──────────────────────────────────────────────────────
     THE GAPS ARE THE BREAK ORDER, and they are strict: each rule costs more than every rule
     below it added together, several times over, so the search can never buy a broken rule with
     a bundle of cheap ones. `planner-tests.js` asserts that arithmetic, because the first draft
     of these numbers failed it — a cover gap could be bought with a third pod, a phone on Pod E
     and a couple of extra moves, which is exactly the trade the four old repair passes made
     every night. Strict pricing cost 1.5 points on the 19-week store data and gained 0.3 on the
     13-week Optima roster; the whole of that 1.5 was one weekend move out of two. */
  var CFG = {
    // rules, in break order
    noLongDay: 40000,         // 1 · a staffed pod with nobody on a long day
    coverNone: 20000,         // 2 · an A-D pod with neither airway nor transfer
    coverTransferOnly: 60,    //     transfer instead of airway: acceptable, not ideal
    thirdPod: 10000,           // 3 · a third pod in one week
    phoneOnE: 3300,           // 4 · the day phone on Pod E
    eLongDayEarly: 3000,      // 5 · Pod E takes a long day before A-D have one
                              // Repriced 26.09.19 (was 12000 / 4000 / 1400 / 600 / 520): at 520, rule 5
                              // could be bought by airway-off-E (420) plus one move, and was, on
                              // 2026-09-17 and 2026-10-20 of the bench. Rules 4 and 5 now outrank
                              // every preference below added together; the test asserts it.
    gapNotOnE: 800,          //     a pod left empty that is not Pod E
    eBiggest: 260,            //     Pod E the biggest — below a third pod, as measured 26.08.15
    extraMove: 90,            // 6 · out and back
    anyMove: 50,              //     ...and the first move is not free either
    secondPod: 70,            //     ...nor is a second pod

    // preferences — may never break a rule
    spread: 150,              // pods within one of each other
    weekendCross: 600,        // a Sat-to-Sun move that leaves the pair
    allNewPod: 300,           // a pod carried entirely by people in their first weeks
    noPhoneTrained: 40,       // an A-D pod with nobody phone-trained
    airwayOnE: 420,           // airway does a lower share of Pod E — 140 left it there on 16% of days
    airwayLDPairGap: 200,     // one side of the unit (A/B or C/D) has no airway long day while the
                              // other has one to spare — Ali, 26.08.25, after a 7-LD day left C/D
                              // bare: "aim to have 1 airway LD on A/B and C/D". Only charged when
                              // the day genuinely has enough airway long days to split (2+); a day
                              // with one airway long day on the whole unit cannot be fixed by
                              // moving anybody and is not charged for it.
    eUnfair: 2,               // per day of Pod E already carried recently
    neuroOffCD: 14,           // the 60-70% band, per person
    accpStack: 25,
    accpGap: 18,
    accpSpread: 60,          // 30 Nov 2026, weekdays (skillMix): an A-D pod with no ACCP while another has two
    offHome: 20,              // a day spent outside your own home pod

    // home pods, chosen once a week, and the only place cross-week rotation happens
    rotate: 26,               // per day already spent in that pod over the whole stay
    rotateWindow: 60,         // ...counted over this many pod-days, so it forgets slowly

    // thresholds
    newDays: 91,              // inside this many days of starting = "new"
    eMemoryDecay: 0.88,       // how fast Pod E fairness forgets, per week
    phoneBusiestBudget: 1900, // R06 · what moving the holder into the busiest pod may cost the
                              // week. 1900 since the 19 Sept repricing: under the cheapest rule, so
                              // it may spend any preference and never a rule. (Was 0: at the old
                              // prices 130 (two off-home days and a move)
                              // was tried on 19 Sept and let a swap through that broke rule 5 on
                              // 2026-10-20, because cost deltas net out -- a 520 gate can hide
                              // behind a 600 saving elsewhere. Until a gate-aware budget exists,
                              // the phone pass may not make the week one point worse. On the
                              // 13-week bench that was 75 of 91 days in a fullest pod.) Now 83.
    spareLDBudget: 1900,      // Ali, 26.09.19: "if theres more than 5 LD on the phone LD needs to
                              // double up with the extra LD" -- a RULE. When choosing the holder
                              // cannot satisfy it, the holder is swapped, long day for long day,
                              // into the pod that has two. Long-day counts do not change, Pod E is
                              // never touched, so no long-day gate can move. Priced just under
                              // the cheapest rule (eLongDayEarly), so it may spend any preference
                              // -- a weekend pair broken both ways, 1200, was what w/c 21 Sept
                              // needed on the Sunday -- and can never buy a broken rule.
    ldSpreadBudget: 300,      // 26.10.08 · what spreading piled-up long days may cost the week: a swap
                              // moves two people (two moves, maybe two off-home days), never a rule.
    phoneMaxPerWeek: 2,
    phoneMinShifts: 2,        // never the phone in your first two rostered shifts
    weekMoveCap: 1,           // moves per person per week before it costs extra
    nightEFrom: 5,            // Pod E is covered alone, by the phone holder, from this many on
    /* ...and from six on somebody ELSE covers E while the phone holder floats, in no pod (night.F) —
       Ali, 26.09.30: "when 6 on make a separate category floating phone holder (only show when 6
       people)". Six on: A&B 2, C&D 2, E 1, floating 1. (26.09.29 had the holder as a third person
       on the junior side; every hand-over of the phone then moved somebody across.) */
    nightPhoneInSideAt: 6,
    /* Seniority, most senior first — the board passes its own GRADE_RANK so there is one ranking;
       this copy is only for when the planner runs on its own (the tests). */
    gradeRank: { CON: -1, ICM: 0, ST: 1, SCF: 2, Anaes: 3, ACCP: 4, ACCS: 5, CT: 6, IMT: 7, RCF: 8, JCF: 9,
      ED: 10, Neurology: 11, FY2: 12, FY1: 13, Other: 14 },
    nightBalanceSides: true,  // keep A&B and C-D-E within one of each other
    restarts: 16,
    maxEvals: 6000,
    /* THE WEEKEND WARD ROUND -- 26.11.06. What the pass below may cost the week to put a senior
       resident on one of the 24-hour consultant's two pods: anything up to, never including, the
       cheapest rule (eLongDayEarly, 3000), so it can spend any preference and never break airway
       cover, a long day in every pod, the phone off Pod E or a third pod. */
    wardRoundBudget: 2900,
    wardRoundSamePerson: 300,   // a lead who led yesterday is worth this much to keep for Sunday
    wardRoundFallback: ["SCF", "ICM"],  // when nobody ticked for it is free, any of these grades
    podLimitBreach: 60000,    // somebody in a pod they are kept out of (POD_LIMITS): above every rule
    podMin: 2,                // A-D
    podEMin: 1,
    /* RULES FROM 25 NOV 2026 (Ali). Priced above every preference and just under the third-pod rule
       (10000), so the search never buys one with a third pod; phoneHardRule then makes them hold
       outright, again without a third pod, a lost long day or lost cover. */
    eTwoFrom: 11,             // Pod E has two once this many are on ("Poddy can't have only one")
    spreadMax: 2,             // A-D this far apart is uneven (the board's own spreadMax setting)
    holdBalance: true,        // phoneHardRule also evens the pods (29 Nov 2026)
    /* SKILL MIX, 30 Nov 2026 (Ali: "up to 3 ... add those in without breaking them"), from what Cat
       Latham undid by hand on Mon 30 Nov and Fri 4 Dec: ACCPs one to a pod before any pod has two,
       spare long days spread once the phone pod has its two, and somebody airway-trained in the
       phone pod besides the holder. Priced well under every rule above, and in holdDayRules
       weighted so they can never trade against one of those. */
    skillMix: true,
    ldPile: 100,              // per long day an A-D pod is ahead of another, beyond one (phone pod's 2nd discounted)
    holderAirway: 150,        // phone pod has no airway-trained person besides the holder, while another A-D pod has two
    /* POD E LONG-DAY HEAVY, 13 Dec 2026 (Cat Latham, w/c 14 Dec: Pod E had three long days while
       Pod D had one; "one LD and two SD clinicians would generally be sufficient. Where there are
       spare LD clinicians once the other pods have adequate LD cover, we could allocate an
       additional LD clinician to Pod E"). ldPile only compares A-D, so nothing priced a second or
       third long day on E. Per long day E holds beyond the fewest any staffed A-D pod has (and
       beyond one). Weekdays, with the rest of the skill mix. */
    eLDHeavy: 500,             // 17 of 65 bench weekdays E-heavy -> 2; pods per person per week 1.239 -> 1.254
    eUnderTwo: 9000,
    /* NO POD OF ONE BESIDE A POD OF THREE -- 25 Dec 2026 (Ali: "There should never be a pod of 1 and
       a pod of 3"). Sun 3 Jan 2027 was written A 3, B 2, C 1, D 3, E 2 from 11 people: `spread` (150)
       is a preference, so the week search bought continuity with it, and the day check weighed it
       under "holder in the fullest pod" and stopped there. Across all five pods (an empty pod counts
       as none, so emptying Pod E is no way round it) once five are on, fullest minus thinnest is never more than one. Held outright by phoneHardRule (weighted
       above the holder rule, with a two-move repair), not priced in the search. */
    podGap: 0,                // 0 in the search on purpose, like phoneNotFullest: priced at 9500 it reshuffled
                              // other days (Pod E long days 4 of 65, ward round 18 of 25). phoneHardRule holds it outright.
    phoneNotFullest: 0,       // 0 in the search on purpose: priced, the phone passes' budgets bought third pods
                              // with it (13-week bench: 6). phoneHardRule enforces it outright instead.   // the day phone holder in a pod smaller than the fullest of A-D
    phoneNoSpareLD: 0,        // the same    // a spare long day on the day, and not in the holder's pod
    /* POD E DRIFT. 13 weeks to 30 Nov 2026 on the live board: non-airway people's fair share of
       Pod E is about 30%, and they ran from 14% to 50%. eUnfair (2 a decayed E day) was too weak
       to matter in the week search. Each E day now costs eDrift for every point the person is
       already over their fair share across their stay, and earns it back for every point under,
       so the search fills E from whoever is furthest behind. */
    eDrift: 20,               // swept on the 13-week bench: 0 gave non-airway E shares of 0-54% (sd 15.7), 4 gave 17-55%, 10 gave 17-39%, 20 gives 21-37% (sd 4.2)
    eDriftHome: 8,
    eDriftMin: 10,            // shifts on record before a person's share is trusted
    eDriftCap: 30,            // points either way
    /* THE WEEKEND HOLD (ratified): Saturday's pod holds into Sunday, with at most one swap, the
       phone holder never the one who moves. */
    weekendMove: 0,
    weekendExtraMove: 250,
    weekendPhoneDonor: 600
  };

  /* ── A PERSON KEPT TO CERTAIN PODS FOR A WHILE — 26.10.23 ───────────────────────────────
     Ali: "a request that cath latham is not allocated to pod E for 3 months ... start
     that from the next rota write for 3 months and then automatically stop that after 3 months".
     One entry per person: the pods they may be in, and the dates it applies (inclusive). Outside
     those dates the entry does nothing, so it stops on its own and needs no tidying. A staff record
     can carry the same shape as `podLimit`, which wins over this list.
     Enforced everywhere a pod is chosen: priced out of the week planner (podLimitBreach, above
     every rule), repaired after the phone and long-day passes, kept out of Pod E at night, never
     chosen by the day repair, and flagged red by the board's day check if a hand puts them there. */
  var POD_LIMITS = {
    CathrynLatham2: { pods: "ABCD", from: "2026-11-02", until: "2027-02-01",
      why: "Requested 23 Oct 2026: not Pod E, for three months (Pod D is fine, Ali 23 Oct)" }
  };
  function podLimitOf(s) {
    if (!s) return null;
    return s.podLimit || POD_LIMITS[s.id] || null;
  }
  /* Night seats are "AB", "CDE", "E" and "F" (floating): only Pod E is a pod a limit can close. */
  function podAllowed(s, iso, pod) {
    var L = podLimitOf(s);
    if (!L || !iso || !pod) return true;
    if (L.from && iso < L.from) return true;
    if (L.until && iso > L.until) return true;
    return String(L.pods || "").indexOf(pod) >= 0;
  }

  // ── small helpers ───────────────────────────────────────────────────────────────────────
  function addDays(iso, n) {
    var d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function daysBetween(a, b) {
    return Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);
  }
  function blankHistory() {
    return { eDays: {}, phoneHeld: {}, phoneElig: {}, podDays: {}, shifts: {}, home: {},
      nightPhone: {}, nightElig: {}, nightSide: {}, lastNightPhone: null, superAccp: {} };
  }

  /* Pods within one of each other, Pod E the smallest, and FREE WHICH POD CARRIES THE SPARE.
     The old board pinned each pod to an exact number and rotated the spare A-B-C-D by week,
     which is what makes somebody move on a Tuesday for no clinical reason. */
  function capsFor(n) {
    var base = Math.floor(n / 5), rem = n % 5, cap = {};
    for (var i = 0; i < PODS.length; i++) {
      var p = PODS[i];
      cap[p] = base + (p === "E" ? 0 : (rem > 0 ? 1 : 0));
    }
    if (rem === 0) cap.E = base;
    return cap;
  }

  /* ── who is on, and in what capacity ─────────────────────────────────────────────────────
     Counted staff and supernumeraries are separated here and never mixed again: a supernumerary
     cannot make a pod too big, too small or short of a long day, and must never compete for a
     place beside somebody who is counted. */
  function dutiesFor(weekKey, roster, staff, cfg) {
    var on = [], supers = [], isNew = {};
    for (var di = 0; di < 7; di++) {
      var iso = addDays(weekKey, di), r = roster[iso] || {}, m = {}, sup = [];
      for (var id in r) {
        if (r[id].kind !== "day") continue;
        var s = staff[id] || {};
        if (s.supernum) { sup.push(id); continue; }
        m[id] = String(r[id].code || "").toUpperCase().indexOf("LD") === 0 ? "LD" : "SD";
        if (isNew[id] === undefined)
          isNew[id] = !!(s.start && daysBetween(s.start, iso) < cfg.newDays);
      }
      on.push(m); supers.push(sup);
    }
    return { on: on, supers: supers, isNew: isNew };
  }

  /* ── 1 · HOME PODS, WEEKEND FIRST ────────────────────────────────────────────────────────
     Everybody gets one, including the 40% who work one or two days a week — it costs nothing
     and it stops a two-day person being split across two pods.

     The weekend is settled first because it has almost no freedom: nine to eleven people across
     five pods, in paired crews. Then Friday and Monday, which touch it. Then the midweek, which
     has the slack to absorb whatever is left.

     THIS IS ALSO WHERE THE FIVE-PODS-OVER-A-PLACEMENT AIM LIVES. A pod the person has done least
     of is cheaper than one they have done most of, so over a placement the home pod rotates by
     itself. Inside a week it changes nothing, which is exactly why it works where shuffling
     people mid-week did not. */
  function homePods(on, staff, hist, cfg) {
    var home = {}, ORDER = [5, 6, 4, 0, 1, 2, 3];
    /* ── MONDAY REMEMBERS SUNDAY ────────────────────────────────────────────────────────────
       Ali, 26.09.18, from the unit: "lack of continuity for peopl on a pod over the weekend but
       differnet one on monday". Measured on the live board: people stay in the same pod 73.8% of
       consecutive days inside a week and 35.7% Sunday into Monday. Half as good.

       The cause was one line and its absence. `rollHistory` has always finished every week with
       `hist.home = week.home || hist.home` — and nothing had ever read it. Home pods were chosen
       from scratch every week, so the `offHome` cost, which is what keeps a person in one place,
       meant nothing at all across the week boundary. Monday had no memory of Sunday by
       construction rather than by a missing rule.

       SEEDING `home` FROM IT DIRECTLY WAS TRIED FIRST AND BROKE RATIFIED RULE 5: a carried person
       claimed their pod in the loop below before the long-day and airway sort ran, and took a slot
       a long day needed. So the carry is SCORED instead, at 14 — beneath the long-day term (40)
       and the airway term (20), where it can tip a choice between equal pods and can never take a
       pod the day needs elsewhere. Measured on the 13-week Optima roster: Sunday→Monday continuity
       14.3% → 38.1%, pods per person per week 1.156 → 1.137, Pod E long-day gaps 6 → 5, and the
       planner suite stays green. */
    var carried = (hist && hist.home) || {};
    var S = function (id) { return staff[id] || {}; };
    for (var oi = 0; oi < ORDER.length; oi++) {
      var di = ORDER[oi], ids = Object.keys(on[di]);
      if (!ids.length) continue;
      var cap = capsFor(ids.length);
      var cnt = {}, ld = {}, air = {}, accp = {}, ph = {};
      for (var i = 0; i < PODS.length; i++) { var p0 = PODS[i]; cnt[p0] = 0; ld[p0] = 0; air[p0] = 0; accp[p0] = 0; ph[p0] = 0; }
      var note = function (p, id) {
        cnt[p]++;
        if (on[di][id] === "LD") ld[p]++;
        if (S(id).airway) air[p]++;
        if (S(id).phoneHolder || S(id).phone) ph[p]++;
        if (S(id).grade === "ACCP") accp[p]++;
      };
      var todo = [];
      for (var k = 0; k < ids.length; k++) {
        var id2 = ids[k], h = home[id2];
        if (h && cnt[h] < cap[h]) note(h, id2); else todo.push(id2);
      }
      // long days first, then airway: the two things a pod cannot do without
      todo.sort(function (a, b) {
        return ((on[di][b] === "LD") - (on[di][a] === "LD")) ||
               ((S(b).airway ? 1 : 0) - (S(a).airway ? 1 : 0)) ||
               String(S(a).name || a).localeCompare(String(S(b).name || b));
      });
      for (var t = 0; t < todo.length; t++) {
        var id = todo[t], best = null, bs = -Infinity;
        var seen = hist.podDays[id] || {};
        var total = 0;
        for (var q = 0; q < PODS.length; q++) total += seen[PODS[q]] || 0;
        var scale = total > cfg.rotateWindow ? cfg.rotateWindow / total : 1;
        for (var pi = 0; pi < PODS.length; pi++) {
          var p = PODS[pi];
          if (cnt[p] >= cap[p]) continue;
          var sc = (cap[p] - cnt[p]) * 5;
          if (on[di][id] === "LD") { if (!ld[p]) sc += 40; if (p === "E") sc -= 30; }
          if (S(id).airway) { if (p !== "E" && !air[p]) sc += 20; if (p === "E") sc -= 60; }
          else if (S(id).transfer && p !== "E" && !air[p]) sc += 8;
          if ((S(id).phoneHolder || S(id).phone) && p !== "E" && !ph[p]) sc += 6;
          if (S(id).neuro && (p === "C" || p === "D")) sc += 18;
          if (S(id).grade === "ACCP") { if (!accp[p]) sc += 10; else sc -= 12 * accp[p]; }
          if (carried[id] === p) sc += 14;        // last week's pod — see MONDAY REMEMBERS SUNDAY
          if (p === "E") sc -= (hist.eDays[id] || 0) * 3;
          if (p === "E") sc -= cfg.eDriftHome * eDriftPoints(id, staff, hist, cfg);
          /* THE ROTATION, over the whole stay — and it runs across A-D only for airway-trained
             people, who are deliberately kept off Pod E. Rotating them onto E for fairness put an
             airway person there on 16% of days and cost more than the fairness was worth. */
          if (p !== "E" || !S(id).airway) sc -= ((seen[p] || 0) * scale) * (cfg.rotate / 10);
          if (sc > bs) { bs = sc; best = p; }
        }
        home[id] = best || "A";
        note(home[id], id);
      }
    }
    return home;
  }

  // ── 2 · seed each day from the home pods ────────────────────────────────────────────────
  function seed(on, home, shuffleRound) {
    var out = [];
    for (var di = 0; di < 7; di++) {
      var ids = Object.keys(on[di]), byPod = {};
      for (var i = 0; i < PODS.length; i++) byPod[PODS[i]] = [];
      if (!ids.length) { out.push(byPod); continue; }
      if (shuffleRound) {
        for (var j = ids.length - 1; j > 0; j--) {
          var m = (j * 2654435761 + shuffleRound * 40503 + ids.length) % (j + 1);
          var tmp = ids[j]; ids[j] = ids[m]; ids[m] = tmp;
        }
      }
      var cap = capsFor(ids.length), spill = [];
      for (var k = 0; k < ids.length; k++) {
        var h = home[ids[k]];
        if (h && byPod[h].length < cap[h]) byPod[h].push(ids[k]); else spill.push(ids[k]);
      }
      for (var s = 0; s < spill.length; s++) {
        var room = [];
        for (var q = 0; q < PODS.length; q++) if (byPod[PODS[q]].length < cap[PODS[q]]) room.push(PODS[q]);
        room.sort(function (a, b) { return byPod[a].length - byPod[b].length; });
        byPod[room[0] || "A"].push(spill[s]);
      }
      out.push(byPod);
    }
    return out;
  }

  /* ── 3 · WHAT A WEEK COSTS ───────────────────────────────────────────────────────────────
     Called tens of thousands of times by the search, so it keeps its allocations down: no Sets,
     no sorts, and the per-person pod list is a string because a week has five pods in it. */
  /* Points over (positive) or under (negative) a person's fair share of Pod E across their stay.
     Airway-trained people are kept off E on purpose and score nothing here. */
  function eDriftPoints(id, staff, hist, cfg) {
    var s = staff[id] || {};
    if (s.airway || !cfg._eFair) return 0;
    var seen = (hist.podDays || {})[id];
    if (!seen) return 0;
    var n = 0;
    for (var i = 0; i < PODS.length; i++) n += seen[PODS[i]] || 0;
    if (n < cfg.eDriftMin) return 0;
    var pts = 100 * ((seen.E || 0) / n - cfg._eFair);
    return Math.max(-cfg.eDriftCap, Math.min(cfg.eDriftCap, pts));
  }
  /* Pod E's fair share for somebody not airway-trained: Pod E's seats over the non-airway people on,
     averaged over the week's days. */
  function eFairFor(on, staff) {
    var sum = 0, days = 0;
    for (var di = 0; di < on.length; di++) {
      var ids = Object.keys(on[di]), nonAir = 0;
      if (ids.length < 5) continue;
      for (var i = 0; i < ids.length; i++) if (!(staff[ids[i]] || {}).airway) nonAir++;
      if (!nonAir) continue;
      sum += Math.min(1, capsFor(ids.length).E / nonAir); days++;
    }
    return days ? sum / days : 0;
  }

  /* The skill mix for one day: byPod { A: [ids] }, m { id: "LD"|"SD" }. */
  function skillMixParts(byPod, m, staff, holder) {
    var hp = null, ldAdj = [], holderMate = false, maxAir = 0;
    for (var i = 0; i < AD.length; i++) if (holder && (byPod[AD[i]] || []).indexOf(holder) >= 0) hp = AD[i];
    var accpGaps = 0, accpExtra = 0;
    for (var j = 0; j < AD.length; j++) {
      var p = AD[j], l = byPod[p] || [], n = 0, a = 0, c = 0;
      if (!l.length) continue;
      for (var k = 0; k < l.length; k++) {
        var st = staff[l[k]] || {};
        if (m[l[k]] === "LD") n++;
        if (st.airway) { a++; if (p === hp && l[k] !== holder) holderMate = true; }
        if (st.grade === "ACCP") c++;
      }
      ldAdj.push(p === hp ? Math.max(0, n - 1) : n);
      if (a > maxAir) maxAir = a;
      if (!c) accpGaps++; else accpExtra += c - 1;
    }
    var pile = ldAdj.length ? Math.max(0, Math.max.apply(null, ldAdj) - Math.min.apply(null, ldAdj) - 1) : 0;
    // Pod E's long days against the A-D pod with fewest (raw counts: a phone pod's spare is cover too)
    var eLD = 0, minAD = Infinity, le = byPod.E || [];
    for (var e1 = 0; e1 < le.length; e1++) if (m[le[e1]] === "LD") eLD++;
    for (var e2 = 0; e2 < AD.length; e2++) {
      var lq = byPod[AD[e2]] || [], nq = 0;
      if (!lq.length) continue;
      for (var e3 = 0; e3 < lq.length; e3++) if (m[lq[e3]] === "LD") nq++;
      if (nq < minAD) minAD = nq;
    }
    var eHeavy = minAD === Infinity ? 0 : Math.max(0, eLD - Math.max(1, minAD));
    return { pile: pile, noMate: !!(hp && !holderMate && maxAir >= 2), accp: Math.min(accpGaps, accpExtra), eHeavy: eHeavy };
  }
  function skillMixCost(byPod, m, staff, holder, cfg) {
    var x = skillMixParts(byPod, m, staff, holder);
    return cfg.ldPile * x.pile + (x.noMate ? cfg.holderAirway : 0) + cfg.accpSpread * x.accp + (cfg.eLDHeavy || 0) * x.eHeavy;
  }

  function weekCost(plan, on, home, staff, hist, isNew, cfg) {
    var cost = 0, podsOf = {}, lastPod = {}, moves = {}, neuroCD = {}, neuroTot = {};
    var S = function (id) { return staff[id] || {}; };
    var satPod = {}, sunPod = {};

    for (var di = 0; di < 7; di++) {
      var byPod = plan[di], m = on[di];
      var ids = Object.keys(m);
      if (!ids.length) continue;
      var size = {}, ld = {}, air = {}, ldAir = {}, tr = {}, accp = {}, phTrained = {}, allNew = {};
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi], list = byPod[p] || [];
        size[p] = list.length; ld[p] = false; air[p] = false; ldAir[p] = 0; tr[p] = false;
        accp[p] = 0; phTrained[p] = false; allNew[p] = list.length > 0;
        for (var li = 0; li < list.length; li++) {
          var id = list[li], s = S(id);
          if (m[id] === "LD") ld[p] = true;
          if (s.airway) air[p] = true;
          if (s.airway && m[id] === "LD") ldAir[p]++;
          if (s.transfer) tr[p] = true;
          if (s.phoneHolder || s.phone) phTrained[p] = true;
          if (s.grade === "ACCP") accp[p]++;
          if (!isNew[id]) allNew[p] = false;

          var had = podsOf[id] || (podsOf[id] = "");
          if (had.indexOf(p) < 0) podsOf[id] = had + p;
          if (lastPod[id] && lastPod[id] !== p) moves[id] = (moves[id] || 0) + 1;
          lastPod[id] = p;
          if (di === 5) satPod[id] = p;
          if (di === 6) sunPod[id] = p;

          if (cfg.weekKey && !podAllowed(s, addDays(cfg.weekKey, di), p)) cost += cfg.podLimitBreach;
          if (p === "E") {
            cost += (hist.eDays[id] || 0) * cfg.eUnfair;
            if (s.airway) cost += cfg.airwayOnE;
          }
          if (s.neuro) {
            neuroTot[id] = (neuroTot[id] || 0) + 1;
            if (p === "C" || p === "D") neuroCD[id] = (neuroCD[id] || 0) + 1;
          }
        }
        if (size[p] > 0 && !ld[p]) cost += cfg.noLongDay;
        if (p !== "E" && size[p] > 0 && !air[p]) cost += tr[p] ? cfg.coverTransferOnly : cfg.coverNone;
        if (p !== "E" && size[p] > 0 && !phTrained[p]) cost += cfg.noPhoneTrained;
        if (size[p] > 0 && allNew[p]) cost += cfg.allNewPod;
        if (accp[p] >= 2) cost += cfg.accpStack * (accp[p] - 1);
      }
      /* ONE AIRWAY LONG DAY EACH SIDE — A&B and C&D — mirroring the night-team split below.
         Only charged when the day has two or more airway long days to work with; one airway
         long day on the whole unit cannot be split and is not the allocator's fault. */
      var abLdAir = (ldAir.A || 0) + (ldAir.B || 0), cdLdAir = (ldAir.C || 0) + (ldAir.D || 0);
      if (abLdAir === 0 && cdLdAir >= 2) cost += cfg.airwayLDPairGap;
      else if (cdLdAir === 0 && abLdAir >= 2) cost += cfg.airwayLDPairGap;
      var mx = -Infinity, mn = Infinity;
      for (var z = 0; z < PODS.length; z++) {
        var v = size[PODS[z]];
        if (v > mx) mx = v;
        if (v < mn) mn = v;
      }
      if (mx - mn > 1) cost += cfg.spread * (mx - mn - 1);
      if (ids.length >= 5) {
        var gMx = 0, gMn = Infinity;
        for (var gz = 0; gz < PODS.length; gz++) { var gv = size[PODS[gz]] || 0; if (gv > gMx) gMx = gv; if (gv < gMn) gMn = gv; }
        if (gMn < Infinity && gMx - gMn > 1) cost += cfg.podGap * (gMx - gMn - 1);
      }
      if (ids.length >= cfg.eTwoFrom && size.E < 2) cost += cfg.eUnderTwo * (2 - size.E);
      var ph = cfg._phone && cfg._phone[di];
      if (ph) {
        var hp = null;
        for (var hq = 0; hq < AD.length; hq++) if ((byPod[AD[hq]] || []).indexOf(ph) >= 0) { hp = AD[hq]; break; }
        if (hp) {
          var mxAD = 0, ldN = 0, staffed = 0, hLD = 0;
          for (var hz = 0; hz < PODS.length; hz++) {
            var pz = PODS[hz], lz = byPod[pz] || [];
            if (pz !== "E" && size[pz] > mxAD) mxAD = size[pz];
            if (size[pz]) staffed++;
            for (var hl = 0; hl < lz.length; hl++) if (m[lz[hl]] === "LD") { ldN++; if (pz === hp) hLD++; }
          }
          if (size[hp] < mxAD) cost += cfg.phoneNotFullest * (mxAD - size[hp]);
          if (m[ph] === "LD" && ldN > staffed && hLD < 2) cost += cfg.phoneNoSpareLD;
        }
      }
      if (size.E) {
        var eList = byPod.E;
        for (var ei = 0; ei < eList.length; ei++) cost += cfg.eDrift * eDriftPoints(eList[ei], staff, hist, cfg);
      }
      if (size.E === mx && size.E > mn) cost += cfg.eBiggest;
      /* WHERE A POD CANNOT BE STAFFED, THE GAP GOES ON POD E, because Pod E is the smallest
         (docs/POD-STRENGTH-ALGORITHM.md). Found 26.08.20 on Wednesday 5 August, a seven-person
         day the planner wrote as 0/2/2/2/1 — Pod A closed while Pod E ran. One day in 91, and
         wrong every time. */
      if (size.E > 0) for (var e1 = 0; e1 < AD.length; e1++) if (size[AD[e1]] === 0) { cost += cfg.gapNotOnE; break; }
      if (ld.E) for (var a1 = 0; a1 < AD.length; a1++) if (size[AD[a1]] > 0 && !ld[AD[a1]]) { cost += cfg.eLongDayEarly; break; }
      var gaps = 0, stacked = false;
      for (var a2 = 0; a2 < AD.length; a2++) {
        if (size[AD[a2]] > 0 && !accp[AD[a2]]) gaps++;
        if (size[AD[a2]] > 0 && accp[AD[a2]] > 1) stacked = true;
      }
      if (gaps && stacked) cost += cfg.accpGap * gaps;
      // Weekdays only: at a weekend the pods are pairs and the ward round lead decides them.
      if (cfg.skillMix && di < 5) cost += skillMixCost(byPod, m, staff, cfg._phone && cfg._phone[di], cfg);
    }

    /* THE WEEKEND. Somebody on both days should keep the same pod; if the numbers will not allow
       it, A-B and C-D are the moves that keep a crew together and anything else is priced. */
    var wMoved = 0;
    for (var wid in satPod) {
      if (sunPod[wid] === undefined || sunPod[wid] === satPod[wid]) continue;
      wMoved++;
      cost += cfg.weekendMove;
      if (PAIR[satPod[wid]] !== sunPod[wid]) cost += cfg.weekendCross;
      if (cfg._phone && cfg._phone[6] === wid) cost += cfg.weekendPhoneDonor;
    }
    if (wMoved > 2) cost += cfg.weekendExtraMove * (wMoved - 2);

    /* 60-70% of a neuro trainee's shifts on C and D, PER PERSON — a band, not a maximum.
       Charging per shift off C/D just drives it to 100%, which is not what was asked for and
       costs every other pod that person's skills. */
    for (var nid in neuroTot) {
      var tot = neuroTot[nid];
      if (tot < 2) continue;
      var share = (neuroCD[nid] || 0) / tot;
      if (share < 0.60) cost += cfg.neuroOffCD * (0.60 - share) * tot * 4;
      if (share > 0.75) cost += cfg.neuroOffCD * (share - 0.75) * tot * 4;
    }
    for (var id2 in podsOf) {
      var n = podsOf[id2].length;
      if (n > 2) cost += cfg.thirdPod * (n - 2);
      if (n > 1) cost += cfg.secondPod * (n - 1);
      var mv = moves[id2] || 0;
      cost += cfg.anyMove * mv;
      if (mv > cfg.weekMoveCap) cost += cfg.extraMove * (mv - cfg.weekMoveCap);
      if (home[id2] && podsOf[id2].indexOf(home[id2]) < 0) cost += cfg.offHome;
    }
    return cost;
  }

  /* FIRST improvement, not best improvement. Best-improvement scans every pair before committing
     to anything — around 950 whole-week evaluations per single swap — and took longer than the
     entire test suite. Taking the first swap that helps and starting again lands in the same
     place for a fraction of the work: it is the cost function, not the search order, that decides
     the answer. */
  function improve(plan, on, home, staff, hist, isNew, cfg) {
    var cost = weekCost(plan, on, home, staff, hist, isNew, cfg);
    var evals = 0, improved = true;
    while (improved && evals < cfg.maxEvals) {
      improved = false;
      for (var di = 0; di < 7 && evals < cfg.maxEvals; di++) {
        var byPod = plan[di], ids = Object.keys(on[di]);
        if (ids.length < 2) continue;
        var where = {}, cap = capsFor(ids.length);
        for (var pi = 0; pi < PODS.length; pi++)
          for (var li = 0; li < byPod[PODS[pi]].length; li++) where[byPod[PODS[pi]][li]] = PODS[pi];
        /* A straight move as well as a swap. Swap-only cannot reach an arrangement that needs one
           pod to grow by one and another to shrink, which is most of what "free which pod carries
           the spare person" is for. */
        for (var i = 0; i < ids.length; i++) {
          var id = ids[i], from = where[id];
          for (var pj = 0; pj < PODS.length; pj++) {
            var to = PODS[pj];
            if (to === from || byPod[to].length >= cap[to]) continue;
            evals++;
            byPod[from].splice(byPod[from].indexOf(id), 1); byPod[to].push(id);
            var c2 = weekCost(plan, on, home, staff, hist, isNew, cfg);
            if (c2 < cost) { cost = c2; where[id] = to; improved = true; break; }
            byPod[to].pop(); byPod[from].push(id);
          }
        }
        for (var a = 0; a < ids.length; a++) {
          for (var b = a + 1; b < ids.length; b++) {
            var A = ids[a], B = ids[b], pa = where[A], pb = where[B];
            if (!pa || !pb || pa === pb) continue;
            evals++;
            swapIn(byPod, pa, A, pb, B);
            var c = weekCost(plan, on, home, staff, hist, isNew, cfg);
            if (c < cost) { cost = c; where[A] = pb; where[B] = pa; improved = true; }
            else swapIn(byPod, pa, B, pb, A);
            if (evals >= cfg.maxEvals) break;
          }
          if (evals >= cfg.maxEvals) break;
        }
      }
    }
    return plan;
  }
  function swapIn(byPod, pa, A, pb, B) {
    byPod[pa][byPod[pa].indexOf(A)] = B;
    byPod[pb][byPod[pb].indexOf(B)] = A;
  }

  /* ── 4 · THE PHONE ───────────────────────────────────────────────────────────────────────
     A long day · never Pod E · never three days running · at most twice in one week · never in
     somebody's first two rostered shifts. Then the person who has held it least PER ELIGIBLE
     LONG DAY, so the rate evens out rather than the raw count — somebody who works one day a
     week is not owed as many turns as somebody who works five.

     Only the last two conditions ever relax, and only when the alternative is nobody at all. */
  function pickPhone(plan, on, staff, hist, cfg, weekKey) {
    var S = function (id) { return staff[id] || {}; };
    /* "First two rostered shifts" means new to the unit, not new to this run of the planner. A
       person with a start date well behind us has done their two shifts whether or not this
       process watched them do it. */
    var shiftsOf = function (id) {
      if (hist.shifts[id] != null) return hist.shifts[id];
      var st = S(id).start;
      return (st && weekKey && daysBetween(st, weekKey) > 14) ? 99 : 0;
    };
    var week = {}, out = [], run = null;
    for (var di = 0; di < 7; di++) {
      var m = on[di], all = [];
      for (var id in m) if ((S(id).phoneHolder || S(id).phone) && m[id] === "LD") all.push(id);
      for (var i = 0; i < all.length; i++) {
        hist.phoneHeld[all[i]] = hist.phoneHeld[all[i]] || 0;
        hist.phoneElig[all[i]] = (hist.phoneElig[all[i]] || 0) + 1;
      }
      var onE = plan[di].E || [];
      var cands = all.filter(function (x) { return onE.indexOf(x) < 0; });
      /* THE SPARE LONG DAY DOUBLES UP WITH THE PHONE. Ali, 26.09.19: "if theres more than 5 LD on
         the phone LD needs to double up with the extra LD." So on a day with a long day to spare,
         the phone goes to somebody already standing in a pod that has two -- the rule holds by
         construction, nobody moves, and the holder is in a full pod by the same token. Only when
         no phone-trained long day stands in such a pod does the swap pass below have to earn it. */
      var ldIn = {};
      for (var pi2 = 0; pi2 < PODS.length; pi2++) {
        var lst = plan[di][PODS[pi2]] || []; ldIn[PODS[pi2]] = 0;
        for (var li = 0; li < lst.length; li++) if (m[lst[li]] === "LD") ldIn[PODS[pi2]]++;
      }
      var podOf2 = function (id) {
        for (var pi3 = 0; pi3 < PODS.length; pi3++) if ((plan[di][PODS[pi3]] || []).indexOf(id) >= 0) return PODS[pi3];
        return null;
      };
      var inDoubled = function (x) { var p2 = podOf2(x); return p2 && p2 !== "E" && ldIn[p2] >= 2; };
      var strict = cands.filter(function (x) {
        return (week[x] || 0) < cfg.phoneMaxPerWeek &&
               shiftsOf(x) >= cfg.phoneMinShifts &&
               !(run && run.id === x && run.n >= 2);
      });
      if (!strict.length) strict = cands.filter(function (x) {
        return (week[x] || 0) < cfg.phoneMaxPerWeek && !(run && run.id === x && run.n >= 2);
      });
      if (!strict.length) strict = cands.filter(function (x) { return (week[x] || 0) < cfg.phoneMaxPerWeek; });
      if (!strict.length) strict = cands;
      if (!strict.length) { out.push(null); run = null; continue; }
      /* The doubling-up rule applies AFTER the limits above -- twice a week, not three days
         running, not in your first shifts -- so a spare long day never buys somebody a third
         night on the phone. Among the people those limits allow, anyone already beside the
         spare long day is taken first. */
      var dbl = strict.filter(inDoubled);
      if (dbl.length) strict = dbl;
      /* R06 — THE PHONE HOLDER WHERE THERE IS MOST COVER. Fairness decides first; among people
         equally owed a turn, the one already standing in a fuller pod is preferred, because the
         holder is answering referrals rather than standing a bed and a pod of two loses more
         than a pod of three. This rule lived only in the old day-by-day repair chain and never
         reached the planner; found 19 Sept with the phone in a two-person pod on two days. */
      var podSizeOf = function (id) {
        for (var pi = 0; pi < PODS.length; pi++)
          if ((plan[di][PODS[pi]] || []).indexOf(id) >= 0) return (plan[di][PODS[pi]] || []).length;
        return 0;
      };
      strict.sort(function (a, b) {
        var ra = hist.phoneHeld[a] / (hist.phoneElig[a] || 1), rb = hist.phoneHeld[b] / (hist.phoneElig[b] || 1);
        return ra - rb || (hist.phoneHeld[a] - hist.phoneHeld[b]) ||
               (podSizeOf(b) - podSizeOf(a)) ||
               String(S(a).name || a).localeCompare(String(S(b).name || b));
      });
      var pick = strict[0];
      hist.phoneHeld[pick]++;
      week[pick] = (week[pick] || 0) + 1;
      run = (run && run.id === pick) ? { id: pick, n: run.n + 1 } : { id: pick, n: 1 };
      out.push(pick);
    }
    return out;
  }

  /* ── 5 · THE NIGHT TEAM ──────────────────────────────────────────────────────────────────
     Nights are NOT five pods. The board splits the team into two sides — A&B, and C&D — and
     when five are on, one person covers Pod E alone and that person is the phone holder.

     REWRITTEN 26.09.29. Ali: "why are people swapping between AB/CD only the phoneholder should
     swap in and out to E, keep consistency" — and "i thought wed sorted that". It had been sorted,
     on the board's old day-at-a-time path (autoFillDay's "the two holders TRADE PLACES", 26.08).
     This function, which has written every week since the planner went live on 26.08.20, never
     learnt it. When the phone passed on, last night's holder came off Pod E to whatever side they
     were once remembered on (C&D by default), not into the seat the new holder had just left —
     so one side went a person short, the balance pass moved somebody across to even it up, and
     the airway pass then swapped two more. Measured on w/c 5 Oct: Tuesday night moved two people
     between A&B and C&D who had no reason to move at all. The test beside it asked only that four
     people in five keep their side, and excused whoever came off Pod E wherever they landed, which
     is how it lived for six weeks.

     THE RULE, in the order it is applied:
       · The phone holder stands alone on Pod E when five are on, and floats (in no pod, night.F)
         when six or more are on, with somebody else alone on Pod E (26.09.30).
       · THE TRADE. When the phone passes on, last night's holder takes exactly the seat tonight's
         holder has just left. Two people move, and they are the two whose job changed.
       · EVERYBODY ELSE KEEPS LAST NIGHT'S SIDE. No exceptions on a night where the team is the
         same as last night — not for balance, not for airway. (With both holders airway-trained,
         which every phone holder on this unit is, the trade cannot change either side's airway
         count, so a run that starts with the airway split keeps it.)
       · Somebody new tonight — the first night of a run, or joining one — goes to the lighter side,
         airway-aware: an airway-trained arrival goes to a side that has none if that keeps the
         sides within one of each other.
       · ONLY WHEN THE TEAM HAS CHANGED (somebody joined or left) may anybody else cross: first to
         keep the sides within one (1 against 3 is not a night anybody should work), then to put an
         airway person on each side where two are free to do it. Whoever is new tonight moves first;
         a person already in a run moves only when nobody new can.

     "Last night" is the night as it actually stands in the store. For the first night of a week
     the board passes the previous Sunday in (`prevNight`); without it the planner uses the last
     night it wrote itself (`hist.lastNight`). The old permanent side memory (`hist.nightSide`)
     is no longer read: a side somebody had in August says nothing about tonight. */
  function nightSideOf(night, id) {
    if (!night) return null;
    if ((night.AB || []).indexOf(id) >= 0) return "AB";
    if ((night.CDE || []).indexOf(id) >= 0) return "CDE";
    if ((night.E || []).indexOf(id) >= 0) return "E";
    if ((night.F || []).indexOf(id) >= 0) return "F";
    return null;
  }
  function cleanNight(n) {
    if (!n) return null;
    return { phone: n.phone || null, AB: (n.AB || []).slice(), CDE: (n.CDE || []).slice(), E: (n.E || []).slice(),
             F: (n.F || []).slice() };
  }
  /* Tonight's seats, given tonight's team, tonight's phone holder and last night as it stood.
     Exposed as Planner.holdNight so the board and the sync repair a night with THIS function,
     never with a second copy of the rule.

     THE FLOATING PHONE HOLDER — 26.09.30. Ali, after w/c 5 Oct came out wrong: "when 6 on make a
     separate category floating phone holder (only show when 6 people)". Six or more on, the phone
     holder is in no pod at all: A&B 2, C&D 2, Pod E 1 (somebody other than the holder) and the
     holder floating (`F`). This replaces "the holder is the third person on the junior side"
     (26.09.29), which made every hand-over of the phone move somebody across the unit.

     So the three shapes, by how many are on (supernumeraries not counted):
       · four or fewer — the holder stands in a side like anybody else; nobody alone on E;
       · five          — the holder alone on Pod E;
       · six or more   — the holder floating; somebody else alone on Pod E.
     THE TRADE is the same in every shape: when the phone passes on, last night's holder takes
     exactly the seat tonight's holder has just left, and everybody else keeps last night's seat —
     including whoever covered Pod E, unless that was the holder. Two people move, and they are the
     two whose job changed. */
  function holdNight(team, pick, last, staff, cfg) {
    cfg = Object.assign({}, CFG, cfg || {});
    var S = function (id) { return staff[id] || {}; };
    var isAir = function (y) { return !!S(y).airway; };
    var isNeuro = function (y) { return !!S(y).neuro || S(y).grade === "Neurology"; };
    var byName = function (a, b) { return String(S(a).name || a).localeCompare(String(S(b).name || b)); };
    var rank = function (y) { var g = S(y).grade; return g in cfg.gradeRank ? cfg.gradeRank[g] : 15; };
    team = team.slice().sort(byName);
    var n = team.length;
    if (pick && team.indexOf(pick) < 0) pick = null;
    var mode = n >= cfg.nightPhoneInSideAt ? "six" : n >= cfg.nightEFrom ? "five" : "four";
    var AB = [], CDE = [], E = [], F = [], spare = [], isNew = {};
    if (pick && mode === "six") F.push(pick);
    if (pick && mode === "five") E.push(pick);
    var lastTeam = last ? [].concat(last.AB || [], last.CDE || [], last.E || [], last.F || []) : [];
    /* cfg.teamChanged: the caller knows the team changed even though `last` cannot show it — the
       board re-seating a night from its own stored seats after somebody has come off it. */
    var teamChanged = !!cfg.teamChanged || !last || lastTeam.length !== n || team.some(function (id) { return lastTeam.indexOf(id) < 0; });
    var lastPhone = last && last.phone && last.phone !== pick && team.indexOf(last.phone) >= 0 ? last.phone : null;
    // THE TRADE: the seat tonight's holder has just left, taken by last night's holder when they
    // have none of their own to keep (they were on Pod E or floating)
    var seat = pick && mode !== "four" ? nightSideOf(last, pick) : null;
    if (seat === "F" || (seat === "E" && mode === "five")) seat = null;
    var lastSeat = lastPhone ? nightSideOf(last, lastPhone) : null;
    var trader = seat && (lastSeat === "E" || lastSeat === "F") ? lastPhone : null;
    for (var i = 0; i < n; i++) {
      var id = team[i];
      if (id === pick && mode !== "four") continue;
      var s = nightSideOf(last, id);
      if (id === trader) (seat === "AB" ? AB : seat === "CDE" ? CDE : E).push(id);
      else if (s === "AB") AB.push(id);
      else if (s === "CDE") CDE.push(id);
      // whoever covered Pod E keeps it — six or more on, when it was not the holder
      else if (s === "E" && mode === "six" && id !== last.phone && !E.length && seat !== "E" && podAllowed(S(id), cfg.nightIso, "E")) E.push(id);
      else { spare.push(id); isNew[id] = true; }
    }
    /* Who stands alone on Pod E when it is not the phone holder: not airway-trained if that can be
       helped (airway is wanted on both sides), then not phone-trained (so they are never wanted for
       the phone and never have to leave E), then the most senior — they are on their own. */
    var canPhone = function (y) { return !!(S(y).phone || S(y).phoneHolder); };
    var eChoice = function (cands) {
      cands = cands.filter(function (y) { return y !== pick && podAllowed(S(y), cfg.nightIso, "E"); });
      cands.sort(function (a, b) { return (isAir(a) ? 1 : 0) - (isAir(b) ? 1 : 0) || (canPhone(a) ? 1 : 0) - (canPhone(b) ? 1 : 0) ||
        rank(a) - rank(b) || byName(a, b); });
      return cands[0] || null;
    };
    var needE = (mode === "six" || (mode === "five" && !pick));
    // Pod E still empty: somebody new tonight covers it before anybody already in a side is moved
    if (needE && !E.length && spare.length) {
      var eNew = eChoice(spare);
      if (eNew) { spare.splice(spare.indexOf(eNew), 1); E.push(eNew); }
    }
    // newcomers, airway first, to the lighter side
    spare.sort(function (a, b) { return (isAir(b) ? 1 : 0) - (isAir(a) ? 1 : 0) || byName(a, b); });
    var total = AB.length + CDE.length + spare.length, targetAB = Math.floor(total / 2);
    for (var k = 0; k < spare.length; k++) {
      var x = spare[k], to = null;
      var abAir = AB.some(isAir), cdAir = CDE.some(isAir);
      if (isNeuro(x)) to = "CDE";
      else if (isAir(x) && !abAir && cdAir && AB.length <= CDE.length) to = "AB";
      else if (isAir(x) && !cdAir && abAir && CDE.length <= AB.length) to = "CDE";
      else if (AB.length < CDE.length) to = "AB";
      else if (CDE.length < AB.length) to = "CDE";
      else to = AB.length < targetAB ? "AB" : "CDE";
      (to === "AB" ? AB : CDE).push(x);
    }
    // Pod E still empty and nobody new: from the heavier side
    if (needE && !E.length) {
      var heavySide = AB.length > CDE.length ? AB : CDE.length > AB.length ? CDE : null;
      var eP2 = eChoice(heavySide ? heavySide.slice() : AB.concat(CDE)) || eChoice(AB.concat(CDE));
      if (eP2) {
        if (AB.indexOf(eP2) >= 0) AB.splice(AB.indexOf(eP2), 1); else CDE.splice(CDE.indexOf(eP2), 1);
        E.push(eP2);
      }
    }
    /* who crosses, when somebody has to: new tonight first, then whoever has just handed the phone
       on, then somebody whose run ends tonight (cfg.tomorrow, tomorrow night's team, when the caller
       knows it — moving them costs no further night; moving somebody on again tomorrow costs a
       second move or a broken run), then (moving to A&B) never a neurology registrar, then by name
       so the answer is the same every run */
    var gaveUp = last && last.phone && last.phone !== pick ? last.phone : null;
    var tmr = cfg.tomorrow || null;
    var staysOn = function (y) { return !!tmr && tmr.indexOf(y) >= 0; };
    var mover = function (from, toAB, wantAir) {
      var c = from.filter(function (y) { return !(toAB && isNeuro(y)); });
      if (wantAir === true) c = c.filter(isAir);
      c.sort(function (a, b) {
        return (isNew[b] ? 1 : 0) - (isNew[a] ? 1 : 0) || (b === gaveUp ? 1 : 0) - (a === gaveUp ? 1 : 0) ||
          (staysOn(a) ? 1 : 0) - (staysOn(b) ? 1 : 0) ||
          (wantAir === false ? (isAir(a) ? 1 : 0) - (isAir(b) ? 1 : 0) : 0) || byName(a, b);
      });
      return c[0] || null;
    };
    /* 1 · the two sides within one of each other. Always — 1 against 3 is not a night anybody
       should work, whether or not the team changed (a night saved under an older rule can hand
       one on). On a night where the team is the same and last night was even, the trade keeps it
       even and nobody crosses here. */
    for (var bal = 0; bal < 4 && cfg.nightBalanceSides; bal++) {
      var heavy = AB.length - CDE.length > 1 ? AB : CDE.length - AB.length > 1 ? CDE : null;
      if (!heavy) break;
      var light = heavy === AB ? CDE : AB;
      var needAir = !light.some(isAir) && heavy.filter(isAir).length >= 2;
      var m = mover(heavy, light === AB, needAir ? true : false) || mover(heavy, light === AB);
      if (!m) break;
      heavy.splice(heavy.indexOf(m), 1); light.push(m);
    }
    // 2 · ONLY WHEN THE TEAM HAS CHANGED: an airway person each side, where two are free to do it
    if (teamChanged) {
      for (var g = 0; g < 2; g++) {
        var abA = AB.filter(isAir).length, cdA = CDE.filter(isAir).length;
        var donor = abA === 0 && cdA >= 2 ? CDE : cdA === 0 && abA >= 2 ? AB : null;
        if (!donor) break;
        var taker = donor === AB ? CDE : AB;
        var give = mover(donor, taker === AB, true);
        var back = mover(taker.filter(function (y) { return !isAir(y); }), donor === AB, false);
        if (!give) break;
        if (back) { donor[donor.indexOf(give)] = back; taker[taker.indexOf(back)] = give; }
        else if (donor.length - 1 >= taker.length) { donor.splice(donor.indexOf(give), 1); taker.push(give); }
        else break;
      }
    }
    return { AB: AB, CDE: CDE, E: E, F: F, teamChanged: teamChanged };
  }
  function planNights(weekKey, roster, staff, hist, cfg, prevNight, prevPhone2) {
    cfg = Object.assign({}, CFG, cfg || {});
    var S = function (id) { return staff[id] || {}; };
    var out = [];
    var fromBoard = prevNight !== undefined && prevNight !== null;
    var last = fromBoard ? cleanNight(prevNight) : cleanNight(hist.lastNight);
    var lastPhone = last ? last.phone : null;
    /* THE PHONE IS A PAIR'S — 26.09.29. Ali: "usually only 2 or 3 nights. weekend is the one where
       rotates between 2 people. try and keep people on same pods." Handing the phone to a third
       person sends last night's holder into a THIRD seat — Bob on A&B, then E, then C&D. So within a
       run the phone goes back to whoever held it the night before last: A, B, A, B. The same two
       people trade the same seat and Pod E all run, and nobody else moves at all. */
    var lastPhone2 = fromBoard ? (prevPhone2 || null) : (hist.lastNightPhone2 || null);
    for (var di = 0; di < 7; di++) {
      var iso = addDays(weekKey, di), r = roster[iso] || {};
      var team = [], sup = [];
      for (var id in r) {
        if (r[id].kind !== "night") continue;
        if (S(id).supernum) { sup.push(id); continue; }
        team.push(id);
      }
      if (!team.length) {
        out.push({ phone: null, AB: [], CDE: [], E: [], F: [], super: sup });
        last = null; lastPhone = null; lastPhone2 = null; continue;
      }
      team.sort(function (a, b) { return String(S(a).name || a).localeCompare(String(S(b).name || b)); });

      /* The phone: qualified, and never the same person as last night if there is anybody else.
         Then whoever has held it least per night worked, so the rate evens out. Nights keep their
         OWN fairness counters — sharing them with the day phone once moved the day spread from
         0.14 to 0.25 without a single day changing. */
      var elig = team.filter(function (x) { return S(x).phoneHolder || S(x).phone; });
      hist.nightElig = hist.nightElig || {};
      hist.nightPhone = hist.nightPhone || {};
      for (var e = 0; e < elig.length; e++) hist.nightElig[elig[e]] = (hist.nightElig[elig[e]] || 0) + 1;
      var fresh = elig.filter(function (x) { return x !== lastPhone; });
      var pool = fresh.length ? fresh : elig;
      pool.sort(function (a, b) {
        var ra = (hist.nightPhone[a] || 0) / (hist.nightElig[a] || 1);
        var rb = (hist.nightPhone[b] || 0) / (hist.nightElig[b] || 1);
        return ra - rb || String(S(a).name || a).localeCompare(String(S(b).name || b));
      });
      /* Six or more on: whoever covered Pod E last night keeps E, so they are the last choice for the
         phone — handing it to them would empty E and move two more people. */
      var onE = team.length >= cfg.nightPhoneInSideAt && last ? (last.E || []).filter(function (y) { return y !== lastPhone; }) : [];
      if (onE.length && pool.some(function (y) { return onE.indexOf(y) < 0; }))
        pool = pool.filter(function (y) { return onE.indexOf(y) < 0; });
      // the pair: back to the night-before-last holder if they are on and it is not their turn twice
      var pick = (lastPhone2 && lastPhone2 !== lastPhone && pool.indexOf(lastPhone2) >= 0) ? lastPhone2 : (pool[0] || null);
      if (pick) hist.nightPhone[pick] = (hist.nightPhone[pick] || 0) + 1;

      var rT = roster[addDays(weekKey, di + 1)], tomorrow = null;
      if (rT) { tomorrow = []; for (var tid in rT) if (rT[tid].kind === "night" && !S(tid).supernum) tomorrow.push(tid); }
      var sides = holdNight(team, pick, last, staff, Object.assign({}, cfg, { tomorrow: tomorrow, nightIso: iso }));
      var night = { phone: pick, AB: sides.AB, CDE: sides.CDE, E: sides.E, F: sides.F, super: sup };
      out.push(night);
      last = cleanNight(night); lastPhone2 = lastPhone; lastPhone = pick;
    }
    hist.lastNight = last;
    hist.lastNightPhone = lastPhone;
    hist.lastNightPhone2 = lastPhone2;
    var side = {};
    if (last) { last.AB.forEach(function (x) { side[x] = "AB"; }); last.CDE.forEach(function (x) { side[x] = "CDE"; }); }
    hist.nightSide = side;
    return out;
  }

  /* ── THE SPARE LONG DAY SITS BESIDE THE PHONE HOLDER ─────────────────────────────────────
     A PREFERENCE, not a rule (docs/POD-STRENGTH-ALGORITHM.md), so it may break nothing at all:
     the swap is taken only when every rule still holds and the week is no worse on anything
     else. Where a pod has two long days and the phone holder's pod has one, the second long day
     is more use beside the phone — the holder is answering referrals, not standing a bed. */
  function spareLongDayToPhone(plan, on, home, staff, hist, isNew, cfg, phone, ceiling) {
    var base = weekCost(plan, on, home, staff, hist, isNew, cfg);
    /* Never spend what the phone pass already spent: measure against the week's cost before
       either pass ran, when that is lower. */
    if (ceiling != null && ceiling < base) base = ceiling;
    for (var di = 0; di < 7; di++) {
      var who = phone[di];
      if (!who) continue;
      var byPod = plan[di];
      var hPod = null;
      for (var pi = 0; pi < PODS.length; pi++) if ((byPod[PODS[pi]] || []).indexOf(who) >= 0) hPod = PODS[pi];
      if (!hPod) continue;
      var ldIn = function (p) {
        var n = 0, list = byPod[p] || [];
        for (var i = 0; i < list.length; i++) if (on[di][list[i]] === "LD") n++;
        return n;
      };
      if (ldIn(hPod) >= 2) continue;
      for (var pj = 0; pj < PODS.length; pj++) {
        var from = PODS[pj];
        if (from === hPod || ldIn(from) < 2) continue;
        var donors = (byPod[from] || []).filter(function (x) { return on[di][x] === "LD"; });
        var takers = (byPod[hPod] || []).filter(function (x) { return x !== who && on[di][x] !== "LD"; });
        var done = false;
        for (var a = 0; a < donors.length && !done; a++) {
          for (var b = 0; b < takers.length && !done; b++) {
            swapIn(byPod, from, donors[a], hPod, takers[b]);
            var c = weekCost(plan, on, home, staff, hist, isNew, cfg);
            if (c <= base) { base = c; done = true; }
            else swapIn(byPod, from, takers[b], hPod, donors[a]);
          }
        }
        if (done) break;
      }
    }
    return plan;
  }

  /* ── THE PHONE HOLDER STANDS IN THE BUSIEST POD ───────────────────────────────────────────
     R06, as a preference: after the holder is chosen, if their pod is not among the fullest,
     swap them with a same-shift person in a fuller pod -- and keep it only if the week is no
     worse on anything else. Never Pod E (rule 4), never a swap that raises the cost. */
  function phoneToBusiest(plan, on, home, staff, hist, isNew, cfg, phone) {
    var base = weekCost(plan, on, home, staff, hist, isNew, cfg);
    var budget = cfg.phoneBusiestBudget || 0;
    for (var di = 0; di < 7; di++) {
      var who = phone[di];
      if (!who) continue;
      var byPod = plan[di], hPod = null, max = 0;
      for (var pi = 0; pi < PODS.length; pi++) {
        var n = (byPod[PODS[pi]] || []).length;
        if ((byPod[PODS[pi]] || []).indexOf(who) >= 0) hPod = PODS[pi];
        if (PODS[pi] !== "E" && n > max) max = n;
      }
      if (!hPod || (byPod[hPod] || []).length >= max) continue;
      /* The spare long day is a rule and this is a preference: a holder already beside the
         spare long day may only move to a pod that also has one. Same shift both ways, so the
         long-day counts do not change and this is a check on the destination alone. */
      var ldCount = function (p) {
        var n = 0, l = byPod[p] || [];
        for (var k = 0; k < l.length; k++) if (on[di][l[k]] === "LD") n++;
        return n;
      };
      var doubled = on[di][who] === "LD" && ldCount(hPod) >= 2;
      var done = false;
      var order = PODS.slice().sort(function (a, b) { return (byPod[b] || []).length - (byPod[a] || []).length; });
      for (var pj = 0; pj < order.length && !done; pj++) {
        var to = order[pj];
        if (to === "E" || to === hPod || (byPod[to] || []).length < max) continue;
        if (doubled && ldCount(to) < 2) continue;
        var takers = (byPod[to] || []).filter(function (x) { return on[di][x] === on[di][who]; });
        for (var b = 0; b < takers.length && !done; b++) {
          swapIn(byPod, hPod, who, to, takers[b]);
          var c = weekCost(plan, on, home, staff, hist, isNew, cfg);
          /* An AIM, so it may spend a little -- a home-pod day, a move -- but only within the
             budget, and a swap that breaks a rule costs 600+ and is refused by that alone. */
          if (c <= base + budget) { budget -= Math.max(0, c - base); base = c; done = true; }
          else swapIn(byPod, hPod, takers[b], to, who);
        }
      }
    }
    return plan;
  }

  /* ── THE PHONE HOLDER DOUBLES UP WITH THE SPARE LONG DAY ─────────────────────────────────
     Ali, 26.09.19. Where pickPhone could not put the phone on somebody already beside the spare
     long day, move the holder there: swap them, long day for long day, with a long day in an A-D
     pod that has two. Same shift both ways, so every pod keeps its long-day count and Pod E is
     untouched -- the long-day gates cannot move. Bounded by spareLDBudget for what it may cost in
     continuity. */
  var spareLDUnreachable = {};
  function phoneToSpareLD(plan, on, home, staff, hist, isNew, cfg, phone) {
    var base = weekCost(plan, on, home, staff, hist, isNew, cfg);
    spareLDUnreachable = {};
    for (var di = 0; di < 7; di++) {
      var who = phone[di];
      if (!who || on[di][who] !== "LD") continue;
      var byPod = plan[di], hPod = null, ldIn = {};
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi], list = byPod[p] || []; ldIn[p] = 0;
        for (var i = 0; i < list.length; i++) if (on[di][list[i]] === "LD") ldIn[p]++;
        if (list.indexOf(who) >= 0) hPod = p;
      }
      if (!hPod) continue;
      /* Cover is checked by hand as well as by cost: after the swap both pods must still have
         airway or transfer if they had it before, so the budget can never buy a bare pod. */
      var S2 = function (id) { return staff[id] || {}; };
      var covered = function (p) {
        var l = byPod[p] || [];
        for (var k = 0; k < l.length; k++) if (S2(l[k]).airway || S2(l[k]).transfer) return true;
        return false;
      };
      var done = false, cheapest = null;
      /* Fullest doubled pod first -- Ali, 26.09.19 evening: "tuesday phone holder is on smallest
         pod!" when A and B both had two long days and A simply came first. */
      var order = AD.slice().sort(function (a, b) { return (byPod[b] || []).length - (byPod[a] || []).length; });
      for (var pj = 0; pj < order.length && !done; pj++) {
        var to = order[pj];
        if (to === hPod || ldIn[to] < 2) continue;
        if ((byPod[to] || []).length <= (byPod[hPod] || []).length && ldIn[hPod] >= 2) continue;
        var lds = (byPod[to] || []).filter(function (x) { return on[di][x] === "LD"; });
        var hadH = covered(hPod), hadT = covered(to);
        for (var b = 0; b < lds.length && !done; b++) {
          swapIn(byPod, hPod, who, to, lds[b]);
          var c = weekCost(plan, on, home, staff, hist, isNew, cfg);
          var stillCovered = (!hadH || covered(hPod)) && (!hadT || covered(to));
          if (stillCovered && c <= base + (cfg.spareLDBudget || 0)) { base = c; done = true; }
          else { if (cheapest == null || c - base < cheapest) cheapest = c - base; swapIn(byPod, hPod, lds[b], to, who); }
        }
      }
      /* THE SPARE CAN COME TO THE PHONE, NOT ONLY THE PHONE TO THE SPARE — 26.10.08. Moving the
         holder needs an A-D pod with two long days. When the spare long day sits on Pod E (two or
         three long days there, every A-D pod on one), or the holder's own pod is the only place
         they can be, nothing above can reach it — and that is exactly the day the rota team kept
         fixing by hand: Ali, 26.10.08, "the main thing Cat does is move a second long day onto
         the phone holder's pod". Measured on the live board: hand-edited days had the second
         long day beside the phone on 33 of 52, the allocator's own on 8 of 32. So bring the
         spare across: a long day from any pod holding two or more (Pod E included) swaps with a
         short day standing beside the holder. Sizes do not change; the donor keeps a long day,
         so no long-day rule can move; cover is checked by hand as above; same budget. */
      if (!done && ldIn[hPod] < 2) {
        var takers = (byPod[hPod] || []).filter(function (x) { return x !== who && on[di][x] !== "LD"; });
        var donorsAt = PODS.slice().sort(function (a, b) { return ldIn[b] - ldIn[a]; });
        for (var pk = 0; pk < donorsAt.length && !done && takers.length; pk++) {
          var from = donorsAt[pk];
          if (from === hPod || ldIn[from] < 2) continue;
          var gives = (byPod[from] || []).filter(function (x) { return on[di][x] === "LD"; });
          var hadH2 = covered(hPod), hadF = from === "E" ? false : covered(from);
          for (var g = 0; g < gives.length && !done; g++) {
            for (var t = 0; t < takers.length && !done; t++) {
              swapIn(byPod, from, gives[g], hPod, takers[t]);
              var c2 = weekCost(plan, on, home, staff, hist, isNew, cfg);
              var ok2 = (!hadH2 || covered(hPod)) && (!hadF || covered(from));
              if (ok2 && c2 <= base + (cfg.spareLDBudget || 0)) { base = c2; done = true; }
              else { if (cheapest == null || c2 - base < cheapest) cheapest = c2 - base; swapIn(byPod, from, takers[t], hPod, gives[g]); }
            }
          }
        }
      }
      /* Every way of doubling up broke a rule (the budget sits under the cheapest rule, so a
         refusal at rule price is a rule). Say so, rather than leave it to look like a miss. */
      if (!done && ldIn[hPod] < 2 && cheapest != null && cheapest >= cfg.eLongDayEarly) spareLDUnreachable[di] = cheapest;
    }
    return plan;
  }

  /* ── 6 · SUPERNUMERARIES, LAST, COUNTED NOWHERE ──────────────────────────────────────────
     Sorted at the very end, where they cannot make a pod too big, too small or short of a long
     day. Neurology registrars are always supernumerary and go to C or D. */
  /* ── THE ONE PLACE THE SUPERNUMERARY RULE LIVES ──────────────────────────────────────────
     Ali, 26.09.23: "if two rules clearly thats an issue." He was right, and it had already bitten.
     This rule existed here, and a second copy of it was written into the overnight sync, and the
     two disagreed about what to do when there are two supernumerary ACCPs and only one pod with a
     counted ACCP on it. A rule with two implementations is two rules, and the one people see is
     whichever ran last. So it is a function, exported, and everything that needs the answer asks
     it: the planner when a week is written, the sync when somebody arrives after it was, and the
     board's day check when a human puts one somewhere by hand.

     `counted` is who is IN THE NUMBERS on each pod, `taken` is how many supernumeraries each pod
     already holds. The order below is an order, not a set of wishes — each tier only breaks ties
     the one above it left:

       1. A neurology registrar is supernumerary and belongs on C or D. Nothing outranks it.
       2. Not a pod that already holds a supernumerary — two on one pod is one person's teaching
          split in half.
       3. A pod with somebody counted on it. An empty pod teaches nobody, and is only chosen when
          nothing else exists.
       4. For an ACCP, a pod holding a COUNTED ACCP. That is who they are learning beside, and it
          is the whole reason the placement exists — a supernumerary ACCP standing with an ST and
          an FY2 is on the unit and being taught by nobody who does their job.
       5. For an ACCP with no ACCP pod left, not Pod E. Ali, 26.09.28: overflow spreads across
          the other pods and keeps off E, which is the short straw and the smallest team.
       6. The smallest pod.

     Returns a pod letter, or null if there is no pod at all. */
  function superPodFor(counted, taken, person, staff) {
    var S = function (id) { return staff[id] || {}; };
    var want = (person && person.neuro) ? ["C", "D"] : PODS.slice();
    want = want.filter(function (p) { return counted[p] !== undefined; });
    if (!want.length) return null;
    var isAccp = String((person && person.grade) || "").toUpperCase() === "ACCP";
    var size = function (p) { return (counted[p] || []).length; };
    var hasAccp = function (p) {
      var l = counted[p] || [];
      for (var k = 0; k < l.length; k++) if (String(S(l[k]).grade || "").toUpperCase() === "ACCP") return true;
      return false;
    };
    want.sort(function (a, b) {
      var t = ((taken[a] || 0) ? 1 : 0) - ((taken[b] || 0) ? 1 : 0);      // 2
      if (t) return t;
      var st = (size(b) ? 1 : 0) - (size(a) ? 1 : 0);                      // 3
      if (st) return st;
      if (isAccp) { var aa = (hasAccp(b) ? 1 : 0) - (hasAccp(a) ? 1 : 0); if (aa) return aa; }  // 4
      if (isAccp) { var ee = (a === "E" ? 1 : 0) - (b === "E" ? 1 : 0); if (ee) return ee; }     // 5
      return (size(a) + (taken[a] || 0)) - (size(b) + (taken[b] || 0));    // 6
    });
    return want[0] || null;
  }

  /* ── 6 · SUPERNUMERARIES, LAST, COUNTED NOWHERE ─ placement asks superPodFor, nothing else.

     WHO CHOOSES FIRST. superPodFor answers for one person given who is already placed, so the
     ORDER decides who gets the ACCP pods when there are fewer of them than supernumerary ACCPs.
     It used to be the roster's key order — the same person first every day, the same person left
     over every day. Ali, 26.09.28: "make sure it's not the same ACCP who is always allocated to an
     ACCP pod first — rotate around."

     So, each day: neurology registrars first (their rule is the hardest), then supernumerary
     ACCPs in order of how little of their time has been spent beside a counted ACCP — days beside
     one over days on as a supernumerary ACCP, carried in hist.superAccp across weeks and updated
     day by day within this one — then everybody else. A ratio, not a count, so the next pair to
     arrive does not jump the queue for months on the strength of a zero. Ties break on name, so
     the same rota written twice comes out the same. */
  function placeSupers(plan, supers, staff, hist) {
    var out = [], S = function (id) { return staff[id] || {}; };
    var isAccp = function (id) { return String(S(id).grade || "").toUpperCase() === "ACCP"; };
    var nm = function (id) { return String(S(id).name || id); };
    var past = (hist && hist.superAccp) || {}, tally = {};
    var rec = function (id) {
      if (!tally[id]) { var h = past[id] || {}; tally[id] = { days: h.days || 0, beside: h.beside || 0 }; }
      return tally[id];
    };
    var share = function (id) { var t = rec(id); return t.days ? t.beside / t.days : 0; };
    var rank = function (id) { return S(id).neuro ? 0 : isAccp(id) ? 1 : 2; };
    for (var di = 0; di < 7; di++) {
      var list = (supers[di] || []).slice(), byPod = plan[di], put = {};
      list.sort(function (a, b) {
        return (rank(a) - rank(b)) ||
               (rank(a) === 1 ? share(a) - share(b) : 0) ||
               nm(a).localeCompare(nm(b));
      });
      var counted = {};
      for (var pi = 0; pi < PODS.length; pi++) counted[PODS[pi]] = (byPod[PODS[pi]] || []).slice();
      for (var i = 0; i < list.length; i++) {
        var id = list[i];
        var p = superPodFor(counted, put, S(id), staff) || "C";
        put[p] = (put[p] || 0) + 1;
        var entry = { di: di, id: id, pod: p };
        if (isAccp(id) && !S(id).neuro) {
          var beside = (counted[p] || []).some(function (x) { return isAccp(x); });
          entry.beside = beside;
          var t = rec(id); t.days++; if (beside) t.beside++;
        }
        out.push(entry);
      }
    }
    return out;
  }

  /* ── WHAT THE WEEK CANNOT DO ─────────────────────────────────────────────────────────────
     Said out loud rather than hidden by moving people around. A day with fewer long-day people
     rostered than there are pods to staff cannot have a long day in every pod, whoever writes it,
     and the gap belongs on Pod E because Pod E is the smallest. */
  function notesFor(plan, on, staff, cfg) {
    var S = function (id) { return staff[id] || {}; }, notes = [];
    for (var di = 0; di < 7; di++) {
      var m = on[di], ids = Object.keys(m);
      if (!ids.length) continue;
      var ldOn = 0;
      for (var i = 0; i < ids.length; i++) if (m[ids[i]] === "LD") ldOn++;
      var staffed = 0;
      for (var p1 = 0; p1 < PODS.length; p1++) if ((plan[di][PODS[p1]] || []).length) staffed++;
      if (ldOn < staffed) notes.push({ di: di, kind: "longDayFloor", text: "only " + ldOn + " long days rostered for " + staffed + " staffed pods" });
      if (spareLDUnreachable[di] != null) notes.push({ di: di, kind: "spareLDUnreachable", text: "the phone cannot double up with the spare long day without breaking a rule" });
      for (var p2 = 0; p2 < AD.length; p2++) {
        var pod = AD[p2], list = plan[di][pod] || [];
        if (!list.length) continue;
        var hasAir = false, hasTr = false;
        for (var li = 0; li < list.length; li++) { if (S(list[li]).airway) hasAir = true; if (S(list[li]).transfer) hasTr = true; }
        if (!hasAir && !hasTr) notes.push({ di: di, kind: "noCover", text: "Pod " + pod + " has neither airway nor transfer" });
      }
    }
    return notes;
  }


  /* ── SPARE LONG DAYS SPREAD, NOT PILED — 26.10.08 ───────────────────────────────────────────
     After the phone has its second long day, any further spares go one to a pod rather than
     three or four in one: the board had B on 4 long days of 4 with A, C and D on one each, and
     Pod E on 2 or 3 while A-D sat on one — which is what the rota team then undid by hand. A
     preference: a long day leaves a pod holding more than it needs (the phone pod keeps two,
     every other pod one) for an A-D pod on one, trading with a short day, only within
     ldSpreadBudget and only if cover still holds. Sizes never change. */
  function spreadLongDays(plan, on, home, staff, hist, isNew, cfg, phone) {
    var base = weekCost(plan, on, home, staff, hist, isNew, cfg);
    var budget = cfg.ldSpreadBudget || 0;
    var S2 = function (id) { return staff[id] || {}; };
    for (var di = 0; di < 7; di++) {
      var byPod = plan[di], who = phone[di] || null;
      var ldIn = function (p) { var n = 0, l = byPod[p] || []; for (var i = 0; i < l.length; i++) if (on[di][l[i]] === "LD") n++; return n; };
      var covered = function (p) { var l = byPod[p] || []; for (var k = 0; k < l.length; k++) if (S2(l[k]).airway || S2(l[k]).transfer) return true; return false; };
      var hPod = null;
      for (var pi = 0; pi < PODS.length; pi++) if (who && (byPod[PODS[pi]] || []).indexOf(who) >= 0) hPod = PODS[pi];
      var keep = function (p) { return p === hPod ? 2 : 1; };
      for (var guard = 0; guard < 6; guard++) {
        var donors = PODS.filter(function (p) { return ldIn(p) > keep(p); }).sort(function (a, b) { return ldIn(b) - ldIn(a); });
        var takersP = AD.filter(function (q) { return (byPod[q] || []).length && ldIn(q) === 1 && q !== hPod; });
        var moved = false;
        for (var x = 0; x < donors.length && !moved; x++) {
          var from = donors[x];
          for (var y = 0; y < takersP.length && !moved; y++) {
            var to = takersP[y];
            if (to === from || ldIn(from) - 1 < ldIn(to) + 1 && from !== "E") continue;
            var gives = (byPod[from] || []).filter(function (id) { return on[di][id] === "LD" && id !== who; });
            var takes = (byPod[to] || []).filter(function (id) { return on[di][id] !== "LD" && id !== who; });
            var hadF = from === "E" ? false : covered(from), hadT = covered(to);
            for (var g = 0; g < gives.length && !moved; g++) for (var t = 0; t < takes.length && !moved; t++) {
              swapIn(byPod, from, gives[g], to, takes[t]);
              var c = weekCost(plan, on, home, staff, hist, isNew, cfg);
              if ((!hadF || covered(from)) && (!hadT || covered(to)) && c <= base + budget) { budget -= Math.max(0, c - base); base = c; moved = true; }
              else swapIn(byPod, from, takes[t], to, gives[g]);
            }
          }
        }
        if (!moved) break;
      }
    }
    return plan;
  }

  // ── the entry point: plan one week ──────────────────────────────────────────────────────
  /* The phone and long-day passes above trade people between pods after the search has finished,
     and none of them knows about POD_LIMITS. So: anybody left in a pod they are kept out of is
     moved, or swapped with somebody on the same shift, to whichever allowed pod costs the week
     least. The phone holder is never the one swapped in, so the phone stays where it was put. */
  /* ── THE WEEKEND WARD ROUND — 26.11.06 ───────────────────────────────────────────────────
     Ali: "for weekend on calls theres a request that the most senior trainee who is not holding
     the phone on at the weekend to take one of the pods of the 24 hr consultant so they can
     essentially lead the ward round". The 24-hour consultant covers a pair, A&B or C&D, and
     rounds on both; one of the two is led by a senior resident under their supervision.

     WHO: anybody with the "Ward round under supervision" skill (staff.wardRound), set by hand on
     the staff list. If none of them is on and free of the day phone, any SCF or ICM trainee
     (cfg.wardRoundFallback; Ali: "if one of those marked not availabel just use any of the oter
     SCFs / ICM"). If neither, nothing changes.

     WHEN: weekends and bank holidays, which the board knows from Cover and passes as cfg.wrPods
     ({ dayIndex: ["C","D"] }). The planner knows nothing about consultants itself, and no pair
     means no rule, so the tests and any caller that does not pass it are untouched.

     HOW HARD: a strong preference (Ali). Already met, nothing moves. Otherwise the cheapest move
     or same-shift swap that brings a lead in is taken, if it costs the week less than
     wardRoundBudget, which sits below every rule: it never buys a pod without airway, a pod without
     a long day, the phone on Pod E or a third pod. The phone holder is never moved for it. A lead
     who led the day before is preferred, so Saturday and Sunday usually have the same person. */
  function wardRoundPass(plan, on, home, staff, hist, isNew, cfg, phone) {
    var wr = cfg.wrPods || {};
    var S = function (id) { return staff[id] || {}; };
    var fb = cfg.wardRoundFallback || [];
    var prevLead = null, prevDi = -2;
    for (var di = 0; di < 7; di++) {
      var pair = wr[di], m = on[di], byPod = plan[di];
      if (!pair || pair.length !== 2 || !m || !Object.keys(m).length) continue;
      var held = phone && phone[di];
      var podOf = function (id) {
        for (var pi = 0; pi < PODS.length; pi++) if ((byPod[PODS[pi]] || []).indexOf(id) >= 0) return PODS[pi];
        return null;
      };
      var placed = Object.keys(m).filter(function (id) { return id !== held && podOf(id); });
      var tier = placed.filter(function (id) { return !!S(id).wardRound; });
      if (!tier.length) tier = placed.filter(function (id) { return fb.indexOf(S(id).grade) >= 0; });
      if (!tier.length) { prevLead = null; continue; }
      var yesterday = (prevDi === di - 1) ? prevLead : null;
      var already = tier.filter(function (id) { return pair.indexOf(podOf(id)) >= 0; });
      if (already.length) {
        prevLead = already.indexOf(yesterday) >= 0 ? yesterday : already[0]; prevDi = di;
        continue;
      }
      var base = weekCost(plan, on, home, staff, hist, isNew, cfg), best = null;
      for (var ti = 0; ti < tier.length; ti++) {
        var id = tier[ti], from = podOf(id);
        if (!from) continue;
        var bonus = id === yesterday ? (cfg.wardRoundSamePerson || 0) : 0;
        for (var qi = 0; qi < pair.length; qi++) {
          var q = pair[qi];
          /* A plain move changes two pods' long-day counts; out of the phone holder's pod it could
             take away the spare long day the phone rule puts beside them, which weekCost does not
             see. Swaps are like for like on shift, so every pod keeps its long days. */
          if (!(held && from === podOf(held) && m[id] === "LD")) {
            byPod[from].splice(byPod[from].indexOf(id), 1); byPod[q].push(id);
            var c0 = weekCost(plan, on, home, staff, hist, isNew, cfg) - base;
            if (!best || c0 - bonus < best.score) best = { score: c0 - bonus, delta: c0, id: id, from: from, to: q, with: null };
            byPod[q].pop(); byPod[from].push(id);
          }
          var others = (byPod[q] || []).slice();
          for (var oi = 0; oi < others.length; oi++) {
            var y = others[oi];
            if (y === held || m[y] !== m[id] || tier.indexOf(y) >= 0) continue;
            swapIn(byPod, from, id, q, y);
            var c1 = weekCost(plan, on, home, staff, hist, isNew, cfg) - base;
            if (!best || c1 - bonus < best.score) best = { score: c1 - bonus, delta: c1, id: id, from: from, to: q, with: y };
            swapIn(byPod, from, y, q, id);
          }
        }
      }
      if (!best || best.delta >= (cfg.wardRoundBudget || 0)) { prevLead = null; continue; }
      if (best.with) swapIn(byPod, best.from, best.id, best.to, best.with);
      else { byPod[best.from].splice(byPod[best.from].indexOf(best.id), 1); byPod[best.to].push(best.id); }
      prevLead = best.id; prevDi = di;
    }
    return plan;
  }

  function honourPodLimits(plan, on, home, staff, hist, isNew, cfg, phone) {
    if (!cfg.weekKey) return plan;
    var S = function (id) { return staff[id] || {}; };
    for (var di = 0; di < 7; di++) {
      var byPod = plan[di], iso = addDays(cfg.weekKey, di);
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi], list = (byPod[p] || []).slice();
        for (var li = 0; li < list.length; li++) {
          var id = list[li];
          if (podAllowed(S(id), iso, p)) continue;
          var best = null, bestCost = Infinity;
          for (var qi = 0; qi < PODS.length; qi++) {
            var q = PODS[qi];
            if (q === p || !podAllowed(S(id), iso, q)) continue;
            // a straight move
            byPod[p].splice(byPod[p].indexOf(id), 1); byPod[q].push(id);
            var c0 = weekCost(plan, on, home, staff, hist, isNew, cfg);
            if (c0 < bestCost) { bestCost = c0; best = { to: q, with: null }; }
            byPod[q].pop(); byPod[p].push(id);
            // a swap with somebody on the same shift who may stand in p
            var others = (byPod[q] || []).slice();
            for (var oi = 0; oi < others.length; oi++) {
              var y = others[oi];
              if (on[di][y] !== on[di][id] || (phone && phone[di] === y) || !podAllowed(S(y), iso, p)) continue;
              swapIn(byPod, p, id, q, y);
              var c1 = weekCost(plan, on, home, staff, hist, isNew, cfg);
              if (c1 < bestCost) { bestCost = c1; best = { to: q, with: y }; }
              swapIn(byPod, p, y, q, id);
            }
          }
          if (!best) continue;
          if (best.with) swapIn(byPod, p, id, best.to, best.with);
          else { byPod[p].splice(byPod[p].indexOf(id), 1); byPod[best.to].push(id); }
        }
      }
    }
    return plan;
  }


  /* ── HARD RULES, 25.11.26: THE PHONE HOLDER, THE SPARE LONG DAY, POD E'S TWO ───────────────────
     Ali, 25 Nov 2026, after Fiona Wallace found the holder in a pod of two beside pods of three on
     Tue 1 and Wed 2 Dec: "needs to be a hard rule that cannot be broken"; and "Poddy can't have
     only one person ... a minimum of two if there's 11 or more people".
     The phone passes before this only ever swapped like for like, so they could never make the
     holder's pod bigger, and the busiest-pod move was a priced aim that lost to continuity.
     On one day, until all three hold or nothing more can be done:
       1 the holder's pod is as big as the biggest of A-D;
       2 if there are more long days than staffed pods and the holder is on one, the holder's pod
         has two;
       3 with eTwoFrom or more on, Pod E has at least two.
     It tries every single move and every same-shift swap with the holder, keeps only those that
     leave every pod its long day, every A-D pod its airway or transfer cover, A-D at podMin,
     E never the biggest and nobody in a pod they are barred from, and takes the one that breaks
     fewest of the three, then the cheapest by `price`. byPod is { A: [ids] ... }, on is
     { id: "LD"|"SD" } for counted staff. Returns the list of rules it could not meet. */
  function holdDayRules(byPod, on, staff, holder, iso, cfg, price, weekPods, softMoves) {
    var S = function (id) { return staff[id] || {}; };
    var sz = function (p) { return (byPod[p] || []).length; };
    var ld = function (p) { var n = 0, l = byPod[p] || []; for (var k = 0; k < l.length; k++) if (on[l[k]] === "LD") n++; return n; };
    var cov = function (p) { var l = byPod[p] || []; for (var k = 0; k < l.length; k++) if (S(l[k]).airway || S(l[k]).transfer) return true; return false; };
    var podOf = function (id) { for (var i = 0; i < PODS.length; i++) if ((byPod[PODS[i]] || []).indexOf(id) >= 0) return PODS[i]; return null; };
    var total = 0; for (var t0 = 0; t0 < PODS.length; t0++) total += sz(PODS[t0]);
    var eMin = total >= cfg.eTwoFrom ? 2 : cfg.podEMin;
    var broken = function () {
      var out = [];
      var h = holder ? podOf(holder) : null;
      if (h && h !== "E") {
        var mx = 0; for (var i = 0; i < AD.length; i++) mx = Math.max(mx, sz(AD[i]));
        if (sz(h) < mx) out.push("phoneNotFullest");
        if (on[holder] === "LD" && ld(h) < 2) {
          var lds = 0, staffed = 0;
          for (var j = 0; j < PODS.length; j++) { lds += ld(PODS[j]); if (sz(PODS[j])) staffed++; }
          if (lds > staffed) out.push("phoneNoSpareLD");
        }
      }
      if (total >= cfg.eTwoFrom && sz("E") < 2) out.push("eUnderTwo");
      // NO POD OF ONE BESIDE A POD OF THREE (25 Dec 2026): pods A-E within one of each other, an empty pod as 0.
      if (total >= 5) {
        var gMx = 0, gMn = Infinity;
        for (var gi = 0; gi < PODS.length; gi++) { var gn = sz(PODS[gi]); gMx = Math.max(gMx, gn); gMn = Math.min(gMn, gn); }
        for (var gu = 0; gu < gMx - gMn - 1; gu++) out.push("podGap");
      }
      // EVEN PODS (Ali, 29 Nov 2026, after Cathryn Latham came off Mon 30 Nov and left A 2, D 4,
      // E 3 with "no moves needed"): A-D within spreadMax-1 of each other, and E never bigger than
      // any of A-D. One entry per person out of line, so a fix that halves it still counts.
      if (cfg.holdBalance !== false && total >= 5) {
        var mxB = 0, mnB = Infinity;
        for (var bi = 0; bi < AD.length; bi++) { mxB = Math.max(mxB, sz(AD[bi])); mnB = Math.min(mnB, sz(AD[bi])); }
        for (var u = 0; u < (mxB - mnB) - (cfg.spreadMax - 1); u++) out.push("unbalanced");
        for (var v = 0; v < sz("E") - mnB; v++) out.push("unbalanced");
      }
      // SKILL MIX (30 Nov 2026): last and lightest, so it never trades against anything above.
      var wkday = iso ? (new Date(iso + "T12:00:00Z").getUTCDay() + 6) % 7 : 0;
      if (cfg.skillMix && wkday < 5) {
        var sm = skillMixParts(byPod, on, staff, holder);
        for (var a1 = 0; a1 < sm.accp; a1++) out.push("accpStacked");
        for (var a2 = 0; a2 < sm.pile; a2++) out.push("ldPiled");
        for (var a3 = 0; a3 < sm.eHeavy; a3++) out.push("eLDHeavy");
        if (sm.noMate) out.push("holderAirway");
      }
      return out;
    };
    var allowed = function (id, p) {
      var s = S(id);
      if (iso && !podAllowed(s, iso, p)) return false;
      // never a third pod in the week: weekPods[id] holds the pods they stand in on the OTHER days
      var w = weekPods && weekPods[id];
      if (w && w.indexOf(p) < 0 && w.length >= 2) return false;
      return true;
    };
    /* Ward round (weekends): if a lead already stands on the 24-hour pair, a repair here may move
       them only if another lead is left on the pair. Found 30 Nov 2026: the skill mix weekdays
       changed the weekends enough that this pass took leads off the pair on 4 more days. */
    var wrDay = iso ? (new Date(iso + "T12:00:00Z").getUTCDay() + 6) % 7 : -1;
    var wrPair = cfg.wrPods && cfg.wrPods[wrDay];
    var leadOnPair = function () {
      if (!wrPair || wrPair.length !== 2) return false;
      var fb = cfg.wardRoundFallback || [], ids = [];
      for (var i = 0; i < PODS.length; i++) ids = ids.concat(byPod[PODS[i]] || []);
      ids = ids.filter(function (id) { return id !== holder; });
      var tier = ids.filter(function (id) { return !!S(id).wardRound; });
      if (!tier.length) tier = ids.filter(function (id) { return fb.indexOf(S(id).grade) >= 0; });
      return tier.some(function (id) { return wrPair.indexOf(podOf(id)) >= 0; });
    };
    var hadLead = leadOnPair();
    var safe = function (before) {
      if (hadLead && !leadOnPair()) return false;
      var maxAD = 0;
      for (var i = 0; i < PODS.length; i++) {
        var p = PODS[i], n = sz(p);
        if (before[p].n > 0 && n === 0) return false;
        if (n > 0 && before[p].ld > 0 && ld(p) === 0) return false;
        if (p !== "E" && before[p].cov && !cov(p)) return false;
        if (p !== "E" && n < Math.min(cfg.podMin, before[p].n)) return false;
        if (p === "E" && n < Math.min(eMin, before[p].n)) return false;
        if (p !== "E") maxAD = Math.max(maxAD, n);
      }
      if (sz("E") > maxAD) return false;
      if (sz("E") === maxAD && sz("E") > 0 && before.E.n < before.maxAD) return false;   // E never made level with the biggest
      for (var k2 = 0; k2 < AD.length; k2++)                                            // nor bigger than any of A-D
        if (sz(AD[k2]) < sz("E") && before[AD[k2]].n >= before.E.n) return false;
      return true;
    };
    var move = function (x, from, to) { byPod[from].splice(byPod[from].indexOf(x), 1); byPod[to].push(x); };
    /* When they cannot all hold, the holder in the fullest pod matters most (it is what people
       notice), then Pod E's two, then the spare long day. A change is only kept if it lowers this. */
    var W = { podGap: 8, phoneNotFullest: 4, eUnderTwo: 2, phoneNoSpareLD: 1, unbalanced: 1,
              accpStacked: 0.01, ldPiled: 0.01, holderAirway: 0.01, eLDHeavy: 0.01 };
    var score = function (list) { var t = 0; for (var i = 0; i < list.length; i++) t += W[list[i]] || 1; return t; };
    for (var guard = 0; guard < 8; guard++) {
      var now = broken();
      // Only the skill mix left: when a week is written it may still move people for it (priced by
      // weekCost); in a day repair it only breaks ties, never moving anyone on its own.
      if (!softMoves && !now.some(function (r) { return (W[r] || 1) >= 1; })) break;
      if (!now.length) break;
      var nowScore = score(now);
      // In the skill-mix-only phase a move must also make the week cheaper overall (weekCost carries
      // continuity), so the mix is never bought with churn.
      var softOnly = !now.some(function (r) { return (W[r] || 1) >= 1; });
      var baseCost = softOnly ? price() : Infinity;
      var before = {};
      before.maxAD = 0;
      for (var i = 0; i < PODS.length; i++) { var q0 = PODS[i]; before[q0] = { n: sz(q0), ld: ld(q0), cov: cov(q0) }; if (q0 !== "E") before.maxAD = Math.max(before.maxAD, sz(q0)); }
      var best = null, bestBad = nowScore, bestCost = Infinity;
      var consider = function (desc) {
        if (!safe(before)) return;
        var bad = score(broken());
        if (bad >= nowScore || bad > bestBad) return;
        var c = price();
        if (softOnly && c >= baseCost) return;
        if (bad < bestBad || c < bestCost) { bestBad = bad; bestCost = c; best = desc; }
      };
      var h = holder ? podOf(holder) : null;
      for (var qi = 0; qi < PODS.length; qi++) {
        var q = PODS[qi], list = (byPod[q] || []).slice();
        for (var li = 0; li < list.length; li++) {
          var x = list[li];
          for (var ti = 0; ti < PODS.length; ti++) {
            var to = PODS[ti];
            if (to === q || x === holder || !allowed(x, to)) continue;
            move(x, q, to); consider({ t: "move", x: x, q: q, to: to }); move(x, to, q);
          }
          // swap x with somebody in the holder's pod (brings a spare long day in without changing sizes)
          if (h && h !== "E" && q !== h && x !== holder) {
            var hl = (byPod[h] || []).slice();
            for (var yi = 0; yi < hl.length; yi++) {
              var y = hl[yi];
              if (y === holder || on[y] === on[x] || !allowed(x, h) || !allowed(y, q)) continue;
              move(x, q, h); move(y, h, q); consider({ t: "pair", x: x, q: q, y: y, h: h });
              move(y, q, h); move(x, h, q);
            }
          }
          if (h && h !== "E" && q !== h && q !== "E" && x !== holder && on[x] === on[holder] &&
              allowed(holder, q) && allowed(x, h)) {
            move(holder, h, q); move(x, q, h); consider({ t: "swap", x: x, q: q, h: h });
            move(x, h, q); move(holder, q, h);
          }
        }
      }
      /* TWO MOVES WHEN ONE WILL NOT DO (25 Dec 2026). Sun 3 Jan: C 1 needed one person from A
         (the only one not already on two other pods), and A then needed one back from D to stay the
         holder's fullest pod. Neither move alone lowered the score, so the check stopped. Only for a
         pod gap, and only when no single move helps. */
      if (!best && now.indexOf("podGap") >= 0) {
        var ids2 = [];
        for (var a0 = 0; a0 < PODS.length; a0++) (byPod[PODS[a0]] || []).forEach(function (id) { if (id !== holder) ids2.push(id); });
        for (var m1 = 0; m1 < ids2.length; m1++) {
          var x1 = ids2[m1], q1 = podOf(x1);
          for (var t1 = 0; t1 < PODS.length; t1++) {
            var to1 = PODS[t1];
            if (to1 === q1 || !allowed(x1, to1)) continue;
            move(x1, q1, to1);
            for (var m2 = 0; m2 < ids2.length; m2++) {
              var x2 = ids2[m2]; if (x2 === x1) continue;
              var q2 = podOf(x2);
              for (var t2 = 0; t2 < PODS.length; t2++) {
                var to2 = PODS[t2];
                if (to2 === q2 || !allowed(x2, to2)) continue;
                move(x2, q2, to2);
                if (safe(before)) {
                  var bad2 = score(broken());
                  if (bad2 < nowScore && bad2 <= bestBad) {
                    var c2 = price();
                    if (bad2 < bestBad || c2 < bestCost) { bestBad = bad2; bestCost = c2; best = { t: "two", x: x1, q: q1, to: to1, y: x2, q2: q2, to2: to2 }; }
                  }
                }
                move(x2, to2, q2);
              }
            }
            move(x1, to1, q1);
          }
        }
      }
      if (!best) break;                     // nothing makes it better: stop rather than wander
      if (best.t === "two") { move(best.x, best.q, best.to); move(best.y, best.q2, best.to2); continue; }
      if (best.t === "move") move(best.x, best.q, best.to);
      else if (best.t === "pair") { move(best.x, best.q, best.h); move(best.y, best.h, best.q); }
      else { move(holder, best.h, best.q); move(best.x, best.q, best.h); }
    }
    return broken().filter(function (r) { return (W[r] || 1) >= 1; });   // the skill mix is never reported as unmet
  }
  function phoneHardRule(plan, on, home, staff, hist, isNew, cfg, phone) {
    var unmet = [];
    for (var di = 0; di < 7; di++) {
      if (!Object.keys(on[di]).length) continue;
      var wp = {};
      for (var dj = 0; dj < 7; dj++) {
        if (dj === di) continue;
        for (var pj = 0; pj < PODS.length; pj++) (plan[dj][PODS[pj]] || []).forEach(function (id) {
          var cur = wp[id] || ""; if (cur.indexOf(PODS[pj]) < 0) wp[id] = cur + PODS[pj];
        });
      }
      var left = holdDayRules(plan[di], on[di], staff, phone && phone[di], cfg.weekKey ? addDays(cfg.weekKey, di) : null, cfg,
        function () { return weekCost(plan, on, home, staff, hist, isNew, cfg); }, wp, true);
      if (left.length) unmet.push({ day: di, rules: left });
    }
    plan.phoneRuleUnmet = unmet;
    return plan;
  }
  /* The same, for one board-shaped day ({ pods: { A: { assign: [{id, shift}] } }, phone }), so Fix
     this day and the sync's repair keep the rules too. Moves the fewest people it can. */
  function holdBoardDay(day, staffList, opts) {
    opts = opts || {};
    var cfg = Object.assign({}, CFG, opts.cfg || {});
    var staff = staffMap(staffList), byPod = {}, on = {}, orig = {}, extra = {}, objOf = {};
    for (var i = 0; i < PODS.length; i++) {
      var p = PODS[i]; byPod[p] = []; extra[p] = [];
      ((day.pods[p] || {}).assign || []).forEach(function (a) {
        if (!a.id || (staff[a.id] || {}).supernum) { extra[p].push(a); return; }
        byPod[p].push(a.id); objOf[a.id] = a; on[a.id] = String(a.shift || "").toUpperCase().indexOf("LD") === 0 ? "LD" : "SD"; orig[a.id] = p;
      });
    }
    var price = function () {
      var c = 0;
      for (var q = 0; q < PODS.length; q++) (byPod[PODS[q]] || []).forEach(function (id) {
        if (orig[id] !== PODS[q]) c += id === day.phone ? 500 : 100;   // the holder moves only when nothing else will do
        if (PODS[q] === "E" && (staff[id] || {}).airway) c += 40;
      });
      return c;
    };
    var left = holdDayRules(byPod, on, staff, day.phone || null, opts.date || null, cfg, price, opts.weekPods || null);
    var moved = [];
    for (var k = 0; k < PODS.length; k++) {
      var pp = PODS[k];
      byPod[pp].forEach(function (id) { if (orig[id] !== pp) moved.push({ id: id, from: orig[id], to: pp }); });
      day.pods[pp] = day.pods[pp] || {};
      day.pods[pp].assign = byPod[pp].map(function (id) { return objOf[id]; }).concat(extra[pp]);
    }
    return { moved: moved, unmet: left };
  }

  function planWeek(input) {
    var cfg = Object.assign({}, CFG, input.cfg || {});
    cfg.weekKey = input.weekKey;
    var staff = input.staff || {};
    var hist = input.history || blankHistory();
    var d = dutiesFor(input.weekKey, input.roster || {}, staff, cfg);
    cfg._eFair = eFairFor(d.on, staff);
    var home = homePods(d.on, staff, hist, cfg);
    var plan = improve(seed(d.on, home, 0), d.on, home, staff, hist, d.isNew, cfg);
    var best = weekCost(plan, d.on, home, staff, hist, d.isNew, cfg);
    /* First-improvement stops at the first arrangement it cannot better by one move, which is not
       necessarily the best one. Shuffle the seed, try again, keep whichever is lowest. Swept:
       0 restarts 1.173 pods per person per week, 16 gets 1.138, 30 gets 1.133, flat after. */
    for (var r = 1; r <= cfg.restarts; r++) {
      var alt = improve(seed(d.on, home, r), d.on, home, staff, hist, d.isNew, cfg);
      var c = weekCost(alt, d.on, home, staff, hist, d.isNew, cfg);
      if (c < best) { best = c; plan = alt; }
    }
    var phone = pickPhone(plan, d.on, staff, hist, cfg, input.weekKey);
    cfg._phone = phone;
    var before = weekCost(plan, d.on, home, staff, hist, d.isNew, cfg);
    /* The holder doubles up with the spare long day (a rule), then stands where there is most
       cover (R06, a preference). */
    plan = phoneToSpareLD(plan, d.on, home, staff, hist, d.isNew, cfg, phone);
    plan = phoneToBusiest(plan, d.on, home, staff, hist, d.isNew, cfg, phone);
    /* The spare long day goes beside the phone holder — after the phone is known, and only where
       it costs nothing against the week as it stood BEFORE the phone pass spent anything. */
    plan = spareLongDayToPhone(plan, d.on, home, staff, hist, d.isNew, cfg, phone, before);
    plan = spreadLongDays(plan, d.on, home, staff, hist, d.isNew, cfg, phone);
    plan = honourPodLimits(plan, d.on, home, staff, hist, d.isNew, cfg, phone);
    plan = wardRoundPass(plan, d.on, home, staff, hist, d.isNew, cfg, phone);
    if (cfg.holdRules !== false) plan = phoneHardRule(plan, d.on, home, staff, hist, d.isNew, cfg, phone);
    var nights = planNights(input.weekKey, input.roster || {}, staff, hist, cfg, input.prevNight, input.prevPhone2);
    var supers = placeSupers(plan, d.supers, staff, hist);

    var days = [];
    for (var di = 0; di < 7; di++) {
      var pods = {};
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi];
        pods[p] = (plan[di][p] || []).map(function (id) { return { id: id, shift: d.on[di][id] }; });
      }
      days.push({ pods: pods, phone: phone[di] || null, super: (d.supers[di] || []).slice(),
        night: nights[di] });
    }
    return {
      weekKey: input.weekKey, days: days, home: home, cost: best,
      supers: supers, notes: notesFor(plan, d.on, staff, cfg)
    };
  }

  /* Roll the memory forward after a week is written. Pod E fairness is a RECENT memory — evened
     out over a rolling eight weeks — so it decays; the pod-day counts, which drive the home-pod
     rotation, are the whole stay and do not. */
  function rollHistory(hist, week, staff, cfg) {
    cfg = Object.assign({}, CFG, cfg || {});
    for (var id in hist.eDays) hist.eDays[id] *= cfg.eMemoryDecay;
    for (var di = 0; di < week.days.length; di++) {
      var day = week.days[di];
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi], list = day.pods[p] || [];
        for (var li = 0; li < list.length; li++) {
          var who = list[li].id;
          (hist.podDays[who] = hist.podDays[who] || {})[p] = (hist.podDays[who][p] || 0) + 1;
          if (p === "E") hist.eDays[who] = (hist.eDays[who] || 0) + 1;
          hist.shifts[who] = (hist.shifts[who] || 0) + 1;
        }
      }
    }
    /* Supernumerary ACCPs: days on, and days beside a counted ACCP — what placeSupers rotates on. */
    hist.superAccp = hist.superAccp || {};
    for (var si = 0; si < (week.supers || []).length; si++) {
      var sp = week.supers[si];
      if (sp.beside === undefined) continue;
      var h = hist.superAccp[sp.id] = hist.superAccp[sp.id] || { days: 0, beside: 0 };
      h.days++; if (sp.beside) h.beside++;
    }
    hist.home = week.home || hist.home;
    return hist;
  }

  /* ── A SICK DAY REPAIRS THAT DAY ONLY ────────────────────────────────────────────────────
     Ratified: "one person off sick repairs that day only. It never triggers a replan of the
     week." So this does not call the planner. It takes the day as it stands, takes out whoever
     is no longer on, puts in whoever now is, and then makes the SMALLEST number of moves that
     puts the rules back — and stops the moment they hold.

     Nothing it does may put somebody on a third pod or past the move cap, because those are the
     rules the four old repair passes broke every night while fixing something lower down.

     It returns the moves it made so the board can show them; nobody who did not need to move,
     moves. */
  function repairDay(input) {
    var cfg = Object.assign({}, CFG, input.cfg || {});
    var staff = input.staff || {}, S = function (id) { return staff[id] || {}; };
    var di = input.dayIndex, day = input.day, iso = input.date || null;
    var on = input.on || {};                    // id -> "LD" | "SD", counted staff only
    var home = input.home || {};
    var podsThisWeek = input.podsThisWeek || {}; // id -> { A:true, ... } from the OTHER six days
    var movesThisWeek = input.movesThisWeek || {};
    var moves = [];

    var byPod = {};
    for (var pi = 0; pi < PODS.length; pi++) byPod[PODS[pi]] = (day.pods[PODS[pi]] || []).map(function (a) { return a.id; }).filter(Boolean);

    // 1 · anybody no longer on the day comes out. That is not a move, it is an absence.
    for (var p1 = 0; p1 < PODS.length; p1++) {
      var pod = PODS[p1];
      byPod[pod] = byPod[pod].filter(function (id) { return on[id]; });
    }
    // 2 · anybody now on and not placed goes in — home pod first, then wherever is needed most.
    var placed = {};
    for (var p2 = 0; p2 < PODS.length; p2++)
      for (var li = 0; li < byPod[PODS[p2]].length; li++) placed[byPod[PODS[p2]][li]] = PODS[p2];
    var ids = Object.keys(on), cap = capsFor(ids.length);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      if (placed[id]) continue;
      var want = PODS.filter(function (q) { return byPod[q].length < cap[q] && podAllowed(S(id), iso, q); });
      if (!want.length) want = PODS.filter(function (q) { return podAllowed(S(id), iso, q); });
      if (!want.length) want = PODS.slice();
      want.sort(function (a, b) {
        return need(b, id) - need(a, id) ||
               (a === home[id] ? -1 : 0) - (b === home[id] ? -1 : 0) ||
               byPod[a].length - byPod[b].length;
      });
      byPod[want[0]].push(id);
      placed[id] = want[0];
      moves.push({ id: id, from: null, to: want[0], why: "newly on" });
    }

    function need(p, id) {
      var list = byPod[p], score = 0;
      if (!list.length) return 0;
      var hasLD = false, hasCover = false;
      for (var k = 0; k < list.length; k++) {
        if (on[list[k]] === "LD") hasLD = true;
        if (S(list[k]).airway || S(list[k]).transfer) hasCover = true;
      }
      if (!hasLD && on[id] === "LD") score += 100;
      if (p !== "E" && !hasCover && (S(id).airway || S(id).transfer)) score += 60;
      if (p === home[id]) score += 10;
      return score;
    }

    /* 3 · the rules, in break order, each fixed by the smallest legal move. A candidate move is
       illegal if it gives somebody a third pod this week, takes them past the move cap, empties a
       pod below its minimum, or breaks a rule ranked above the one being fixed. */
    function state() {
      var st = { size: {}, ld: {}, cover: {}, air: {}, ldAir: {} };
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi], list = byPod[p];
        st.size[p] = list.length; st.ld[p] = false; st.cover[p] = false; st.air[p] = false; st.ldAir[p] = 0;
        for (var k = 0; k < list.length; k++) {
          if (on[list[k]] === "LD") st.ld[p] = true;
          if (S(list[k]).airway) { st.air[p] = true; st.cover[p] = true; }
          else if (S(list[k]).transfer) st.cover[p] = true;
          if (S(list[k]).airway && on[list[k]] === "LD") st.ldAir[p]++;
        }
      }
      return st;
    }
    function breaches(st) {
      var out = [];
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi];
        if (st.size[p] > 0 && !st.ld[p]) out.push({ rank: 1, pod: p, kind: "noLongDay" });
      }
      for (var a = 0; a < AD.length; a++)
        if (st.size[AD[a]] > 0 && !st.cover[AD[a]]) out.push({ rank: 2, pod: AD[a], kind: "noCover" });
      var mx = -Infinity, mn = Infinity;
      for (var z = 0; z < PODS.length; z++) { var v = st.size[PODS[z]]; if (v > mx) mx = v; if (v < mn) mn = v; }
      if (st.size.E === mx && st.size.E > mn) out.push({ rank: 5, pod: "E", kind: "eBiggest" });
      if (st.ld.E) for (var b = 0; b < AD.length; b++)
        if (st.size[AD[b]] > 0 && !st.ld[AD[b]]) { out.push({ rank: 5, pod: "E", kind: "eLongDayEarly" }); break; }
      /* ONE AIRWAY LONG DAY EACH SIDE, rank 6 — below every hard rule above, so it never
         disturbs a fix already made for cover, a long day, or Pod E. Only raised when the day
         has an airway long day to spare (2+ on the fuller side): one airway long day on the
         whole unit cannot be split and is not a breach. Ali, 26.08.25. */
      var abLdAir = (st.ldAir.A || 0) + (st.ldAir.B || 0), cdLdAir = (st.ldAir.C || 0) + (st.ldAir.D || 0);
      if (abLdAir === 0 && cdLdAir >= 2)
        out.push({ rank: 6, pod: (st.size.A <= st.size.B ? "A" : "B"), pair: "AB", donor: "CD", kind: "airwayLDPairGap" });
      else if (cdLdAir === 0 && abLdAir >= 2)
        out.push({ rank: 6, pod: (st.size.C <= st.size.D ? "C" : "D"), pair: "CD", donor: "AB", kind: "airwayLDPairGap" });
      out.sort(function (x, y) { return x.rank - y.rank; });
      return out;
    }
    function legal(id, to) {
      if (!podAllowed(S(id), iso, to)) return false;
      var seen = podsThisWeek[id] || {}, from = placed[id];
      var count = 0;
      for (var q = 0; q < PODS.length; q++) if (seen[PODS[q]] || byPod[PODS[q]].indexOf(id) >= 0) count++;
      if (!seen[to] && byPod[to].indexOf(id) < 0 && count >= 2) return false;   // would be a third
      if ((movesThisWeek[id] || 0) >= cfg.weekMoveCap && from !== to) return false;
      if (from && byPod[from].length <= (from === "E" ? cfg.podEMin : cfg.podMin)) return false;
      return true;
    }
    function apply(id, to) {
      var from = placed[id];
      byPod[from].splice(byPod[from].indexOf(id), 1);
      byPod[to].push(id);
      placed[id] = to;
      moves.push({ id: id, from: from, to: to, why: "repair" });
    }

    // 2b · anybody standing in a pod they are kept out of (POD_LIMITS) moves first, whatever the
    //      move cap says: it is a request about the person, not a preference about the day.
    for (var pl = 0; pl < PODS.length; pl++) {
      var pp = PODS[pl], stay = byPod[pp].slice();
      for (var sl = 0; sl < stay.length; sl++) {
        var sid = stay[sl];
        if (podAllowed(S(sid), iso, pp)) continue;
        var to2 = PODS.filter(function (q) { return podAllowed(S(sid), iso, q); })
          .sort(function (a, b) { return byPod[a].length - byPod[b].length; })[0];
        if (to2) apply(sid, to2);
      }
    }

    var guard = 0;
    while (guard++ < 12) {
      var st = state(), bad = breaches(st);
      if (!bad.length) break;
      var want = bad[0], fixed = false;
      // the smallest move that fixes it: one person, from a pod that can spare them
      var cands = [];
      for (var pi2 = 0; pi2 < PODS.length; pi2++) {
        var from2 = PODS[pi2];
        if (from2 === want.pod) continue;
        for (var k2 = 0; k2 < byPod[from2].length; k2++) {
          var who = byPod[from2][k2];
          if (!legal(who, want.pod)) continue;
          if (want.kind === "noLongDay" && on[who] !== "LD") continue;
          if (want.kind === "noCover" && !(S(who).airway || S(who).transfer)) continue;
          if (want.kind === "airwayLDPairGap" &&
              !(on[who] === "LD" && S(who).airway && want.donor.indexOf(from2) >= 0)) continue;
          if (want.kind === "eBiggest") continue;                       // fixed by taking OFF E
          cands.push({ id: who, from: from2 });
        }
      }
      if (want.kind === "eBiggest" || want.kind === "eLongDayEarly") {
        // move somebody OFF Pod E, into the pod that can take them
        for (var k3 = 0; k3 < byPod.E.length; k3++) {
          var e = byPod.E[k3];
          if (want.kind === "eLongDayEarly" && on[e] !== "LD") continue;
          for (var t = 0; t < AD.length; t++) {
            if (!legal(e, AD[t])) continue;
            var before = breaches(state()).length;
            apply(e, AD[t]);
            if (breaches(state()).length < before) { fixed = true; break; }
            apply(e, "E");
            moves.pop(); moves.pop();
          }
          if (fixed) break;
        }
      } else {
        cands.sort(function (x, y) {
          return (byPod[y.from].length - byPod[x.from].length) ||
                 ((x.from === home[x.id] ? 1 : 0) - (y.from === home[y.id] ? 1 : 0));
        });
        for (var c = 0; c < cands.length; c++) {
          var before2 = breaches(state());
          apply(cands[c].id, want.pod);
          var after = breaches(state());
          if (after.length < before2.length || (after.length && after[0].rank > before2[0].rank)) { fixed = true; break; }
          apply(cands[c].id, cands[c].from);
          moves.pop(); moves.pop();
        }
      }
      if (!fixed) break;   // it cannot be fixed by moving anybody. Say so rather than churn.
    }

    var pods = {};
    for (var pf = 0; pf < PODS.length; pf++) {
      var pp = PODS[pf];
      pods[pp] = byPod[pp].map(function (id) { return { id: id, shift: on[id] }; });
    }
    return { pods: pods, moves: moves, notes: breaches(state()) };
  }

  /* ── PASTING IT INTO THE BOARD ───────────────────────────────────────────────────────────
     The page keeps a week as `wk.roster[iso][staffId]` and `wk.days[di].pods[P].assign`, a list
     of slots each holding an id and a shift. These two functions are the whole of the join, and
     they are here rather than in index.html so that the algorithm stays in one file that can be
     tested on its own — which is the only reason `strength.js` has been tunable.

       1  add   <script src="planner.js?v=..."></script>   beside strength.js
       2  where the board writes a week (the nightly, and Write week):
              Planner.writeWeek(wk, data.staff, { history: data.plannerHistory });
       3  where the board fixes ONE day after a roster change:
              Planner.fixDay(wk, di, data.staff, { history: data.plannerHistory });
       4  keep `data.plannerHistory` in the store and pass it every time — it is what carries
          Pod E fairness, the phone rota and the home-pod rotation from week to week.

     Nothing else in index.html needs to change: the four repair passes and planDayFix become
     dead code the moment writeWeek is the thing that writes the week. Leave them until the
     board has run a fortnight on this, then delete them in one go. */
  function staffMap(staff) {
    if (!staff) return {};
    if (!staff.length) return staff;              // already a map
    var m = {};
    for (var i = 0; i < staff.length; i++) {
      var s = staff[i];
      m[s.id] = {
        id: s.id, name: s.name, grade: s.grade, start: s.start,
        airway: !!s.airway, transfer: !!s.transfer, neuro: !!s.neuro,
        phone: !!(s.phoneHolder || s.phone), supernum: !!s.supernum,
        wardRound: !!s.wardRound,   // 26.11.06 -- without this the skill never reached the planner
        podLimit: podLimitOf(s)
      };
    }
    return m;
  }
  function pourInto(day, pods) {
    for (var pi = 0; pi < PODS.length; pi++) {
      var p = PODS[pi], want = pods[p] || [];
      var slot = day.pods[p] = day.pods[p] || { assign: [] };
      slot.assign = slot.assign || [];
      /* Keep the slot list at least as long as it was: the board draws empty slots, and a week
         that suddenly has fewer of them reads as though people have been removed. */
      var keep = Math.max(slot.assign.length, want.length);
      var next = [];
      for (var i = 0; i < keep; i++) {
        next.push(want[i] ? { id: want[i].id, shift: want[i].shift }
                          : { id: null, shift: null });
      }
      slot.assign = next;
    }
  }
  function writeWeek(wk, staff, opts) {
    opts = opts || {};
    var map = staffMap(staff);
    var hist = opts.history || blankHistory();
    var key = wk.key || opts.weekKey;
    /* A WEEK CAN BE WRITTEN MORE THAN ONCE, AND THE MEMORY MUST NOT COUNT IT TWICE — 26.09.29.
       Ali: "if part filled it should delete and write the week as a whole". So a week is now
       rewritten whole whenever it has to be, and every write used to roll the history forward
       again: Pod E days, pod-days, phone and night-phone counts all added a second time, and the
       night continuity read "last night" as the Sunday of the copy just written rather than the
       Sunday before the week. So the history is snapshotted before each week is rolled, and a
       rewrite of that same week starts from the snapshot. */
    if (hist.rolled && hist.rolled.week === key && hist.rolled.before) {
      var back = JSON.parse(JSON.stringify(hist.rolled.before));
      for (var hk in hist) if (Object.prototype.hasOwnProperty.call(hist, hk)) delete hist[hk];
      for (var bk in back) hist[bk] = back[bk];
    }
    var snap = JSON.parse(JSON.stringify(hist)); delete snap.rolled;
    /* WHO A HUMAN HAS TAKEN OFF A DAY STAYS OFF. `day.removed` is the board's record of somebody
       taken off sick or otherwise not coming; Allocate still rosters them. fixDay honoured it from
       26.08.25; writing a week did not, so a whole-week write put the sick person straight back. */
    var roster = {}, src = wk.roster || {};
    for (var d0 = 0; d0 < 7; d0++) {
      var iso0 = addDays(key, d0), r0 = src[iso0];
      if (!r0) continue;
      var off = ((wk.days && wk.days[d0] && wk.days[d0].removed) || []);
      if (!off.length) { roster[iso0] = r0; continue; }
      var r1 = {};
      for (var rid in r0) if (off.indexOf(rid) < 0) r1[rid] = r0[rid];
      roster[iso0] = r1;
    }
    var out = planWeek({ weekKey: key, roster: roster, staff: map,
      history: hist, cfg: opts.cfg, prevNight: opts.prevNight, prevPhone2: opts.prevPhone2 });
    for (var di = 0; di < 7; di++) {
      var day = wk.days[di] = wk.days[di] || { pods: {} };
      pourInto(day, out.days[di].pods);
      day.phone = out.days[di].phone;
      var n = out.days[di].night;
      day.night = day.night || { phone: null, AB: [], CDE: [], E: [], F: [], super: [] };
      day.night.phone = n.phone; day.night.AB = n.AB; day.night.CDE = n.CDE;
      day.night.E = n.E; day.night.F = n.F || []; day.night.super = n.super;
    }
    /* A supernumerary the planner is about to place is first taken out of every pod's super list
       on that day, so a rewrite cannot leave them standing beside two pods. Anybody a person put
       in a super box who is not on the roster (an observer) is left where they were. */
    for (var sj = 0; sj < out.supers.length; sj++) {
      var sx = out.supers[sj], dx = wk.days[sx.di];
      for (var pj = 0; pj < PODS.length; pj++) {
        var slot = dx.pods[PODS[pj]];
        if (slot && slot.super) slot.super = slot.super.filter(function (y) { return y !== sx.id; });
      }
    }
    for (var si = 0; si < out.supers.length; si++) {
      var s = out.supers[si], d2 = wk.days[s.di];
      d2.pods[s.pod].super = d2.pods[s.pod].super || [];
      if (d2.pods[s.pod].super.indexOf(s.id) < 0) d2.pods[s.pod].super.push(s.id);
    }
    rollHistory(hist, out, map, opts.cfg);
    hist.rolled = { week: key, before: snap };
    wk.plannerHome = out.home;
    return { notes: out.notes, history: hist, home: out.home };
  }
  /* One day's roster changed. Repair THAT DAY. The rest of the week is not touched, and the
     people who did not have to move do not move. */
  function fixDay(wk, di, staff, opts) {
    opts = opts || {};
    var map = staffMap(staff), cfg = Object.assign({}, CFG, opts.cfg || {});
    var iso = addDays(wk.key || opts.weekKey, di), r = (wk.roster || {})[iso] || {};
    /* THE ROSTER SAYS WHO ALLOCATE EXPECTS ON; day.removed SAYS WHO A HUMAN HAS TAKEN OFF THIS
       DAY — 26.08.25, found live: Dave Garwood taken off sick, Fix this day put him straight back
       in Pod D. The roster still (rightly) shows him on SD, because Allocate doesn't know he's
       sick — only the board does, via takeOffDay(). Every other read of "who's actually on today"
       (poolFor, in index.html) already deletes day.removed ids from its map; this one didn't, so
       a manual removal survived until the next repair undid it. Same fault as the airway/red
       history: one rule, enforced in one code path and not the other. */
    var removedToday = {};
    ((wk.days && wk.days[di] && wk.days[di].removed) || []).forEach(function (id) { removedToday[id] = true; });
    var on = {};
    for (var id in r) {
      if (r[id].kind !== "day" || (map[id] || {}).supernum || removedToday[id]) continue;
      on[id] = String(r[id].code || "").toUpperCase().indexOf("LD") === 0 ? "LD" : "SD";
    }
    var podsThisWeek = {}, movesThisWeek = {}, last = {};
    for (var dj = 0; dj < 7; dj++) {
      if (dj === di || !wk.days[dj]) continue;
      for (var pi = 0; pi < PODS.length; pi++) {
        var p = PODS[pi], list = ((wk.days[dj].pods[p] || {}).assign) || [];
        for (var li = 0; li < list.length; li++) {
          var who = list[li].id;
          if (!who) continue;
          (podsThisWeek[who] = podsThisWeek[who] || {})[p] = true;
          if (last[who] && last[who] !== p) movesThisWeek[who] = (movesThisWeek[who] || 0) + 1;
          last[who] = p;
        }
      }
    }
    var day = { pods: {} };
    for (var pk = 0; pk < PODS.length; pk++)
      day.pods[PODS[pk]] = (((wk.days[di].pods[PODS[pk]] || {}).assign) || []).filter(function (a) { return a.id; });
    var fixed = repairDay({ dayIndex: di, date: iso, day: day, on: on, staff: map,
      home: wk.plannerHome || (opts.history || {}).home || {},
      podsThisWeek: podsThisWeek, movesThisWeek: movesThisWeek, cfg: cfg });
    pourInto(wk.days[di], fixed.pods);
    if (wk.days[di].phone && !on[wk.days[di].phone]) wk.days[di].phone = null;
    return { moves: fixed.moves, notes: fixed.notes };
  }

  root.writeWeek = writeWeek;
  root.fixDay = fixDay;
  root.holdBoardDay = holdBoardDay;
  root.holdDayRules = holdDayRules;
  root.PODS = PODS;
  root.CFG = CFG;
  root.planWeek = planWeek;
  root.repairDay = repairDay;
  root.rollHistory = rollHistory;
  root.blankHistory = blankHistory;
  root.capsFor = capsFor;
  root.homePods = homePods;
  root.superPodFor = superPodFor;
  root.wardRoundPass = wardRoundPass;
  root.holdNight = holdNight;
  root.staffMap = staffMap;
  root.planNights = planNights;
  root.weekCost = weekCost;
  root.addDays = addDays;
  root.podAllowed = podAllowed;
  root.podLimitOf = podLimitOf;
  root.POD_LIMITS = POD_LIMITS;
})(typeof module !== "undefined" && module.exports ? module.exports
   : (typeof window !== "undefined" ? (window.Planner = {}) : this));
