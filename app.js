/* Västerdalarnas mantalslängder – lokal webbapp (Fas 2) */

const CONCEPT_SHORT = {
  bonde: "b", hustru: "h", son: "s", sonhustru: "sh", mag: "måg", dotter: "d",
  drang: "dr", piga: "p", knekt: "kn", knekthustru: "kh", ryttare: "ry",
  ryttarehustru: "rh", inhyses: "inh", husarm: "ha", forlamad: "fl",
  losdrivare: "ld", befriad: "bef", other: "tot",
};
const CONCEPT_FULL = {
  bonde: "Bonde / Man", hustru: "Hustru", son: "Son", sonhustru: "Sonhustru",
  mag: "Måg", dotter: "Dotter", drang: "Dräng", piga: "Piga",
  knekt: "Knekt / Soldat", knekthustru: "Soldathustru", ryttare: "Ryttare",
  ryttarehustru: "Ryttarehustru", inhyses: "Inhyses", husarm: "Husarm",
  forlamad: "Förlamad", losdrivare: "Lösdrivare", befriad: "Befriad", other: "Klumpsumma / Övrigt",
};
const CONCEPT_ORDER = [
  "bonde", "hustru", "son", "sonhustru", "mag", "dotter", "drang", "piga",
  "knekt", "knekthustru", "ryttare", "ryttarehustru", "inhyses",
  "losdrivare", "forlamad", "husarm", "befriad", "other",
];

let BUNDLE = null;
let IDX = null; // förberäknade uppslagsindex
const STATIC_META = document.querySelector('meta[name="mantal-static"]');
const IS_STATIC = !!STATIC_META;
const STATIC_VER = STATIC_META?.getAttribute("content") || "";
const staticUrl = path => (STATIC_VER && STATIC_VER !== "1") ? `${path}?v=${encodeURIComponent(STATIC_VER)}` : path;

const st = {
  parish: null,
  view: "timeline",
  placeMode: "fine",
  critMode: "corr",
  personMode: "expanded",
  personSort: "birth_pairs",
  sjokFilter: "ALL",
  placeFilter: "ALL",
  sortMode: "unit_id",
  search: "",
  hiChg: true,
  onlyUncertain: false,
  year: null,
  collapsed: new Set(),
  openPersons: new Set(),
  closedPersons: new Set(),
  sel: null, // { uid, year, pid? }
};

const esc = s => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

function showToast(msg, isErr = false) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = "toast show" + (isErr ? " err" : "");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.className = "toast"; }, 3000);
}

function parseNum(raw) {
  if (raw == null) return 0;
  if (typeof raw === "number") return raw;
  let t = String(raw).replace(/\(\?\)|\[[^\]]*\]/g, "").trim();
  if (!t || t === "-" || t === "–" || t === "—") return 0;
  let extra = 0;
  if (t.endsWith("½")) { extra = 0.5; t = t.slice(0, -1).trim(); }
  else if (t.endsWith("¼")) { extra = 0.25; t = t.slice(0, -1).trim(); }
  else if (t.endsWith("¾")) { extra = 0.75; t = t.slice(0, -1).trim(); }
  const n = t ? Number(t) : 0;
  return Number.isFinite(n) ? n + extra : 0;
}

function fmtNum(x) {
  if (x == null || Number.isNaN(x)) return "?";
  return Number.isInteger(x) ? String(x) : x.toFixed(1);
}

function buildIndex(bundle) {
  const years = bundle.years;
  const pmap = Object.fromEntries((bundle.places.places || []).map(p => [p.id, p]));
  const rels = bundle.places.place_relations || [];

  function parentOf(pid, htype = "settlement", yr = null) {
    const r = rels.find(x =>
      x.child === pid &&
      (x.relation_type || "part_of") === "part_of" &&
      (x.hierarchy_type || "settlement") === htype &&
      (yr == null || ((x.valid_from == null || yr >= x.valid_from) && (x.valid_to == null || yr <= x.valid_to)))
    );
    return r ? r.parent : null;
  }

  function rollupPlace(pid) {
    const p = pmap[pid];
    if (!p) return pid;
    if (p.place_type === "bydel") {
      const par = parentOf(pid, "settlement");
      if (par && pmap[par]) return par;
    }
    return pid;
  }

  function sjokOf(pid) {
    let cur = pid;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      if (pmap[cur]?.place_type === "sjok") return cur;
      const r = parentOf(cur, "register_cluster");
      if (r) { cur = r; continue; }
      cur = parentOf(cur, "settlement");
    }
    return null;
  }

  // Indexera entries + subrows per år
  const entryById = {};
  const yearByEntry = {};
  const subsByParent = {};
  const colMapByYear = {}; // year -> { colKey -> colDef }

  for (const yr of years) {
    const reg = bundle.registers[String(yr)];
    const cmap = Object.fromEntries(reg.columns.map(c => [c.key, c]));
    for (const pg of reg.pages) {
      if (pg.columns) {
        for (const c of pg.columns) cmap[c.key] = c;
      }
    }
    colMapByYear[yr] = cmap;
    for (const e of reg.entries) {
      entryById[e.id] = e;
      yearByEntry[e.id] = yr;
      if (e.parent) {
        (subsByParent[e.parent] ||= []).push(e);
      }
    }
  }

  // Indexera links och tenures per FarmUnit
  const linkByEntry = {};
  for (const lk of bundle.farm_units.entry_farm_links || []) {
    linkByEntry[lk.entry_id] = lk;
  }

  // Separera inline-underrader (kvar i värdgården) från utbrutna underrader (egen FarmUnit-länk)
  const inlineSubsByParent = {};
  const detachedSubsByParent = {};
  for (const [parentId, slist] of Object.entries(subsByParent)) {
    for (const s of slist) {
      if (linkByEntry[s.id]) {
        (detachedSubsByParent[parentId] ||= []).push({ sub: s, link: linkByEntry[s.id] });
      } else {
        (inlineSubsByParent[parentId] ||= []).push(s);
      }
    }
  }

  const unitYearEntry = {}; // uid -> { yr -> { entry, subs, detachedSubs, link } }
  for (const lk of bundle.farm_units.entry_farm_links || []) {
    const e = entryById[lk.entry_id];
    if (!e) continue;
    const yr = yearByEntry[lk.entry_id];
    (unitYearEntry[lk.farm_unit] ||= {})[yr] = {
      entry: e,
      subs: inlineSubsByParent[e.id] || [],
      detachedSubs: detachedSubsByParent[e.id] || [],
      link: lk,
    };
  }

  const tenuresByUnit = {};
  for (const t of bundle.farm_units.tenures || []) {
    (tenuresByUnit[t.farm_unit] ||= []).push(t);
  }
  for (const list of Object.values(tenuresByUnit)) {
    list.sort((a, b) => a.year_from - b.year_from);
  }

  const corrById = Object.fromEntries((bundle.corrections.editorial_corrections || []).map(c => [c.id, c]));
  const regimes = bundle.fiscal_regimes.fiscal_regimes || [];
  const regimeStartByYear = {};
  for (const r of regimes) {
    if (r.year_from != null) regimeStartByYear[r.year_from] = r;
  }

  // Räkna osäkra länkar
  const uncertainUnits = new Set();
  let uncertainCount = 0;
  for (const lk of bundle.farm_units.entry_farm_links || []) {
    if (lk.status === "uncertain") {
      uncertainUnits.add(lk.farm_unit);
      uncertainCount++;
    }
  }

  // Indexera personer (Lager 2 person-Gantt inom varje hushåll)
  const personsList = (bundle.persons && bundle.persons.persons) || [];
  const personsByUnit = {};
  const personById = {};
  for (const p of personsList) {
    personById[p.id] = p;
    (personsByUnit[p.farm_unit] ||= []).push(p);
  }
  const hasPersons = personsList.length > 0;
  const hasBirthYears = personsList.some(p => p.birth_year != null);

  return {
    years, pmap, parentOf, rollupPlace, sjokOf,
    entryById, yearByEntry, subsByParent, inlineSubsByParent, detachedSubsByParent, colMapByYear,
    linkByEntry, unitYearEntry, tenuresByUnit, corrById,
    regimes, regimeStartByYear, uncertainUnits, uncertainCount,
    personsByUnit, personById, hasPersons, hasBirthYears,
  };
}

function effPlace(u) {
  return st.placeMode === "rollup" ? IDX.rollupPlace(u.canonical_place) : u.canonical_place;
}

function activeValues(entry) {
  if (!entry) return {};
  if (st.critMode === "corr" && entry.corrected_values) return entry.corrected_values;
  return entry.values || {};
}

function colRole(cmap, key) {
  return cmap[key]?.role || "taxed";
}

function conceptCounts(entry, subs, yr) {
  const cmap = IDX.colMapByYear[yr] || {};
  const out = {};
  for (const row of [entry, ...(subs || [])]) {
    const vals = activeValues(row);
    for (const [k, v] of Object.entries(vals)) {
      if (colRole(cmap, k) !== "taxed") continue;
      const n = parseNum(v);
      if (!n) continue;
      const concept = cmap[k]?.canonical_concept || "other";
      out[concept] = (out[concept] || 0) + n;
    }
  }
  return out;
}

function exemptCount(entry, subs, yr) {
  const cmap = IDX.colMapByYear[yr] || {};
  let sum = 0;
  for (const row of [entry, ...(subs || [])]) {
    const vals = activeValues(row);
    for (const [k, v] of Object.entries(vals)) {
      if (colRole(cmap, k) === "exempt") sum += parseNum(v);
    }
  }
  return sum;
}

function sumCounts(obj) {
  return Object.values(obj).reduce((a, b) => a + b, 0);
}

function fmtCounts(obj) {
  return CONCEPT_ORDER.filter(k => obj[k]).map(k => `${fmtNum(obj[k])} ${CONCEPT_SHORT[k] || k}`).join(" ");
}

function diffConcepts(prevRec, curRec, yrPrev, yrCur) {
  if (!prevRec && curRec) return ["Ny"];
  if (!prevRec || !curRec) return [];
  const a = conceptCounts(prevRec.entry, prevRec.subs, yrPrev);
  const b = conceptCounts(curRec.entry, curRec.subs, yrCur);
  // Jämför enbart totalen om ena året är klumpår (other)
  if (a.other || b.other) {
    const dn = sumCounts(b) - sumCounts(a);
    return dn ? [`${dn > 0 ? "+" : ""}${fmtNum(dn)} pers`] : [];
  }
  const out = [];
  for (const k of CONCEPT_ORDER) {
    const dn = (b[k] || 0) - (a[k] || 0);
    if (dn) out.push(`${dn > 0 ? "+" : ""}${fmtNum(dn)} ${CONCEPT_SHORT[k] || k}`);
  }
  return out;
}

