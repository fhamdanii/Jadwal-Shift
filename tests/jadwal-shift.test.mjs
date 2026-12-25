import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

/**
 * Minimal XML DOMParser for Node.js tests so we can exercise the exact
 * xlsxRead() implementation from index.html without external dependencies.
 */
class MiniXmlNode {
  constructor(tag, attrs = {}, parent = null) {
    this.tagName = tag;
    this.localName = tag.includes(":") ? tag.split(":").pop() : tag;
    this.attrs = attrs;
    this.parentNode = parent;
    this.children = [];
    this._text = "";
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map(c => c.textContent).join("");
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  getAttributeNS(_ns, local) {
    for (const [k, v] of Object.entries(this.attrs)) {
      if (k === local || k.endsWith(":" + local)) return v;
    }
    return null;
  }
  getElementsByTagName(name) {
    const out = [];
    const walk = node => {
      for (const ch of node.children) {
        if (ch.tagName === name || ch.localName === name) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
}

function decodeXmlEntities(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

class MiniDOMParser {
  parseFromString(xml) {
    const root = new MiniXmlNode("#document");
    const stack = [root];
    const tokenRe = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<(\/)?([^\s/>]+)([^>]*?)(\/)?>|([^<]+)/g;
    let m;
    while ((m = tokenRe.exec(xml)) !== null) {
      const [, isClose, tag, attrStr, selfClose, text] = m;
      const cur = stack[stack.length - 1];
      if (text !== undefined) {
        if (cur) cur._text += decodeXmlEntities(text);
        continue;
      }
      if (!tag) continue;
      if (isClose) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const attrs = {};
      const attrRe = /([^\s=]+)\s*=\s*"([^"]*)"/g;
      let am;
      while ((am = attrRe.exec(attrStr || "")) !== null) {
        attrs[am[1]] = decodeXmlEntities(am[2]);
      }
      const node = new MiniXmlNode(tag, attrs, cur);
      cur.children.push(node);
      if (!selfClose) stack.push(node);
    }
    return root;
  }
}

function makeMockElement(id = "") {
  const listeners = new Map();
  return {
    id,
    innerHTML: "",
    textContent: "",
    value: "",
    checked: true,
    hidden: false,
    open: false,
    className: "",
    dataset: {},
    options: [],
    style: {},
    setAttribute(k, v) {
      this["attr_" + k] = String(v);
    },
    getAttribute(k) {
      return this["attr_" + k] ?? null;
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    scrollIntoView() {},
    focus() {},
    select() {},
    click() {},
    remove() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
}

function loadApp(initialStorage = {}) {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length >= 2, "Expected inline app script in index.html");
  // Main app script is the largest inline script block
  const mainScript = scripts.reduce((a, b) => (b.length > a.length ? b : a), "");

  const store = new Map(Object.entries(initialStorage));
  const localStorage = {
    get length() { return store.size; },
    key(i) { return [...store.keys()][i] ?? null; },
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, makeMockElement(id));
    return elements.get(id);
  };

  const docEl = { dataset: {} };
  const document = {
    hidden: false,
    documentElement: docEl,
    body: { appendChild() {} },
    getElementById: getEl,
    createElement: tag => makeMockElement(tag),
    querySelector: sel => getEl(sel),
    querySelectorAll: () => [],
    addEventListener() {}
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    RegExp,
    Error,
    Promise,
    Set,
    Map,
    Uint8Array,
    DataView,
    TextEncoder,
    TextDecoder,
    Blob,
    Response,
    DecompressionStream,
    URL,
    btoa,
    atob,
    encodeURIComponent,
    decodeURIComponent,
    escape,
    unescape,
    parseInt,
    DOMParser: MiniDOMParser,
    localStorage,
    document,
    navigator: {},
    location: { protocol: "https:", hostname: "localhost" },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout: () => 0,
    setInterval: () => 0,
    addEventListener() {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(mainScript, sandbox, { filename: "index.html" });
  assert.ok(sandbox.__JADWAL_SHIFT__, "App should expose __JADWAL_SHIFT__ API");
  return { api: sandbox.__JADWAL_SHIFT__, localStorage, document, elements };
}

test("PWA assets, manifest, and service worker are valid and complete", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.name, "Jadwal Shift");
  assert.equal(manifest.lang, "id");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `Missing icon file: ${icon.src}`);
  }

  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  assert.doesNotThrow(() => new vm.Script(sw, { filename: "sw.js" }));
  assert.match(sw, /const CACHE = "jadwal-shift-v\d+";/);

  const coreMatch = sw.match(/const CORE = (\[[^\]]+\]);/);
  assert.ok(coreMatch, "CORE asset list should exist in sw.js");
  const coreAssets = JSON.parse(coreMatch[1]);
  for (const asset of coreAssets) {
    if (asset === "./") continue;
    const rel = asset.replace(/^\.\//, "");
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing SW CORE asset: ${rel}`);
  }

  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(!html.includes("light-dark("), "CSS should not depend on light-dark() without fallback");
});

test("Shift cycles across all 4 plants maintain valid group rotation", () => {
  const { api } = loadApp();

  // Cilacap: 12-day cycle, every day all 4 groups have distinct shifts (M, P, S, L)
  api.setPlant("cilacap");
  assert.equal(api.base("2026-11-12", "A"), "M");
  assert.equal(api.base("2026-11-15", "A"), "L");
  assert.equal(api.base("2026-11-16", "A"), "S");
  assert.equal(api.base("2026-11-20", "A"), "P");
  for (let d = 1; d <= 24; d++) {
    const k = `2026-12-${String(d).padStart(2, "0")}`;
    const set = new Set(api.GR.map(g => api.base(k, g)));
    assert.equal(set.size, 4, `Cilacap ${k} should cover all 4 shifts across A-D`);
  }

  // Lhoknga: 8-day cycle (P P S S M M L L), all 4 groups distinct every day
  api.setPlant("lhoknga");
  assert.equal(api.base("2026-04-06", "A"), "P");
  assert.equal(api.base("2026-04-08", "A"), "S");
  assert.equal(api.base("2026-04-10", "A"), "M");
  assert.equal(api.base("2026-04-12", "A"), "L");
  for (let d = 1; d <= 16; d++) {
    const k = `2026-05-${String(d).padStart(2, "0")}`;
    const set = new Set(api.GR.map(g => api.base(k, g)));
    assert.equal(set.size, 4, `Lhoknga ${k} should cover all 4 shifts across A-D`);
  }

  // Narogong & Tuban: 20-day cycle (5P 2L 5M 2L 5S 1L), including dates before start
  for (const p of ["narogong", "tuban"]) {
    api.setPlant(p);
    assert.equal(api.base("2027-01-17", "A"), "P");
    assert.equal(api.base("2027-01-22", "A"), "L");
    assert.equal(api.base("2027-01-24", "A"), "M");
    assert.equal(api.base("2027-01-31", "A"), "S");
    assert.equal(api.base("2027-02-05", "A"), "L");
    // 20 days before start wraps identically
    assert.equal(api.base("2026-12-28", "A"), "P");
  }
});

test("Payroll periods (16-15) and CLA rules handle Cuti, shift swaps, and overtime gugur", () => {
  const { api } = loadApp();
  api.setPlant("cilacap");
  api.setLbs({ red: true });

  // Period boundary checks
  const p1 = api.periodOf("2026-12-23");
  assert.equal(p1.st.getFullYear(), 2026);
  assert.equal(p1.st.getMonth(), 11);
  assert.equal(p1.st.getDate(), 16);
  assert.equal(p1.en.getFullYear(), 2027);
  assert.equal(p1.en.getMonth(), 0);
  assert.equal(p1.en.getDate(), 15);

  const p2 = api.periodOf("2026-12-15");
  assert.equal(p2.st.getMonth(), 10);
  assert.equal(p2.st.getDate(), 16);
  assert.equal(p2.en.getMonth(), 11);
  assert.equal(p2.en.getDate(), 15);

  // Pick a holiday-free period: 16 Sep 2026 – 15 Oct 2026
  const { st, en } = api.periodOf("2026-09-20");
  const ws = api.weeks(st, en, k => api.workCLA(k, "A"), () => false);
  const claWeek = ws.find(w => w.ok);
  assert.ok(claWeek, "Expected at least one 6-day CLA week in Sep-Oct 2026");

  // Day 7 of that CLA week should trigger claSun
  const day7Key = `${claWeek.b.getFullYear()}-${String(claWeek.b.getMonth() + 1).padStart(2, "0")}-${String(claWeek.b.getDate()).padStart(2, "0")}`;
  assert.equal(api.claSun(day7Key, "A"), true);

  // Find a scheduled working day in that week
  let workKey = null;
  for (let d = new Date(claWeek.a); d <= claWeek.b; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if ("MPS".includes(api.base(k, "A"))) { workKey = k; break; }
  }
  assert.ok(workKey);

  // Swapping shift (e.g., to another working shift or L) does NOT cancel CLA (follows HR official base)
  api.setOv("A|" + workKey, "L");
  assert.equal(api.workCLA(workKey, "A"), true);
  assert.equal(api.claSun(day7Key, "A"), true);

  // Taking Cuti (C) DOES reduce workdays and removes CLA
  api.setOv("A|" + workKey, "C");
  assert.equal(api.workCLA(workKey, "A"), false);
  assert.equal(api.claSun(day7Key, "A"), false);

  // Clear override and add overtime -> CLA becomes gugur
  api.setOv("A|" + workKey, null);
  api.setLb("g:A|" + workKey, { t: "jam", j: 2 });
  assert.equal(api.claSun(day7Key, "A"), false);
  api.setLb("g:A|" + workKey, null);
  assert.equal(api.claSun(day7Key, "A"), true);
});

test("Overtime PP 35/2021 calculation (eqJam and lbDay)", () => {
  const { api } = loadApp();
  api.setPlant("cilacap");
  api.setLbs({ sk: 5, red: true });

  // Workday rates: 1st hr x1.5, subsequent x2
  assert.equal(api.eqJam(false, 0), 0);
  assert.equal(api.eqJam(false, 1), 1.5);
  assert.equal(api.eqJam(false, 2), 3.5);
  assert.equal(api.eqJam(false, 4), 7.5);
  assert.equal(api.eqJam(false, 7), 13.5);

  // Holiday/off-day rates: 5-day week (8h x2, 9th x3, 10th+ x4)
  assert.equal(api.eqJam(true, 7), 14);
  assert.equal(api.eqJam(true, 8), 16);
  assert.equal(api.eqJam(true, 9), 19);
  assert.equal(api.eqJam(true, 10), 23);
  assert.equal(api.eqJam(true, 11), 27);

  // Holiday/off-day rates: 6-day week (7h x2, 8th x3, 9th+ x4)
  api.setLbs({ sk: 6 });
  assert.equal(api.eqJam(true, 7), 14);
  assert.equal(api.eqJam(true, 8), 17);
  assert.equal(api.eqJam(true, 9), 21);
  assert.equal(api.eqJam(true, 10), 25);

  api.setLbs({ sk: 5, red: true });
  // Red date (Natal 2026-12-25): scheduled working & present -> auto 7h holiday rate
  const redWork = api.lbDay("2026-12-25", "P", null, "P");
  assert.equal(redWork.jam, 7);
  assert.equal(redWork.eq, 14);

  // Red date: scheduled working & Cuti -> no overtime
  assert.equal(api.lbDay("2026-12-25", "C", null, "P"), null);

  // Normal day: scheduled Libur, swapped to Pagi, enters overtime -> holiday rate follows official base (L)
  const offSwap = api.lbDay("2026-12-22", "P", { t: "lib", j: 7 }, "L");
  assert.equal(offSwap.jam, 7);
  assert.equal(offSwap.eq, 14);
});

const plain = v => JSON.parse(JSON.stringify(v));

test("Pasaran Jawa and SKB-calibrated Hijriah dates match reference anchors", () => {
  const { api } = loadApp();
  // 17 Agustus 1945 = Jumat Legi (index 0)
  assert.equal(api.pasOf(1945, 7, 17), 0);
  // 18 Agustus 1945 = Sabtu Pahing (index 1)
  assert.equal(api.pasOf(1945, 7, 18), 1);

  // SKB 2026 & 2027 Islamic holiday anchors
  assert.deepEqual(plain(api.hij(2026, 2, 21)), { y: 1447, m: 10, d: 1, pasti: true }); // Idulfitri 1447 H
  assert.deepEqual(plain(api.hij(2026, 4, 27)), { y: 1447, m: 12, d: 10, pasti: true }); // Iduladha 1447 H
  assert.deepEqual(plain(api.hij(2026, 5, 16)), { y: 1448, m: 1, d: 1, pasti: true }); // Tahun Baru Islam 1448 H
  assert.deepEqual(plain(api.hij(2026, 7, 25)), { y: 1448, m: 3, d: 12, pasti: true }); // Maulid 1448 H
  assert.deepEqual(plain(api.hij(2027, 2, 10)), { y: 1448, m: 10, d: 1, pasti: true }); // Idulfitri 1448 H
});

test("Excel (.xlsx) path normalization and full backup/restore round-trip", async () => {
  const { api, localStorage } = loadApp();

  // Verify normXlPath handles all workbook.xml.rels Target variations
  assert.equal(api.normXlPath("worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(api.normXlPath("/xl/worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(api.normXlPath("xl/worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(api.normXlPath("../xl/worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(api.normXlPath("worksheets\\sheet2.xml"), "xl/worksheets/sheet2.xml");

  // Seed realistic user data into localStorage
  localStorage.setItem("shift_plant", JSON.stringify("cilacap"));
  localStorage.setItem("shift_grp", JSON.stringify("C"));
  localStorage.setItem("shift_theme", JSON.stringify("dark"));
  localStorage.setItem("shift_members", JSON.stringify([{ n: "Budi Santoso", g: "C" }]));
  localStorage.setItem("shift_ov", JSON.stringify({ "C|2026-12-23": "C" }));
  localStorage.setItem("shift_ovn", JSON.stringify({ "C|2026-12-23": "Acara keluarga" }));
  localStorage.setItem("shift_lb", JSON.stringify({ "g:C|2026-12-24": { t: "jam", j: 3.5, n: "Perbaikan cooler" } }));
  api.setNote("2026-12-23", "Bawa helm cadangan");

  // Generate .xlsx Blob and read it back via xlsxRead + xToData
  const blob = api.xlsxMake();
  const buf = await blob.arrayBuffer();
  const sheets = await api.xlsxRead(buf);
  const parsed = plain(api.xToData(sheets));

  assert.equal(parsed.bad.length, 0, `Unexpected bad rows: ${parsed.bad.join(", ")}`);
  assert.deepEqual(parsed.o.shift_members, [{ n: "Budi Santoso", g: "C" }]);
  assert.deepEqual(parsed.o.shift_ov, { "C|2026-12-23": "C" });
  assert.deepEqual(parsed.o.shift_ovn, { "C|2026-12-23": "Acara keluarga" });
  assert.deepEqual(parsed.o.shift_lb, { "g:C|2026-12-24": { t: "jam", j: 3.5, n: "Perbaikan cooler" } });
  assert.deepEqual(parsed.o.shift_notes, { "2026-12-23": "Bawa helm cadangan" });
  assert.equal(parsed.o.shift_theme, "dark");

  // Text backup round-trip
  const txt = api.bakMake();
  assert.ok(txt.startsWith("JADWALSHIFT1:"));
  const decoded = JSON.parse(decodeURIComponent(escape(atob(txt.slice("JADWALSHIFT1:".length)))));
  assert.equal(decoded.shift_theme, "dark");
  assert.equal(decoded.shift_grp, "C");
});

test("iCalendar (.ics) export formats times, overnight shifts, escaping, and counts accurately", () => {
  const { api } = loadApp();

  // Shift range parsing including midnight (24.00) and overnight (23.00–08.00)
  assert.deepEqual(plain(api.parseShiftRange("00.00–08.00")), { sh: 0, sm: 0, eh: 8, em: 0, nextDay: false });
  assert.deepEqual(plain(api.parseShiftRange("08.00–16.00")), { sh: 8, sm: 0, eh: 16, em: 0, nextDay: false });
  assert.deepEqual(plain(api.parseShiftRange("16.00–24.00")), { sh: 16, sm: 0, eh: 0, em: 0, nextDay: true });
  assert.deepEqual(plain(api.parseShiftRange("23.00–08.00")), { sh: 23, sm: 0, eh: 8, em: 0, nextDay: true });

  // RFC 5545 escaping & folding
  assert.equal(api.icsEsc("a, b; c\\d\ne"), "a\\, b\\; c\\\\d\\ne");
  const folded = api.icsFold("SUMMARY:" + "X".repeat(100));
  assert.ok(folded.includes("\r\n "), "Long ICS lines should fold with CRLF + space");

  // Cilacap December 2026 monthly export (31 days + 2 holidays: 24 & 25 Dec)
  api.setPlant("cilacap");
  api.setNote("2026-12-25", "Shift Natal, bawa bekal");
  const dec = api.icsMake({ group: "A", scope: "month", year: 2026, month: 11, includeOff: true, includeHol: true });
  assert.equal(dec.count, 33);
  assert.ok(dec.text.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(dec.text.includes("TZID:Asia/Jakarta\r\n"));
  assert.ok(dec.text.includes("UID:jadwal-shift-cilacap-A-2026-12-25@jadwalshift.local"));
  assert.ok(dec.text.includes("SUMMARY:Tanggal Merah: Hari Raya Natal"));
  const unfolded = dec.text.replace(/\r\n /g, "");
  assert.ok(unfolded.includes("Shift Natal\\, bawa bekal"));
  assert.ok(dec.text.endsWith("END:VCALENDAR\r\n"));

  // Lhoknga overnight Malam shift (23.00–08.00) spans to next day
  api.setPlant("lhoknga");
  // 2026-04-10 is Malam for Grup A in Lhoknga
  const lhk = api.icsMake({ group: "A", scope: "month", year: 2026, month: 3, includeOff: false, includeHol: false });
  assert.ok(lhk.text.includes("DTSTART;TZID=Asia/Jakarta:20260410T230000"));
  assert.ok(lhk.text.includes("DTEND;TZID=Asia/Jakarta:20260411T080000"));

  // Full-year 2026 export without holidays = 365 shift events
  api.setPlant("cilacap");
  const yr = api.icsMake({ group: "B", scope: "year", year: 2026, month: 0, includeOff: true, includeHol: false });
  assert.equal(yr.count, 365);
});

test("Midnight rollover syncToday updates now and sel cleanly", () => {
  const { api } = loadApp();
  const st0 = api.getState();
  const [y, m, d] = st0.now.split("-").map(Number);

  // Same day does nothing
  assert.equal(api.syncToday(new Date(y, m - 1, d)), false);

  // Next day updates now AND advances sel when user was on old today
  const next = new Date(y, m - 1, d + 1);
  const nextKey = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
  assert.equal(api.syncToday(next), true);
  assert.equal(api.getState().now, nextKey);
  assert.equal(api.getState().sel, nextKey);

  // If user selected a different date, rolling over updates now without hijacking sel
  api.setView(2027, 0, "2027-01-10");
  const dayAfter = new Date(y, m - 1, d + 2);
  const dayAfterKey = `${dayAfter.getFullYear()}-${String(dayAfter.getMonth() + 1).padStart(2, "0")}-${String(dayAfter.getDate()).padStart(2, "0")}`;
  assert.equal(api.syncToday(dayAfter), true);
  assert.equal(api.getState().now, dayAfterKey);
  assert.equal(api.getState().sel, "2027-01-10");
});

test("A3 full-year schedule generates 12 periods, holidays, and CLA totals cleanly", () => {
  const { api } = loadApp();

  // Cilacap 2026: 12 periods (16 Dec 2025 – 15 Dec 2026), 365 total days, CLA enabled
  api.setPlant("cilacap");
  const d2026 = api.yearPeriods(2026);
  assert.equal(d2026.year, 2026);
  assert.equal(d2026.periods.length, 12);
  const totalDays = d2026.periods.reduce((acc, p) => acc + p.days.length, 0);
  assert.equal(totalDays, 365);
  assert.equal(d2026.periods[0].days[0].k, "2025-12-16");
  assert.equal(d2026.periods[11].days[d2026.periods[11].days.length - 1].k, "2026-12-15");
  assert.ok(d2026.allHols.some(h => h.k === "2025-12-25"), "Should include Natal 2025 inside 2026 schedule year");
  assert.ok(d2026.allHols.some(h => h.k === "2026-08-17"), "Should include Kemerdekaan 2026");
  assert.ok(d2026.claTotal.A > 0 && d2026.claTotal.B > 0);

  const htmlCilacap = api.buildA3Html(2026);
  assert.ok(htmlCilacap.includes("JADWAL SHIFT 2026 · CILACAP"));
  assert.ok(htmlCilacap.includes("Periode 16 Desember 2025 – 15 Desember 2026"));
  assert.ok(htmlCilacap.includes("Total CLA 2026:"));
  assert.equal((htmlCilacap.match(/<section class="a3p">/g) || []).length, 12);

  // Lhoknga 2027: non-CLA plant hides CLA totals and includes plant-specific night shift note
  api.setPlant("lhoknga");
  const d2027 = api.yearPeriods(2027);
  assert.equal(d2027.periods.length, 12);
  assert.equal(d2027.claTotal.A, 0);
  const htmlLhoknga = api.buildA3Html(2027);
  assert.ok(htmlLhoknga.includes("JADWAL SHIFT 2027 · LHOKNGA"));
  assert.ok(!htmlLhoknga.includes("Total CLA 2027:"));
  assert.ok(htmlLhoknga.includes("23.00"));
});