function expandBirthYears(text, yr) {
  if (!text || yr < 1800) return text;
  const yyCut = yr % 100;
  let out = String(text).replace(/\bf\.?\s*(\d{2,4})\b/g, (m, digits) => {
    if (digits.length === 4) return `f. ${digits}`;
    if (digits.length === 2) {
      const n = Number(digits);
      const full = n > yyCut ? 1700 + n : 1800 + n;
      return `f. ${full}`;
    }
    return m;
  });
  if (yr >= 1827) {
    out = out.replace(/(?<![/\d])(\d{2})(?![/\d]|\s*(?:Rdr?|Rd\.?|kan))/gi, (m, digits) => {
      const n = Number(digits);
      const full = n > yyCut ? 1700 + n : 1800 + n;
      return `f. ${full}`;
    });
  }
  return out;
}

function hasRichPersons(uid) {
  const list = IDX.personsByUnit[uid] || [];
  // Rak gård = bara husbönder utan bipersoner eller rollskiften -> person-Gantt == gårds-Gantt
  return list.some(p => (p.mentions || []).some(m => m.role !== "husbonde"));
}

function isUnitPersonsOpen(uid) {
  if (!IDX.hasPersons || !hasRichPersons(uid)) return false;
  return st.personMode === "expanded" ? !st.closedPersons.has(uid) : st.openPersons.has(uid);
}

function sortFarmPersonBlocks(list, mode) {
  const firstYr = p => p.mentions?.[0]?.year ?? 9999;
  const isEverHb = p => (p.mentions || []).some(m => m.role === "husbonde") ? 0 : 1;
  const cmp = (a, b) => {
    const ba = a.birth_year ?? 9999;
    const bb = b.birth_year ?? 9999;
    return ba - bb || firstYr(a) - firstYr(b) || isEverHb(a) - isEverHb(b)
      || (a.display_name || "").localeCompare(b.display_name || "", "sv");
  };
  if (mode === "birth_strict") {
    return [...list].sort(cmp).map(p => [{ p, isPartner: false }]);
  }
  const idSet = new Set(list.map(p => p.id));
  const partnersOf = {};
  const anchors = [];
  for (const p of list) {
    if (p.partner_of && idSet.has(p.partner_of)) {
      (partnersOf[p.partner_of] ||= []).push(p);
    } else {
      anchors.push(p);
    }
  }
  anchors.sort(cmp);
  const blocks = [];
  const placed = new Set();
  for (const a of anchors) {
    if (placed.has(a.id)) continue;
    placed.add(a.id);
    const blk = [{ p: a, isPartner: false }];
    const pts = (partnersOf[a.id] || []).sort(cmp);
    for (const pt of pts) {
      if (placed.has(pt.id)) continue;
      placed.add(pt.id);
      blk.push({ p: pt, isPartner: true });
    }
    blocks.push(blk);
  }
  for (const p of [...list].sort(cmp)) {
    if (!placed.has(p.id)) blocks.push([{ p, isPartner: false }]);
  }
  return blocks;
}

function packPersonLanes(list, years, mode) {
  const yIdx = Object.fromEntries(years.map((y, idx) => [y, idx]));
  const blocks = sortFarmPersonBlocks(list, mode);

  const decorate = ({ p, isPartner }) => {
    const mByYr = Object.fromEntries((p.mentions || []).map(m => [m.year, m]));
    const idxs = (p.mentions || []).map(m => yIdx[m.year]).filter(x => x !== undefined).sort((a, b) => a - b);
    if (!idxs.length) return null;
    return {
      p, isPartner, mByYr,
      startIdx: idxs[0],
      endIdx: idxs[idxs.length - 1],
    };
  };

  const lanes = [];
  const laneFree = (lIdx, s, e) => {
    if (lIdx >= lanes.length) return true;
    return lanes[lIdx].every(it => e < it.startIdx || s > it.endIdx);
  };

  for (const rawBlk of blocks) {
    const items = rawBlk.map(decorate).filter(Boolean);
    if (!items.length) continue;
    const k = items.length;
    let target = 0;
    while (true) {
      let ok = true;
      for (let off = 0; off < k; off++) {
        if (!laneFree(target + off, items[off].startIdx, items[off].endIdx)) {
          ok = false;
          break;
        }
      }
      if (ok) break;
      target++;
    }
    while (lanes.length < target + k) lanes.push([]);
    for (let off = 0; off < k; off++) {
      lanes[target + off].push(items[off]);
    }
  }
  for (const ln of lanes) ln.sort((a, b) => a.startIdx - b.startIdx);
  return lanes;
}

function headColumnInfo(rec, y, roleLabel) {
  if (!rec) return { label: null, deductKey: null, kind: "none" };
  const e = rec.entry;
  const cc = conceptCounts(e, [], y);
  const vals = activeValues(e);
  const keysWithVal = Object.keys(cc).filter(k => cc[k] > 0);

  // Utbruten underrad med egna siffror (t.ex. inbrukare 2 inh, piga 1 p)
  if (e.parent) {
    const tot = sumCounts(cc);
    return tot > 0
      ? { label: fmtCounts(cc), deductKey: "__ALL__", kind: "norm" }
      : { label: "fri", deductKey: null, kind: "none" };
  }

  // Klumpsumma (t.ex. 1642–1643 eller 1652 Prästgården 10 tot)
  if (keysWithVal.length === 1 && keysWithVal[0] === "other") {
    const v = cc.other;
    return { label: v === 1 ? "1 tot" : `i ${fmtNum(v)} tot`, deductKey: "other", kind: "norm" };
  }

  // Änka / kvinnlig brukare
  if (roleLabel === "änka/hb") {
    if ((cc.hustru || 0) >= 1) return { label: "1 h", deductKey: "hustru", kind: "norm" };
    if ((cc.bonde || 0) >= 1) return { label: "1 b", deductKey: "bonde", kind: "norm" };
    if (y >= 1800 && (parseNum(vals.bef_q) > 0 || parseNum(vals.befr_q) > 0)) return { label: "befr", deductKey: null, kind: "befr" };
    return { label: "ej i h", deductKey: null, kind: "none" };
  }

  // Piga som husbonde
  if (roleLabel === "piga/hb") {
    if ((cc.piga || 0) >= 1) return { label: "1 p", deductKey: "piga", kind: "norm" };
    if ((cc.dotter || 0) >= 1) return { label: "1 d", deductKey: "dotter", kind: "norm" };
    if ((cc.hustru || 0) >= 1) return { label: "1 h", deductKey: "hustru", kind: "norm" };
    if (y >= 1800 && (parseNum(vals.bef_q) > 0 || parseNum(vals.befr_q) > 0)) return { label: "befr", deductKey: null, kind: "befr" };
    return { label: "ej i kol.", deductKey: null, kind: "none" };
  }

  // Manlig husbonde / soldat
  if ((cc.bonde || 0) >= 1) return { label: "1 b", deductKey: "bonde", kind: "norm" };
  if (roleLabel === "sold./hb" && (cc.knekt || 0) >= 1) return { label: "1 kn", deductKey: "knekt", kind: "norm" };
  if (roleLabel === "sold./hb" && y >= 1800 && parseNum(vals.gem) > 0) return { label: "befr (sold.)", deductKey: null, kind: "befr" };
  if (/\b(son|måg|mågh)\b/i.test(e.raw_name || "") && (cc.son || 0) >= 1) {
    return { label: "1 s", deductKey: "son", kind: "norm" };
  }
  if (y >= 1800 && (parseNum(vals.bef_m) > 0 || parseNum(vals.befr_m) > 0)) return { label: "befr", deductKey: null, kind: "befr" };
  return { label: "ej i b", deductKey: null, kind: "none" };
}

function mentionColumnTag(m, rec, y) {
  if (!rec) return null;
  if (m.role === "husbonde") {
    const info = headColumnInfo(rec, y, m.role_label);
    return info.label ? { label: info.label, kind: info.kind } : null;
  }
  if (m.status === "inferred") {
    return { label: "1 h", kind: "norm" };
  }
  if (y < 1800) {
    const subE = IDX.entryById[m.entry_id];
    if (!subE) return null;
    const scc = conceptCounts(subE, [], y);
    if (sumCounts(scc) > 0) return { label: fmtCounts(scc), kind: "norm" };
    return { label: "fri", kind: "none" };
  }
  // 1800-tal: bara källsäkra kolumner (befriade och husbondens hustru i c2)
  if (m.role === "befriad") return { label: "befr", kind: "befr" };
  if (m.role === "hustru" && m.role_label === "hustru" && parseNum(activeValues(rec.entry).c2) > 0) {
    return { label: "1 h", kind: "norm" };
  }
  return null;
}

function anonItemsForYear(rec, y, uPersons) {
  if (!rec) return [];
  const e = rec.entry;
  const vals = activeValues(e);
  if (y >= 1800) {
    const items = [];
    const allRows = [e, ...(rec.subs || [])];
    const um = allRows.reduce((s, r) => s + parseNum(activeValues(r).und_m), 0);
    const uq = allRows.reduce((s, r) => s + parseNum(activeValues(r).und_q), 0);
    const namedUnder = uPersons.reduce(
      (n, p) => n + (p.mentions || []).filter(m => m.year === y && m.role_label === "underår.").length,
      0
    );
    if ((um + uq) > namedUnder) {
      if (namedUnder === 0) {
        const parts = [];
        if (um) parts.push(`${fmtNum(um)} m`);
        if (uq) parts.push(`${fmtNum(uq)} k`);
        items.push(`${parts.join(", ")} underår.`);
      } else {
        items.push(`${fmtNum((um + uq) - namedUnder)} ej namng. underår.`);
      }
    }
    if (parseNum(vals.c1) > 0 && parseNum(vals.c2) > 0) {
      const hasWife = uPersons.some(p => (p.mentions || []).some(m => m.year === y && m.role === "hustru"));
      if (!hasWife) items.push(`${fmtNum(parseNum(vals.c2))} h`);
    }
    return items;
  }
  // 1600-tal: dra ENDAST bort den kolumn som husbonden bevisligen står i (aldrig felaktigt hustru när b är tom!)
  const headMention = uPersons
    .flatMap(p => p.mentions || [])
    .find(m => m.year === y && m.role === "husbonde");
  const info = headColumnInfo(rec, y, headMention?.role_label || "hb");
  if (info.deductKey === "__ALL__") return [];

  const cc = { ...conceptCounts(e, [], y) };
  if (info.deductKey && (cc[info.deductKey] || 0) >= 1) {
    cc[info.deductKey] -= 1;
  }
  const items = [];
  for (const k of CONCEPT_ORDER) {
    const v = cc[k] || 0;
    if (v <= 0) continue;
    items.push(k === "other" ? `${fmtNum(v)} övr.` : `${fmtNum(v)} ${CONCEPT_SHORT[k] || k}`);
  }
  return items;
}

function renderPersonRows(u, years, uym, lanes, fidCellHtml) {
  const uPersons = IDX.personsByUnit[u.id] || [];
  if (!lanes.length) return "";

  const anonByYear = years.map(y => anonItemsForYear(uym[y], y, uPersons));
  const hasAnon = anonByYear.some(arr => arr.length > 0);
  const n = years.length;
  let h = "";

  lanes.forEach((lane, lIdx) => {
    const startMap = Object.fromEntries(lane.map(it => [it.startIdx, it]));

    // Rad A: Kant-i-kant personbalk (ersätter toppbalken — ingen dubbel rubrik!)
    h += `<tr class="pl-hdr">`;
    if (lIdx === 0) h += fidCellHtml;
    let i = 0;
    while (i < n) {
      const it = startMap[i];
      if (!it) {
        h += `<td class="py-empty" rowspan="2">·</td>`;
        i++;
        continue;
      }
      const p = it.p;
      const span = it.endIdx - it.startIdx + 1;
      const everHb = (p.mentions || []).some(m => m.role === "husbonde");
      const isSelP = st.sel && st.sel.pid === p.id;
      const birthHtml = p.birth_year != null ? `<span class="pl-meta">f. ${p.birth_year}</span>` : "";
      const sumHtml = p.role_summary ? `<span class="pl-meta">· ${esc(p.role_summary)}</span>` : "";
      const varWarn = (p.birth_year_variants || []).length > 1
        ? `<span class="b bu" title="Avvikande födelseår i källan: ${esc(p.birth_year_variants.join(', '))}">⚠ ${esc(p.birth_year_variants.join('/'))}</span>`
        : "";
      const tipLines = (p.mentions || []).map(m => `${m.year}: ${m.role_label} — ${m.raw_text}`);

      h += `<td class="ph-flush${everHb ? " ever-hb" : ""}${isSelP ? " sel" : ""}" colspan="${span}" onclick="selPerson('${u.id}', '${p.id}', ${years[it.startIdx]})" title="${esc(tipLines.join('\n'))}">
        <span class="sticky-bar-lbl">
          ${it.isPartner ? '<span class="pl-par">↳</span>' : ""}<span>${esc(p.display_name)}</span>${birthHtml}${sumHtml}${varWarn}
        </span>
      </td>`;
      i += span;
    }
    h += `</tr>`;

    // Rad B: Kant-i-kant årsrutor med källtext + tydlig hb-etikett + säker kolumn-tagg
    h += `<tr class="pl-yrs">`;
    for (let yi = 0; yi < n; yi++) {
      const it = lane.find(x => yi >= x.startIdx && yi <= x.endIdx);
      if (!it) continue; // täcks av py-empty rowspan="2" i Rad A
      const p = it.p;
      const y = years[yi];
      const m = it.mByYr[y];
      if (!m) {
        h += `<td class="py-gap" title="Ej nämnd ${y}">·</td>`;
        continue;
      }
      const isHb = m.role === "husbonde";
      const isInf = m.status === "inferred";
      const isSelCell = st.sel && st.sel.pid === p.id && st.sel.year === y;
      const tagCls = isHb ? "ptag-hb" : `ptag-${m.role}`;
      const rawTxt = isInf ? "ej i anteckn. (1 h i kol.)" : expandBirthYears(m.raw_text, y);
      const colTag = mentionColumnTag(m, uym[y], y);
      const colHtml = colTag
        ? `<span class="pcol${colTag.kind === "none" ? " pcol-none" : (colTag.kind === "befr" ? " pcol-befr" : "")}" title="Kolumn i mantalslängden">${esc(colTag.label)}</span>`
        : "";
      const tdCls = [
        "py-flush",
        isHb ? "is-hb" : "",
        isInf ? "inferred" : "",
        isSelCell ? "sel" : "",
      ].filter(Boolean).join(" ");

      h += `<td class="${tdCls}" onclick="selPerson('${u.id}', '${p.id}', ${y})" title="${esc(`${y}: ${m.role_label} — ${m.raw_text}`)}">
        <div class="pl-top"><span class="ptag ${tagCls}">${esc(m.role_label)}</span>${colHtml}</div>
        <div class="pl-raw">${esc(rawTxt)}</div>
      </td>`;
    }
    h += `</tr>`;
  });

  // Alt C fotrad: sammanslagen Ej namngivna + Summa / diff / not
  h += `<tr class="pftr farm-end"><td class="sticky-col pftr-lbl">${hasAnon ? "Ej namng. / Summa" : "Summa"}</td>`;
  for (let j = 0; j < n; j++) {
    const y = years[j];
    const rec = uym[y];
    if (!rec) {
      h += `<td class="pftr-empty">—</td>`;
      continue;
    }
    const e = rec.entry;
    const lk = rec.link;
    const pY = j > 0 ? years[j - 1] : null;
    const pRec = pY ? uym[pY] : null;
    const df = pY ? diffConcepts(pRec, rec, pY, y) : [];
    const ccAll = conceptCounts(e, rec.subs, y);
    const ccMain = conceptCounts(e, [], y);
    const totAll = sumCounts(ccAll);
    const totMain = sumCounts(ccMain);
    const exAll = exemptCount(e, rec.subs, y);
    const hasValSubs = rec.subs.some(s => sumCounts(conceptCounts(s, [], y)) > 0);
    const hasCorr = (e.applied_corrections || []).length > 0;
    const isSel = st.sel && st.sel.uid === u.id && st.sel.year === y && !st.sel.pid;
    const isUnc = lk.status === "uncertain";
    const isProp = lk.status === "proposed";

    let fCls = "pftr-cell";
    if (isSel) fCls += " sel";
    else if (isUnc) fCls += " unc";
    else if (hasCorr) fCls += " corr";

    const hostEntry = e.parent ? IDX.entryById[e.parent] : null;
    const hostTag = hostEntry
      ? `<div class="host-tag" title="Underrad i källan under ${esc(hostEntry.raw_name)}">${esc(e.raw_relation || "underhushåll")} hos ${esc(hostEntry.raw_name)}</div>`
      : "";
    const detachedHtml = (rec.detachedSubs || []).map(({ sub, link }) => {
      const targetU = (BUNDLE.farm_units.farm_units || []).find(x => x.id === link.farm_unit);
      const tName = IDX.tenuresByUnit[link.farm_unit]?.[0]?.display_name || (targetU ? unitTitle(targetU) : link.farm_unit);
      return `<div class="sub-ref" onclick="event.stopPropagation(); selCell('${link.farm_unit}', ${y})">↗ ${esc(sub.raw_relation)}: ${esc(tName)}</div>`;
    }).join("");
    const totBadge = hasValSubs && totMain > 0
      ? `${fmtNum(totMain)}+${fmtNum(totAll - totMain)} p`
      : `${fmtNum(totAll)} p`;

    const anonItems = anonByYear[j];
    const anonHtml = anonItems.length
      ? `<div class="pftr-anon">${anonItems.map(txt => `<span class="ptag-anon">${esc(txt)}</span>`).join("")}</div>`
      : "";

    h += `<td class="${fCls}" onclick="selCell('${u.id}', ${y})" title="Klicka för att öppna hushållet ${y} i Inspektorn">
      ${hostTag}
      ${anonHtml}
      <div class="pftr-tot">
        <span class="b bs">${totBadge}</span>
        ${exAll ? `<span class="b bo" title="Befriade personer (indelta, överåriga, underåriga)">+${fmtNum(exAll)} befr</span>` : ""}
        ${isUnc ? `<span class="b bu" title="${esc(lk.rationale || "")}">? ${Math.round(lk.confidence * 100)}%</span>` : ""}
        ${isProp ? `<span class="b bp" title="Föreslagen länk (ej manuellt godkänd)">föresl.</span>` : ""}
        ${df.length && st.hiChg ? `<span class="b ${(!pRec && pY) ? "bn" : "bd"}">${esc(df.join(", "))}</span>` : ""}
        ${hasCorr ? `<span class="b bc">${st.critMode === "corr" ? "L2-korr." : "Skrivfel"}</span>` : ""}
        ${e.marginal_note ? `<span class="b bo" title="${esc(e.marginal_note)}">not</span>` : ""}
      </div>
      ${detachedHtml}
    </td>`;
  }
  h += `</tr>`;
  return h;
}

function unitTitle(u) {
  return u.farm_name || u.slot_label || u.id;
}

function filteredUnits() {
  const q = st.search.trim().toLowerCase();
  const list = (BUNDLE.farm_units.farm_units || []).filter(u => {
    const ep = effPlace(u);
    if (st.sjokFilter !== "ALL") {
      const sj = IDX.sjokOf(u.canonical_place);
      if (st.sjokFilter === "__STAND__") {
        if (IDX.pmap[u.canonical_place]?.place_type !== "stand") return false;
      } else if (sj !== st.sjokFilter) {
        return false;
      }
    }
    if (st.placeFilter !== "ALL" && ep !== st.placeFilter) return false;
    if (st.onlyUncertain && !IDX.uncertainUnits.has(u.id)) return false;
    if (!q) return true;

    const uym = IDX.unitYearEntry[u.id] || {};
    const parts = [
      u.id, u.farm_name || "", u.slot_label || "", u.notes || "",
      IDX.pmap[u.canonical_place]?.canonical_name || "",
      IDX.pmap[ep]?.canonical_name || "",
    ];
    for (const rec of Object.values(uym)) {
      parts.push(rec.entry.raw_name || "", rec.entry.marginal_note || "", rec.link.rationale || "");
      for (const s of rec.subs) parts.push(s.raw_name || "", s.raw_relation || "");
    }
    for (const pp of IDX.personsByUnit[u.id] || []) {
      parts.push(pp.display_name || "", pp.birth_year != null ? String(pp.birth_year) : "", ...(pp.birth_year_variants || []));
    }
    return parts.join(" ").toLowerCase().includes(q);
  });

  if (st.sortMode === "name") {
    list.sort((a, b) => unitTitle(a).localeCompare(unitTitle(b), "sv"));
  } else if (st.sortMode.startsWith("year:")) {
    const refYr = Number(st.sortMode.slice(5));
    list.sort((a, b) => {
      const sa = IDX.unitYearEntry[a.id]?.[refYr]?.entry.global_seq ?? 999999;
      const sb = IDX.unitYearEntry[b.id]?.[refYr]?.entry.global_seq ?? 999999;
      return sa - sb || a.id.localeCompare(b.id);
    });
  }
  return list;
}

function populateFilters() {
  const units = BUNDLE.farm_units.farm_units || [];
  // Sjok
  const sjSel = document.getElementById("sjokFilter");
  const sjoks = (BUNDLE.places.places || []).filter(p => p.place_type === "sjok");
  sjSel.innerHTML = `<option value="ALL">Alla sjok (${sjoks.length})</option>` +
    `<option value="__STAND__">Ståndspersoner</option>` +
    sjoks.map(s => `<option value="${s.id}">${esc(s.canonical_name)}</option>`).join("");
  sjSel.value = st.sjokFilter;

  // Byar
  const pSel = document.getElementById("placeFilter");
  const seen = [];
  for (const u of units) {
    if (st.sjokFilter !== "ALL") {
      if (st.sjokFilter === "__STAND__") {
        if (IDX.pmap[u.canonical_place]?.place_type !== "stand") continue;
      } else if (IDX.sjokOf(u.canonical_place) !== st.sjokFilter) {
        continue;
      }
    }
    const ep = effPlace(u);
    if (!seen.includes(ep)) seen.push(ep);
  }
  pSel.innerHTML = `<option value="ALL">Alla byar (${seen.length})</option>` +
    seen.map(pid => `<option value="${pid}">${esc(IDX.pmap[pid]?.canonical_name || pid)}</option>`).join("");
  if (!seen.includes(st.placeFilter)) st.placeFilter = "ALL";
  pSel.value = st.placeFilter;

  // Sortering
  const sSel = document.getElementById("sortMode");
  sSel.innerHTML = `<option value="unit_id">Ordning: Enhets-ID</option>` +
    `<option value="name">Ordning: Namn A–Ö</option>` +
    IDX.years.map(y => `<option value="year:${y}">Ordning: Källa ${y}</option>`).join("");
  sSel.value = st.sortMode;

  document.getElementById("uncCount").textContent = `(${IDX.uncertainCount})`;
}

/* ==================== VY 1: TIDSLINJE (GANTT) ==================== */
function renderTimeline() {
  const years = IDX.years;
  const list = filteredUnits();
  const groups = [];
  const gmap = {};
  for (const u of list) {
    const pid = effPlace(u);
    if (!gmap[pid]) {
      gmap[pid] = { id: pid, p: IDX.pmap[pid] || { canonical_name: pid }, units: [] };
      groups.push(gmap[pid]);
    }
    gmap[pid].units.push(u);
  }

  let h = `<div class="legend">
    <span><span class="sw" style="background:var(--gantt);border-color:#52525b"></span>Lager 2: Brukarbana</span>
    <span><span class="sw" style="background:var(--warn);border-color:#ca8a04"></span>Ändring mot föreg. år</span>
    <span><span class="sw" style="background:var(--new);border-color:#16a34a"></span>Ny enhet</span>
    <span><span class="sw" style="background:var(--corr);border-color:#9333ea"></span>Lager 2-rättelse</span>
    <span><span class="sw" style="background:var(--unc);border-color:var(--unc-bdr)"></span>Osäker länk [?]</span>
    <span style="margin-left:auto">Visar <strong>${list.length}</strong> gårdar i <strong>${groups.length}</strong> byar · Klicka valfri ruta för Inspector &amp; redigering</span>
  </div>`;

  if (!list.length) {
    return h + `<div class="loading">Inga gårdar matchar nuvarande filter.</div>`;
  }

  h += `<table class="sheet"><thead><tr><th class="sticky-col">Gård / Enhet</th>`;
  for (const y of years) {
    const reg = BUNDLE.registers[String(y)];
    const checks = st.critMode === "corr" ? reg.checks_corrected : reg.checks_raw;
    const pchk = checks.find(c => c.label.includes("parish totalt")) || checks[checks.length - 1];
    const mtlTxt = pchk ? `${fmtNum(pchk.computed)} pers` : `${reg.entries.length} rader`;
    const rg = IDX.regimeStartByYear[y];
    h += `<th class="${rg ? "regime-start" : ""}">${y}
      <span class="ym">${reg.pages.length} s. · ${mtlTxt}</span>
      ${rg ? `<span class="yreg" title="${esc(rg.description || "")}">${esc(rg.label.split("(")[0].trim())}</span>` : ""}
    </th>`;
  }
  h += `</tr></thead><tbody>`;

  for (const g of groups) {
    const col = st.collapsed.has(g.id);
    const parentId = IDX.parentOf(g.id, "settlement");
    const isSubPlace = g.p.place_type === "bydel" && parentId && IDX.pmap[parentId];
    const uncInGroup = g.units.filter(u => IDX.uncertainUnits.has(u.id)).length;
    h += `<tr class="vhdr" onclick="toggleVil('${g.id}')"><td colspan="${years.length + 1}" class="sticky-vhdr">
      ${col ? "▸" : "▾"} ${esc(g.p.canonical_name)}
      <span class="vc">${g.units.length} gårdar</span>
      ${isSubPlace ? `<span class="b bb" style="margin-left:6px">del av ${esc(IDX.pmap[parentId].canonical_name)}</span>` : ""}
      ${uncInGroup ? `<span class="b bu" style="margin-left:6px">${uncInGroup} osäkra [?]</span>` : ""}
    </td></tr>`;
    if (col) continue;

    for (const u of g.units) {
      const uym = IDX.unitYearEntry[u.id] || {};
      const tens = IDX.tenuresByUnit[u.id] || [];
      const uPlaceName = IDX.pmap[u.canonical_place]?.canonical_name || u.canonical_place;
      const hasUnc = IDX.uncertainUnits.has(u.id);

      // Gårdens vänsterkolumn + personspår (bara för rika gårdar; raka gårdar stannar i lugn 2-radig gårdsrad!)
      const uPersons = IDX.personsByUnit[u.id] || [];
      const isRich = hasRichPersons(u.id);
      const pOpenReq = isRich && isUnitPersonsOpen(u.id);
      const lanes = pOpenReq ? packPersonLanes(uPersons, years, st.personSort) : [];
      const pOpen = pOpenReq && lanes.length > 0;
      const pBtn = isRich
        ? `<div><button class="ptog${pOpen ? " open" : ""}" onclick="event.stopPropagation(); toggleUnitPersons('${u.id}')">${pOpen ? "▾" : "▸"} ${uPersons.length} pers</button></div>`
        : "";

      if (pOpen) {
        // 1 + 2: Personspåren ERSÄTTER toppbalken direkt (kant-i-kant, ingen dubbel rubrik!)
        const fidCellHtml = `<td class="sticky-col fid fid-open" rowspan="${lanes.length * 2}" onclick="selUnit('${u.id}')">
          <div class="ft">${esc(unitTitle(u))} ${hasUnc ? '<span class="b bu">[?]</span>' : ""}</div>
          <div class="fs">${esc(u.id)} · ${esc(uPlaceName)}</div>
          ${u.notes ? `<div class="fs" style="color:#475569">${esc(u.notes.slice(0, 48))}</div>` : ""}
          ${pBtn}
        </td>`;
        h += renderPersonRows(u, years, uym, lanes, fidCellHtml);
        continue;
      }

      // Rak gård (3a) eller ihopfälld rik gård: lugn klassisk 2-radig gårdsrad
      h += `<tr><td class="sticky-col fid" rowspan="2" onclick="selUnit('${u.id}')">
        <div class="ft">${esc(unitTitle(u))} ${hasUnc ? '<span class="b bu">[?]</span>' : ""}</div>
        <div class="fs">${esc(u.id)} · ${esc(uPlaceName)}</div>
        ${u.notes ? `<div class="fs" style="color:#475569">${esc(u.notes.slice(0, 48))}</div>` : ""}
        ${pBtn}
      </td>`;

      let i = 0;
      while (i < years.length) {
        const y = years[i];
        const t = tens.find(x => x.year_from === y);
        if (t) {
          let endIdx = i;
          while (endIdx + 1 < years.length && years[endIdx + 1] <= t.year_to) endIdx++;
          const span = endIdx - i + 1;
          const mCls = t.manual ? " manual" : "";
          const inner = span > 1
            ? `<span class="sticky-bar-lbl">${esc(t.display_name)}${t.meta_note ? `<span class="tm" style="display:inline;margin-left:4px">· ${esc(t.meta_note)}</span>` : ""}</span>`
            : `${esc(t.display_name)}${t.meta_note ? `<span class="tm">${esc(t.meta_note)}</span>` : ""}`;
          h += `<td class="tbar${mCls}" colspan="${span}" onclick="selCell('${u.id}', ${t.year_from})" title="Klicka för att visa/redigera brukarbana">${inner}</td>`;
          i += span;
        } else {
          h += `<td class="tempty"></td>`;
          i++;
        }
      }
      h += `</tr>`;

      h += `<tr class="farm-end">`;
      for (let j = 0; j < years.length; j++) {
        const y = years[j];
        const rec = uym[y];
        if (!rec) {
          h += `<td class="eempty">—</td>`;
          continue;
        }
        const e = rec.entry;
        const lk = rec.link;
        const pY = j > 0 ? years[j - 1] : null;
        const pRec = pY ? uym[pY] : null;
        const df = pY ? diffConcepts(pRec, rec, pY, y) : [];
        const ccAll = conceptCounts(e, rec.subs, y);
        const ccMain = conceptCounts(e, [], y);
        const totAll = sumCounts(ccAll);
        const totMain = sumCounts(ccMain);
        const exAll = exemptCount(e, rec.subs, y);
        const hasValSubs = rec.subs.some(s => sumCounts(conceptCounts(s, [], y)) > 0);
        const hasCorr = (e.applied_corrections || []).length > 0;
        const isSel = st.sel && st.sel.uid === u.id && st.sel.year === y;
        const isUnc = lk.status === "uncertain";
        const isProp = lk.status === "proposed";

        // 3a: Visa diskret 'ej i b' / 'ej i h' på vanliga gårdsraden när brukaren saknar siffra i sin egen kolumn (t.ex. Prästgården 1653)
        const headMention = uPersons.flatMap(p => p.mentions || []).find(m => m.year === y && m.role === "husbonde");
        const headCol = headMention ? headColumnInfo(rec, y, headMention.role_label) : null;
        const missingColBadge = (headCol && headCol.kind === "none" && headCol.label && !e.parent)
          ? `<span class="pcol pcol-none" title="Brukarens kolumn är tom i källan">${esc(headCol.label)}</span>`
          : "";

        let cls = "ec";
        if (isSel) cls += " sel";
        else if (isUnc) cls += " unc";
        else if (hasCorr) cls += " corr";
        else if (st.hiChg && !pRec && pY) cls += " isnew";
        else if (st.hiChg && df.length) cls += " chg";

        const hostEntry = e.parent ? IDX.entryById[e.parent] : null;
        const hostTag = hostEntry
          ? `<div class="host-tag" title="Underrad i källan under ${esc(hostEntry.raw_name)}">${esc(e.raw_relation || "underhushåll")} hos ${esc(hostEntry.raw_name)}</div>`
          : "";

        const subHtml = rec.subs.length
          ? `<div class="sublist">${rec.subs.map(s => {
              const scc = conceptCounts(s, [], y);
              const stot = sumCounts(scc);
              const relLow = (s.raw_relation || "").toLowerCase();
              const pillCls = /knekt|soldat|rytt/.test(relLow) ? "rel-mil"
                : (/inbruk|inhys|arm/.test(relLow) || stot > 0 ? "rel-sub"
                  : (/befriad|enkling/.test(relLow) ? "rel-ex" : "rel-fam"));
              const dispSub = expandBirthYears(s.raw_name, y);
              if (stot > 0) {
                return `<div class="sub-item sub-hh" title="${esc(s.raw_name)}"><span class="rel-pill ${pillCls}">${esc(s.raw_relation)}</span><strong>${esc(dispSub)}</strong><div class="cl">${esc(fmtCounts(scc))}</div></div>`;
              }
              return `<div class="sub-item" title="${esc(s.raw_name)}"><span class="rel-pill ${pillCls}">${esc(s.raw_relation)}</span>${esc(dispSub)}</div>`;
            }).join("")}</div>`
          : "";

        const detachedHtml = (rec.detachedSubs || []).map(({ sub, link }) => {
          const targetU = (BUNDLE.farm_units.farm_units || []).find(x => x.id === link.farm_unit);
          const tName = IDX.tenuresByUnit[link.farm_unit]?.[0]?.display_name || (targetU ? unitTitle(targetU) : link.farm_unit);
          return `<div class="sub-ref" onclick="event.stopPropagation(); selCell('${link.farm_unit}', ${y})">↗ ${esc(sub.raw_relation)}: ${esc(tName)}</div>`;
        }).join("");

        const totBadge = hasValSubs && totMain > 0
          ? `${fmtNum(totMain)}+${fmtNum(totAll - totMain)} p`
          : `${fmtNum(totAll)} p`;

        h += `<td class="${cls}" onclick="selCell('${u.id}', ${y})">
          ${hostTag}
          <div class="rn">${esc(e.raw_name)}${e.raw_birth ? `<span class="birth-tag" title="${esc(e.raw_birth)}">${esc(expandBirthYears(e.raw_birth, y))}</span>` : ""}</div>
          <div class="cl">${esc(fmtCounts(ccMain))}</div>
          ${subHtml}
          ${detachedHtml}
          <div class="badges">
            <span class="b bs">${totBadge}</span>
            ${missingColBadge}
            ${exAll ? `<span class="b bo" title="Befriade personer (indelta, överåriga, underåriga)">+${fmtNum(exAll)} befr</span>` : ""}
            ${isUnc ? `<span class="b bu" title="${esc(lk.rationale || "")}">? ${Math.round(lk.confidence * 100)}%</span>` : ""}
            ${isProp ? `<span class="b bp" title="Föreslagen länk (ej manuellt godkänd)">föresl.</span>` : ""}
            ${df.length && st.hiChg ? `<span class="b ${(!pRec && pY) ? "bn" : "bd"}">${esc(df.join(", "))}</span>` : ""}
            ${hasCorr ? `<span class="b bc">${st.critMode === "corr" ? "L2-korr." : "Skrivfel"}</span>` : ""}
            ${e.marginal_note ? `<span class="b bo" title="${esc(e.marginal_note)}">not</span>` : ""}
          </div>
        </td>`;
      }
      h += `</tr>`;
    }
  }
  return h + `</tbody></table>`;
}

/* ==================== VY 2: ÅRSBLAD (ORIGINAL-KOLUMNER) ==================== */
function renderYearSheet() {
  const y = st.year || IDX.years[0];
  const reg = BUNDLE.registers[String(y)];
  const cols = reg.columns;
  const q = st.search.trim().toLowerCase();
  const secById = Object.fromEntries(reg.sections.map(s => [s.id, s]));

  // Filtrera på sjok / by / sök / bara osäkra
  const allowedEntries = reg.entries.filter(e => {
    const pid = e.resolved_place;
    const ep = st.placeMode === "rollup" && pid ? IDX.rollupPlace(pid) : pid;
    if (st.sjokFilter !== "ALL") {
      if (st.sjokFilter === "__STAND__") {
        if (IDX.pmap[pid]?.place_type !== "stand") return false;
      } else if (IDX.sjokOf(pid) !== st.sjokFilter) return false;
    }
    if (st.placeFilter !== "ALL" && ep !== st.placeFilter) return false;
    if (st.onlyUncertain) {
      const rootId = e.parent || e.id;
      if (IDX.linkByEntry[rootId]?.status !== "uncertain") return false;
    }
    if (q) {
      const hay = `${e.id} ${e.raw_name || ""} ${e.raw_relation || ""} ${e.marginal_note || ""} ${secById[e.section]?.raw_label || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const csums = Object.fromEntries(cols.map(c => [c.key, 0]));
  let grand = 0;

  const ext = reg.external_links || {};
  const extLinksHtml = [
    ext.svar ? `<a class="ext-pill svar" href="${esc(ext.svar.url)}" target="_blank" rel="noopener" title="Öppna förstasidan hos Riksarkivet (gratis)">🔗 ${esc(ext.svar.label)} ↗</a>` : "",
    ext.ad ? `<a class="ext-pill ad" href="${esc(ext.ad.url)}" target="_blank" rel="noopener" title="Öppna förstasidan hos ArkivDigital">🔗 ${esc(ext.ad.label)} ↗</a>` : "",
  ].filter(Boolean).join("");

  const pageBarHtml = reg.pages.length
    ? `<div style="margin-bottom:8px;font-size:11.5px;color:var(--mut);display:flex;flex-wrap:wrap;gap:6px;align-items:center">
        <strong>Sidor:</strong>
        ${reg.pages.map(pg => {
          const pel = pg.external_links || {};
          const u = pel.ad?.url || pel.svar?.url;
          const tip = pel.ad ? `${pel.ad.label} (ArkivDigital)` : (pel.svar ? `${pel.svar.label} (Riksarkivet)` : "");
          return u
            ? `<a class="ext-pill" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(tip)}">s. ${esc(pg.page_ref)} ↗</a>`
            : `<span class="b bo">s. ${esc(pg.page_ref)}</span>`;
        }).join("")}
      </div>`
    : "";

  let h = `<div class="ybar">
    <div class="grp">${IDX.years.map(yr => `<button class="${yr === y ? "active" : ""}" onclick="setY(${yr})">${yr}</button>`).join("")}</div>
    <strong>${esc(reg.title_raw || `${BUNDLE.parish} ${y}`)}</strong>
    ${extLinksHtml ? `<span class="ext-links">${extLinksHtml}</span>` : ""}
    <span style="color:var(--mut);font-size:12px">${esc(reg.archive_ref || "")}</span>
  </div>${pageBarHtml}`;

  h += `<table class="dt"><thead><tr>
    <th class="num">#</th><th>Sida</th><th>Namn (källa)</th><th>Rel.</th>
    ${cols.map(c => `<th class="num" title="${esc(c.canonical_concept)}">${esc(c.raw_label)}</th>`).join("")}
    <th class="num">Summa</th><th>Gård (L2)</th><th>Anteckning</th>
  </tr></thead><tbody>`;

  let lastSec = null;
  for (const e of allowedEntries) {
    if (e.section !== lastSec) {
      lastSec = e.section;
      const s = secById[e.section];
      const pname = s?.resolved_place ? IDX.pmap[s.resolved_place]?.canonical_name : null;
      h += `<tr class="secrow"><td colspan="${cols.length + 7}">
        ${esc(s?.raw_label || "(Ståndspersoner)")}
        ${pname && pname !== s?.raw_label ? `<span style="font-weight:400;color:var(--mut);margin-left:6px">→ ${esc(pname)}</span>` : ""}
      </td></tr>`;
    }
    const vals = activeValues(e);
    let rtot = 0;
    for (const c of cols) {
      const n = parseNum(vals[c.key]);
      if ((c.role || "taxed") === "taxed") rtot += n;
      csums[c.key] += n;
    }
    grand += rtot;

    const rootId = e.parent || e.id;
    const lk = IDX.linkByEntry[rootId];
    const uid = lk?.farm_unit || "";
    const isSub = !!e.parent;
    const hasCorr = (e.applied_corrections || []).length > 0;
    const pel = e.external_links || {};
    const pageUrl = pel.ad?.url || pel.svar?.url;
    const pageTitle = pel.ad ? pel.ad.label : (pel.svar ? pel.svar.label : "");
    const pageCell = pageUrl
      ? `<a class="pg-link" href="${esc(pageUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Öppna bild: ${esc(pageTitle)}">${esc(e.page_ref)} ↗</a>`
      : esc(e.page_ref);

    h += `<tr class="${isSub ? "subrow" : "clickable"}" ${uid ? `onclick="selCell('${uid}', ${y})"` : ""}>
      <td class="num">${e.global_seq}</td>
      <td>${pageCell}</td>
      <td>${isSub ? "↳ " : ""}${esc(e.raw_name)} ${hasCorr ? '<span class="b bc">korr</span>' : ""}</td>
      <td>${esc(e.raw_relation || "")}</td>
      ${cols.map(c => `<td class="num">${esc(vals[c.key] ?? "")}</td>`).join("")}
      <td class="num"><strong>${rtot ? fmtNum(rtot) : ""}</strong></td>
      <td>${uid ? `<code>${esc(uid)}</code>` : ""} ${lk?.status === "uncertain" ? '<span class="b bu">[?]</span>' : ""}</td>
      <td style="font-size:11px;color:var(--mut)">${esc(e.marginal_note || "")}</td>
    </tr>`;
  }

  h += `</tbody><tfoot><tr>
    <td colspan="4">Summa (${allowedEntries.length} rader)</td>
    ${cols.map(c => `<td class="num">${fmtNum(csums[c.key])}</td>`).join("")}
    <td class="num">${fmtNum(grand)}</td>
    <td colspan="2">${st.critMode === "corr" ? "Lager 2 (korrigerat)" : "Lager 1 (rå källa)"}</td>
  </tr></tfoot></table>`;
  return h;
}

/* ==================== VY 3: ÖVERSIKT & KONTROLLSUMMOR ==================== */
function renderSummary() {
  const years = IDX.years;
  let chkRows = "";
  for (const y of years) {
    const reg = BUNDLE.registers[String(y)];
    const checks = st.critMode === "corr" ? reg.checks_corrected : reg.checks_raw;
    const nMain = reg.entries.filter(e => !e.parent).length;
    const nSub = reg.entries.length - nMain;
    const diffs = checks.filter(c => c.status !== "ok" && c.status !== "not_computable");
    const pTot = checks.find(c => c.label.includes("parish totalt")) || checks.find(c => c.label.includes("parish"));
    const yrLinks = (BUNDLE.farm_units.entry_farm_links || []).filter(lk => lk.entry_id.startsWith(`${y}-`));
    const nVer = yrLinks.filter(l => l.status === "verified").length;
    const nProp = yrLinks.filter(l => l.status === "proposed").length;
    const nUnc = yrLinks.filter(l => l.status === "uncertain").length;
    const ext = reg.external_links || {};
    const srcLinks = [
      ext.svar ? `<a class="pg-link" href="${esc(ext.svar.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(ext.svar.label)}">RA ↗</a>` : "",
      ext.ad ? `<a class="pg-link" style="color:#6d28d9" href="${esc(ext.ad.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(ext.ad.label)}">AD ↗</a>` : "",
    ].filter(Boolean).join(" · ");
    chkRows += `<tr class="clickable" onclick="jumpYear(${y})">
      <td><strong>${y}</strong></td>
      <td class="num">${nMain}${nSub ? ` (+${nSub})` : ""}</td>
      <td class="num"><strong>${pTot ? fmtNum(pTot.computed) : "—"}</strong></td>
      <td class="num">${pTot ? esc(pTot.written_raw) : "—"}</td>
      <td>${diffs.length === 0 ? '<span class="ok">✓ 0 avvikelser</span>' : `<span class="wrn">⚠ ${diffs.length} dokumenterade</span>`}</td>
      <td style="font-size:11.5px">
        <span class="b bv">${nVer} ver.</span>
        ${nProp ? `<span class="b bp">${nProp} försl.</span>` : ""}
        ${nUnc ? `<span class="b bu">${nUnc} osäkra</span>` : ""}
      </td>
      <td style="font-size:11.5px;white-space:nowrap">${srcLinks || "—"}</td>
    </tr>`;
  }

  // Befolkning per by över alla år
  const placeIds = [];
  for (const u of BUNDLE.farm_units.farm_units || []) {
    const ep = effPlace(u);
    if (!placeIds.includes(ep)) placeIds.push(ep);
  }
  const vg = Object.fromEntries(years.map(y => [y, 0]));
  const vRows = placeIds.map(pid => {
    const ulist = (BUNDLE.farm_units.farm_units || []).filter(u => effPlace(u) === pid);
    const vals = years.map(y => {
      let s = 0;
      for (const u of ulist) {
        const rec = IDX.unitYearEntry[u.id]?.[y];
        if (rec) s += sumCounts(conceptCounts(rec.entry, rec.subs, y));
      }
      vg[y] += s;
      return s;
    });
    return `<tr><td><strong>${esc(IDX.pmap[pid]?.canonical_name || pid)}</strong></td><td class="num">${ulist.length}</td>${vals.map(v => `<td class="num">${v ? fmtNum(v) : "–"}</td>`).join("")}</tr>`;
  }).join("");

  // Regimer
  const regHtml = IDX.regimes.map(r =>
    `<div style="margin-bottom:6px"><strong>${r.year_from}–${r.year_to || ""}: ${esc(r.label)}</strong><div style="font-size:12px;color:var(--mut)">${esc(r.description || "")}</div></div>`
  ).join("");

  return `<div class="sh">Kontrollsummor &amp; länkstatus (${st.critMode === "corr" ? "Lager 2: korrigerat" : "Lager 1: rå källa"})</div>
    <table class="dt"><thead><tr>
      <th>År</th><th class="num">Hushåll (+underr.)</th><th class="num">Beräknat</th><th class="num">Skrivet</th><th>Kontrollsummor</th><th>Lager 2-länkar</th><th>Källbilder</th>
    </tr></thead><tbody>${chkRows}</tbody></table>

    ${regHtml ? `<div class="card" style="margin-bottom:16px"><h3>Källkritiska skatteregimer (Lager 2)</h3>${regHtml}</div>` : ""}

    <div class="sh">Mantalsskrivna per by (${st.placeMode === "fine" ? "Backcastade platser" : "Moderbyar ihoprullade"})</div>
    <div style="overflow-x:auto">
      <table class="dt"><thead><tr><th>By</th><th class="num">Enheter</th>${years.map(y => `<th class="num">${y}</th>`).join("")}</tr></thead>
      <tbody>${vRows}</tbody>
      <tfoot><tr><td>Totalt ${esc(BUNDLE.parish)}</td><td class="num">${(BUNDLE.farm_units.farm_units || []).length}</td>${years.map(y => `<td class="num">${fmtNum(vg[y])}</td>`).join("")}</tr></tfoot></table>
    </div>`;
}

/* ==================== INSPECTOR (SIDOPANEL + REDIGERING) ==================== */
function renderInspector() {
  const el = document.getElementById("inspector");
  if (!st.sel) { el.classList.remove("open"); return; }

  const u = (BUNDLE.farm_units.farm_units || []).find(x => x.id === st.sel.uid);
  if (!u) { el.classList.remove("open"); return; }

  const uym = IDX.unitYearEntry[u.id] || {};
  const y = st.sel.year;
  const rec = y != null ? uym[y] : null;
  const p = IDX.pmap[u.canonical_place] || { canonical_name: u.canonical_place };
  const allPlaces = (BUNDLE.places.places || []).filter(x => ["by", "bydel", "stand"].includes(x.place_type));

  el.classList.add("open");

  let entryHtml = "";
  if (rec) {
    const e = rec.entry;
    const lk = rec.link;
    const reg = BUNDLE.registers[String(y)];
    const sec = reg.sections.find(s => s.id === e.section);
    const ccRaw = conceptCounts(e, rec.subs, y);
    const exRaw = exemptCount(e, rec.subs, y);
    const cmap = IDX.colMapByYear[y] || {};
    const rawDetail = Object.entries(e.values || {}).map(([k, v]) => `${cmap[k]?.raw_label || k}: ${v}`).join(", ") || "—";
    const corrDetail = e.corrected_values
      ? Object.entries(e.corrected_values).map(([k, v]) => `${cmap[k]?.raw_label || k}: ${v}`).join(", ")
      : null;

    // Kandidatgårdar för flytt: först samma by/sjok, sedan övriga
    const samePlaceUnits = (BUNDLE.farm_units.farm_units || []).filter(x => x.id !== u.id && (x.canonical_place === u.canonical_place || IDX.sjokOf(x.canonical_place) === IDX.sjokOf(u.canonical_place)));
    const otherUnits = (BUNDLE.farm_units.farm_units || []).filter(x => x.id !== u.id && !samePlaceUnits.includes(x));
    const optHtml = x => {
      const hasYr = !!IDX.unitYearEntry[x.id]?.[y];
      const sample = Object.values(IDX.unitYearEntry[x.id] || {})[0]?.entry.raw_name || "";
      const pnm = IDX.pmap[x.canonical_place]?.canonical_name || x.canonical_place;
      return `<option value="${x.id}" ${hasYr ? "disabled" : ""}>${esc(x.id)} · ${esc(pnm)} · ${esc(unitTitle(x))} (${esc(sample)})${hasYr ? ` [upptagen ${y}]` : ""}</option>`;
    };

    const statusBadge = lk.status === "verified" ? '<span class="b bv">verified</span>'
      : (lk.status === "proposed" ? '<span class="b bp">proposed</span>' : '<span class="b bu">uncertain</span>');
    const hostEntry = e.parent ? IDX.entryById[e.parent] : null;
    const hostLink = hostEntry ? IDX.linkByEntry[hostEntry.id] : null;

    const inlineSubsHtml = rec.subs.length
      ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--bdr);font-size:11.5px"><strong>Underrader kvar i värdcellen (${rec.subs.length}):</strong>
        ${rec.subs.map(s => {
          const hasV = Object.keys(s.values || {}).length > 0;
          const detachBtn = !BUNDLE.read_only && hasV
            ? ` <button class="btn-xs" onclick="detachSubrow('${s.id}')" title="Bryt ut som egen gårdsenhet">↗ Bryt ut</button>`
            : "";
          return `<div style="margin-top:3px">↳ <em>${esc(s.raw_relation)}</em>: ${esc(s.raw_name)} ${hasV ? `(${esc(fmtCounts(conceptCounts(s, [], y)))})` : "(skattefri/samlat)"}${detachBtn}</div>`;
        }).join("")}</div>`
      : "";

    const detachedSubsHtml = (rec.detachedSubs || []).length
      ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--bdr);font-size:11.5px"><strong>Utbrutna underhushåll (${rec.detachedSubs.length}):</strong>
        ${rec.detachedSubs.map(({ sub, link }) =>
          `<div style="margin-top:3px"><span class="sub-ref" onclick="selCell('${link.farm_unit}', ${y})">↗ ${esc(sub.raw_relation)}: ${esc(sub.raw_name)} → ${esc(link.farm_unit)}</span></div>`
        ).join("")}</div>`
      : "";

    entryHtml = `
      <div class="card">
        <h3>Lager 1 · Källtroget dokument (${y})</h3>
        <div class="kv">
          <div class="k">Rad-ID</div><div><code>${esc(e.id)}</code> (s. ${esc(e.page_ref)}, rad #${e.global_seq})</div>
          ${hostEntry ? `<div class="k">Värdrad i källa</div><div>${esc(e.raw_relation)} under ${hostLink ? `<a href="#" onclick="event.preventDefault(); selCell('${hostLink.farm_unit}', ${y})">${esc(hostEntry.raw_name)} (${esc(hostLink.farm_unit)})</a>` : esc(hostEntry.raw_name)}</div>` : ""}
          <div class="k">Sektion i källa</div><div><code>${esc(sec?.raw_label || "(Ståndspersoner)")}</code></div>
          <div class="k">Originalnamn</div><div><strong>${esc(e.raw_name)}</strong></div>
          <div class="k">Råvärden</div><div>${esc(rawDetail)} (<strong>${fmtNum(sumCounts(ccRaw))} pers${exRaw ? ` + ${fmtNum(exRaw)} befr` : ""}</strong>)</div>
          ${corrDetail ? `<div class="k">L2-korrigerat</div><div style="color:#6b21a8;font-weight:600">${esc(corrDetail)}</div>` : ""}
          ${e.marginal_note ? `<div class="k">Marginalnot</div><div>${esc(e.marginal_note)}</div>` : ""}
          ${e.proofread_note ? `<div class="k">Korrekturnot</div><div style="color:var(--mut)">${esc(e.proofread_note)}</div>` : ""}
        </div>
        ${inlineSubsHtml}
        ${detachedSubsHtml}
        <div class="ext-links" style="margin-top:8px">
          ${e.image_ref && BUNDLE.allow_images !== false ? `<a class="ext-pill" href="/api/image?ref=${encodeURIComponent(e.image_ref)}" target="_blank" rel="noopener">🖼 Lokal bild (s. ${esc(e.page_ref)}) ↗</a>` : ""}
          ${e.external_links?.svar ? `<a class="ext-pill svar" href="${esc(e.external_links.svar.url)}" target="_blank" rel="noopener">🔗 ${esc(e.external_links.svar.label)} ↗</a>` : ""}
          ${e.external_links?.ad ? `<a class="ext-pill ad" href="${esc(e.external_links.ad.url)}" target="_blank" rel="noopener">🔗 ${esc(e.external_links.ad.label)} ↗</a>` : ""}
        </div>
      </div>

      <div class="card">
        <h3>Lager 2 · Årslänk (${esc(e.id)})</h3>
        <div class="kv">
          <div class="k">Status</div><div>${statusBadge} · ${Math.round(lk.confidence * 100)}% (${esc(lk.method)})</div>
          <div class="k">Motivering</div><div style="font-size:11.5px">${esc(lk.rationale || "—")}</div>
        </div>
        ${BUNDLE.read_only ? "" : `
        <div class="btn-row">
          ${lk.status !== "verified" ? `<button class="btn btn-ok" onclick="quickStatus('${e.id}', 'verified')">✓ Godkänn länk</button>` : ""}
          ${lk.status !== "uncertain" ? `<button class="btn btn-warn" onclick="quickStatus('${e.id}', 'uncertain')">? Markera osäker</button>` : ""}
          ${hostEntry ? `<button class="btn" onclick="reattachSubrow('${e.id}')">↩ Återför till värdgård</button>` : ""}
        </div>
        <div class="field">
          <label for="moveTarget">Flytta rad ${esc(e.id)} till annan gårdsenhet</label>
          <select id="moveTarget">
            <option value="">— Välj målgård —</option>
            <option value="__NEW__">＋ Skapa ny fristående gårdsenhet</option>
            <optgroup label="Samma by / sjok">${samePlaceUnits.map(optHtml).join("")}</optgroup>
            <optgroup label="Övriga byar">${otherUnits.map(optHtml).join("")}</optgroup>
          </select>
        </div>
        <div class="field">
          <label for="moveReason">Motivering (valfri)</label>
          <input type="text" id="moveReason" value="${esc(lk.rationale || "")}">
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="moveLink('${e.id}')">Flytta &amp; godkänn</button>
        </div>`}
      </div>`;
  }

  const tens = IDX.tenuresByUnit[u.id] || [];
  const hasManualTens = tens.some(t => t.manual);
  const tenuresCardHtml = BUNDLE.read_only
    ? (tens.length ? `<div class="card"><h3>Gantt-banor (brukarperioder)</h3>${tens.map(t => `<div style="font-size:12px;margin-bottom:3px"><strong>${t.year_from}–${t.year_to}:</strong> ${esc(t.display_name)}${t.meta_note ? ` <span style="color:var(--mut)">(${esc(t.meta_note)})</span>` : ""}</div>`).join("")}</div>` : "")
    : `<div class="card">
        <h3>Gantt-banor (brukarperioder) ${hasManualTens ? '<span class="b bp">manuell</span>' : ""}</h3>
        ${tens.map((t, idx) => `
          <div class="ten-row" data-ten-idx="${idx}" data-from="${t.year_from}" data-to="${t.year_to}">
            <div class="ten-head">
              <strong>${t.year_from}–${t.year_to}</strong>
              ${idx + 1 < tens.length ? `<button class="btn-xs" onclick="mergeTenureWithNext('${u.id}', ${idx})" title="Slå ihop med nästa brukarbana (${tens[idx + 1].year_from}–${tens[idx + 1].year_to})">⇄ Slå ihop med nästa</button>` : ""}
            </div>
            <input type="text" class="ten-name" value="${esc(t.display_name)}" placeholder="Normaliserat namn (t.ex. Jon Ingvaldsson)">
            <input type="text" class="ten-note" value="${esc(t.meta_note || "")}" placeholder="Anteckning (valfri, t.ex. skrivvariant)">
          </div>`).join("")}
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveTenures('${u.id}')">Spara banor</button>
          ${hasManualTens ? `<button class="btn" onclick="resetTenures('${u.id}')">Återställ auto</button>` : ""}
        </div>
      </div>`;

  const unitYearsHtml = IDX.years.map(yr => {
    const r = uym[yr];
    const flag = r?.link.status === "uncertain" ? " [?]" : (r?.link.status === "proposed" ? " ·" : "");
    return `<div class="yr-item ${yr === y ? "cur" : ""}" onclick="selCell('${u.id}', ${yr})">
      <span><strong>${yr}:</strong> ${r ? esc(r.entry.raw_name) : "—"}</span>
      <span style="color:var(--mut)">${r ? `${fmtNum(sumCounts(conceptCounts(r.entry, r.subs, yr)))} p${flag}` : ""}</span>
    </div>`;
  }).join("");

  let personCardHtml = "";
  if (st.sel.pid && IDX.personById[st.sel.pid]) {
    const pp = IDX.personById[st.sel.pid];
    const partnerObj = pp.partner_of ? IDX.personById[pp.partner_of] : null;
    const varHtml = (pp.birth_year_variants || []).length > 1
      ? `<div class="k">Avvikande år</div><div><span class="b bu">⚠ ${esc(pp.birth_year_variants.join(", "))}</span></div>`
      : "";
    const mRows = (pp.mentions || []).map(m =>
      `<div class="yr-item ${m.year === y ? "cur" : ""}" onclick="selPerson('${u.id}', '${pp.id}', ${m.year})">
        <span><strong>${m.year}:</strong> <span class="b ${m.status === "inferred" ? "bo" : "bp"}">${esc(m.role_label)}</span> ${esc(m.raw_text)}</span>
      </div>`
    ).join("");
    personCardHtml = `<div class="card">
      <h3>Person i hushållet (Lager 2)</h3>
      <div class="kv">
        <div class="k">Namn</div><div><strong>${esc(pp.display_name)}</strong></div>
        ${pp.role_summary ? `<div class="k">Roll</div><div>${esc(pp.role_summary)}</div>` : ""}
        <div class="k">Födelseår</div><div>${pp.birth_year != null ? `f. ${pp.birth_year}` : "okänt"}</div>
        ${varHtml}
        ${partnerObj ? `<div class="k">Partner till</div><div><a href="#" onclick="event.preventDefault(); selPerson('${u.id}', '${partnerObj.id}', ${y || pp.mentions[0].year})">${esc(partnerObj.display_name)}</a></div>` : ""}
      </div>
      <div style="margin-top:6px">${mRows}</div>
    </div>`;
  }

  el.innerHTML = `
    <button class="close-btn" onclick="closeInsp()">✕</button>
    <h2>${esc(unitTitle(u))}${y ? ` · ${y}` : ""}</h2>
    <div style="font-size:12px;color:var(--mut)"><code>${esc(u.id)}</code> · ${esc(p.canonical_name)}</div>
    ${personCardHtml}
    ${entryHtml}
    ${tenuresCardHtml}
    ${BUNDLE.read_only
      ? (u.notes ? `<div class="card"><h3>Anteckning om gårdsenheten (${esc(u.id)})</h3><div style="font-size:12px;line-height:1.45">${esc(u.notes)}</div></div>` : "")
      : `<div class="card">
      <h3>Redigera gårdsenhet (${esc(u.id)})</h3>
      <div class="field"><label for="fuName">Gårdsnamn (t.ex. Skinnar, Päs)</label><input type="text" id="fuName" value="${esc(u.farm_name || "")}"></div>
      <div class="field"><label for="fuSlot">Etikett</label><input type="text" id="fuSlot" value="${esc(u.slot_label || "")}"></div>
      <div class="field"><label for="fuPlace">Kanonisk by / bydel</label>
        <select id="fuPlace">${allPlaces.map(pl => `<option value="${pl.id}" ${pl.id === u.canonical_place ? "selected" : ""}>${esc(pl.canonical_name)} (${pl.place_type})</option>`).join("")}</select>
      </div>
      <div class="field"><label for="fuNotes">Anteckning</label><textarea id="fuNotes" rows="2">${esc(u.notes || "")}</textarea></div>
      <div class="btn-row"><button class="btn btn-primary" onclick="saveFarmUnit('${u.id}')">Spara gård</button></div>
    </div>`}
    <div class="card">
      <h3>Alla år för ${esc(u.id)}</h3>
      ${unitYearsHtml}
    </div>`;
}

/* ==================== API-ANROP (SKRIVER BARA I LAGER 2) ==================== */
async function quickStatus(entryId, status) {
  try {
    const res = await fetch(`/api/parish/${st.parish}/links/${encodeURIComponent(entryId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, confidence: status === "verified" ? 1.0 : 0.7 }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Kunde inte uppdatera länk");
    BUNDLE.farm_units = body.farm_units;
    IDX = buildIndex(BUNDLE);
    populateFilters();
    render();
    showToast(`Länk ${entryId} markerad som ${status}`);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function moveLink(entryId) {
  const target = document.getElementById("moveTarget")?.value;
  const rationale = document.getElementById("moveReason")?.value?.trim();
  if (!target) { showToast("Välj en målgård först", true); return; }
  try {
    const res = await fetch(`/api/parish/${st.parish}/links/${encodeURIComponent(entryId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        farm_unit: target,
        status: "verified",
        method: "manual",
        confidence: 1.0,
        rationale: rationale || `Manuellt flyttad till ${target}`,
      }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Kunde inte flytta länk");
    BUNDLE.farm_units = body.farm_units;
    IDX = buildIndex(BUNDLE);
    st.sel = { uid: body.link.farm_unit, year: st.sel?.year };
    populateFilters();
    render();
    showToast(`Rad ${entryId} flyttad till ${body.link.farm_unit}`);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function saveFarmUnit(unitId) {
  const payload = {
    farm_name: document.getElementById("fuName")?.value ?? "",
    slot_label: document.getElementById("fuSlot")?.value ?? "",
    canonical_place: document.getElementById("fuPlace")?.value,
    notes: document.getElementById("fuNotes")?.value ?? "",
  };
  try {
    const res = await fetch(`/api/parish/${st.parish}/farm-units/${encodeURIComponent(unitId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Kunde inte spara gård");
    BUNDLE.farm_units = body.farm_units;
    IDX = buildIndex(BUNDLE);
    populateFilters();
    render();
    showToast(`Gård ${unitId} sparad`);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function detachSubrow(subEntryId) {
  try {
    const res = await fetch(`/api/parish/${st.parish}/links/${encodeURIComponent(subEntryId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ farm_unit: "__NEW__", status: "verified", method: "manual", confidence: 1.0 }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Kunde inte bryta ut underrad");
    BUNDLE.farm_units = body.farm_units;
    IDX = buildIndex(BUNDLE);
    st.sel = { uid: body.link.farm_unit, year: IDX.yearByEntry[subEntryId] };
    populateFilters();
    render();
    showToast(`Underrad ${subEntryId} utbruten till ${body.link.farm_unit}`);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function reattachSubrow(subEntryId) {
  try {
    const hostId = IDX.entryById[subEntryId]?.parent;
    const hostUid = hostId ? IDX.linkByEntry[hostId]?.farm_unit : null;
    const yr = IDX.yearByEntry[subEntryId];
    const res = await fetch(`/api/parish/${st.parish}/links/${encodeURIComponent(subEntryId)}`, { method: "DELETE" });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Kunde inte återföra underrad");
    BUNDLE.farm_units = body.farm_units;
    IDX = buildIndex(BUNDLE);
    st.sel = hostUid ? { uid: hostUid, year: yr } : null;
    populateFilters();
    render();
    showToast(`Underrad ${subEntryId} återförd till värdgården`);
  } catch (err) {
    showToast(err.message, true);
  }
}

function collectTenuresFromDom() {
  return [...document.querySelectorAll("#inspector .ten-row")].map(el => ({
    year_from: Number(el.dataset.from),
    year_to: Number(el.dataset.to),
    display_name: el.querySelector(".ten-name")?.value?.trim() || "",
    meta_note: el.querySelector(".ten-note")?.value?.trim() || null,
  }));
}

async function saveTenures(unitId, customList = null) {
  const list = customList || collectTenuresFromDom();
  try {
    const res = await fetch(`/api/parish/${st.parish}/farm-units/${encodeURIComponent(unitId)}/tenures`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenures: list, reset: false }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Kunde inte spara Gantt-banor");
    BUNDLE.farm_units = body.farm_units;
    IDX = buildIndex(BUNDLE);
    render();
    showToast(`Gantt-banor sparade för ${unitId}`);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function mergeTenureWithNext(unitId, idx) {
  const list = collectTenuresFromDom();
  if (idx < 0 || idx + 1 >= list.length) return;
  const a = list[idx], b = list[idx + 1];
  const mergedName = b.display_name.length >= a.display_name.length ? b.display_name : a.display_name;
  const notes = [a.meta_note, b.meta_note].filter(Boolean).join(" · ");
  const merged = {
    year_from: Math.min(a.year_from, b.year_from),
    year_to: Math.max(a.year_to, b.year_to),
    display_name: mergedName,
    meta_note: notes || null,
  };
  list.splice(idx, 2, merged);
  await saveTenures(unitId, list);
}

async function resetTenures(unitId) {
  try {
    const res = await fetch(`/api/parish/${st.parish}/farm-units/${encodeURIComponent(unitId)}/tenures`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenures: [], reset: true }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Kunde inte återställa banor");
    BUNDLE.farm_units = body.farm_units;
    IDX = buildIndex(BUNDLE);
    render();
    showToast(`Gantt-banor återställda till automatisk beräkning`);
  } catch (err) {
    showToast(err.message, true);
  }
}

/* ==================== RENDERING & HÄNDELSER ==================== */
function render() {
  if (!BUNDLE) return;
  const isTl = st.view === "timeline";
  document.getElementById("chgWrap").style.display = isTl ? "inline-flex" : "none";
  document.getElementById("sortMode").style.display = isTl ? "inline-block" : "none";
  const showP = isTl && IDX.hasPersons;
  const pmEl = document.getElementById("personMode");
  const psEl = document.getElementById("personSort");
  if (pmEl) pmEl.style.display = showP ? "inline-flex" : "none";
  if (psEl) psEl.style.display = (showP && IDX.hasBirthYears) ? "inline-block" : "none";
  const app = document.getElementById("app");
  if (st.view === "timeline") app.innerHTML = renderTimeline();
  else if (st.view === "yearsheet") app.innerHTML = renderYearSheet();
  else app.innerHTML = renderSummary();
  renderInspector();
}

window.toggleVil = id => { st.collapsed.has(id) ? st.collapsed.delete(id) : st.collapsed.add(id); render(); };
window.toggleUnitPersons = uid => {
  if (st.personMode === "expanded") {
    st.closedPersons.has(uid) ? st.closedPersons.delete(uid) : st.closedPersons.add(uid);
  } else {
    st.openPersons.has(uid) ? st.openPersons.delete(uid) : st.openPersons.add(uid);
  }
  render();
};
window.selCell = (uid, year) => { st.sel = { uid, year, pid: null }; render(); };
window.selPerson = (uid, pid, year) => { st.sel = { uid, year, pid }; render(); };
window.selUnit = uid => {
  const yrs = Object.keys(IDX.unitYearEntry[uid] || {}).map(Number).sort((a, b) => a - b);
  st.sel = { uid, year: yrs[yrs.length - 1] ?? null, pid: null };
  render();
};
window.closeInsp = () => { st.sel = null; renderInspector(); };
window.setY = y => { st.year = y; render(); };
window.jumpYear = y => {
  st.year = y;
  st.view = "yearsheet";
  document.querySelectorAll("#viewTabs button").forEach(x => x.classList.toggle("active", x.dataset.v === "yearsheet"));
  render();
};
window.quickStatus = quickStatus;
window.moveLink = moveLink;
window.saveFarmUnit = saveFarmUnit;
window.detachSubrow = detachSubrow;
window.reattachSubrow = reattachSubrow;
window.saveTenures = saveTenures;
window.mergeTenureWithNext = mergeTenureWithNext;
window.resetTenures = resetTenures;

async function loadParish(parish) {
  document.getElementById("app").innerHTML = `<div class="loading">Laddar ${esc(parish)}…</div>`;
  const url = IS_STATIC ? staticUrl(`./data/${encodeURIComponent(parish)}.json`) : `/api/parish/${encodeURIComponent(parish)}/bundle`;
  const res = await fetch(url);
  BUNDLE = await res.json();
  IDX = buildIndex(BUNDLE);
  st.parish = parish;
  st.year = IDX.years[IDX.years.length - 1] || null;
  st.sel = null;
  st.sjokFilter = "ALL";
  st.placeFilter = "ALL";
  st.openPersons.clear();
  st.closedPersons.clear();
  // 1800-talslängder öppnar med personspår utfällda; 1600-talet öppnar kompakt med gårdar (expanderbara per gård eller via knappen)
  st.personMode = (IDX.years[0] >= 1800) ? "expanded" : "collapsed";
  document.querySelectorAll("#personMode button").forEach(x => x.classList.toggle("active", x.dataset.pmode === st.personMode));
  const pName = IDX.pmap[parish]?.canonical_name || parish;
  const genitive = /[sxz)]$/i.test(pName) ? pName : `${pName}s`;
  const yrSpan = IDX.years.length > 1 ? `${IDX.years[0]}–${IDX.years[IDX.years.length - 1]}` : `${IDX.years[0]}`;
  const fullTitle = `${genitive} mantalslängder ${yrSpan}`;
  document.title = fullTitle;
  document.getElementById("hdrTitle").textContent = fullTitle;
  const roTxt = BUNDLE.read_only ? " · Skrivskyddat visningsläge" : "";
  document.getElementById("hdrSub").textContent = `${IDX.years.length} år · ${(BUNDLE.farm_units.farm_units || []).length} gårdsenheter · ${(BUNDLE.farm_units.entry_farm_links || []).length} länkar${roTxt}`;
  document.getElementById("btnExportCsv").href = IS_STATIC
    ? `./data/${encodeURIComponent(parish)}_tidslinje.csv`
    : `/api/parish/${encodeURIComponent(parish)}/export/timeline.csv`;
  populateFilters();
  render();
}

async function init() {
  const res = await fetch(IS_STATIC ? staticUrl("./data/parishes.json") : "/api/parishes");
  const { parishes } = await res.json();
  const sel = document.getElementById("parishSelect");
  sel.innerHTML = parishes.map(p => `<option value="${p.id}">${esc(p.id)} (${p.years[0]}–${p.years[p.years.length - 1]})</option>`).join("");
  sel.addEventListener("change", e => loadParish(e.target.value));

  document.querySelectorAll("#viewTabs button").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("#viewTabs button").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    st.view = b.dataset.v;
    render();
  }));
  document.querySelectorAll("#placeMode button").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("#placeMode button").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    st.placeMode = b.dataset.pm;
    populateFilters();
    render();
  }));
  document.querySelectorAll("#critMode button").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("#critMode button").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    st.critMode = b.dataset.cm;
    render();
  }));
  document.querySelectorAll("#personMode button").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("#personMode button").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    st.personMode = b.dataset.pmode;
    st.openPersons.clear();
    st.closedPersons.clear();
    render();
  }));
  document.getElementById("personSort")?.addEventListener("change", e => { st.personSort = e.target.value; render(); });
  document.getElementById("sjokFilter").addEventListener("change", e => {
    st.sjokFilter = e.target.value;
    st.placeFilter = "ALL";
    populateFilters();
    render();
  });
  document.getElementById("placeFilter").addEventListener("change", e => { st.placeFilter = e.target.value; render(); });
  document.getElementById("sortMode").addEventListener("change", e => { st.sortMode = e.target.value; render(); });
  document.getElementById("searchBox").addEventListener("input", e => { st.search = e.target.value; render(); });
  document.getElementById("chkChanges").addEventListener("change", e => { st.hiChg = e.target.checked; render(); });
  document.getElementById("chkUncertain").addEventListener("change", e => { st.onlyUncertain = e.target.checked; render(); });

  if (parishes.length) {
    await loadParish(parishes[0].id);
  } else {
    document.getElementById("app").innerHTML = `<div class="loading">Inga transkriberingar hittades i data/transcriptions/.</div>`;
  }
}

init();
