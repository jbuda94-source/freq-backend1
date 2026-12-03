const https = require("https");

const REGIONS = [
  { name: "SF Bay Area",     url: "https://19hz.info/eventlisting_BayArea.php" },
  { name: "Los Angeles",     url: "https://19hz.info/eventlisting_LosAngeles.php" },
  { name: "Seattle",         url: "https://19hz.info/eventlisting_Seattle.php" },
  { name: "Chicago",         url: "https://19hz.info/eventlisting_CHI.php" },
  { name: "Miami",           url: "https://19hz.info/eventlisting_Miami.php" },
  { name: "Washington DC",   url: "https://19hz.info/eventlisting_DC.php" },
  { name: "Denver",          url: "https://19hz.info/eventlisting_Denver.php" },
  { name: "Texas",           url: "https://19hz.info/eventlisting_Texas.php" },
  { name: "Atlanta",         url: "https://19hz.info/eventlisting_Atlanta.php" },
  { name: "Detroit",         url: "https://19hz.info/eventlisting_Detroit.php" },
  { name: "Massachusetts",   url: "https://19hz.info/eventlisting_Massachusetts.php" },
  { name: "Phoenix",         url: "https://19hz.info/eventlisting_Phoenix.php" },
  { name: "Portland",        url: "https://19hz.info/eventlisting_ORE.php" },
  { name: "Vancouver",       url: "https://19hz.info/eventlisting_BC.php" },
  { name: "Toronto",         url: "https://19hz.info/eventlisting_Toronto.php" },
  { name: "Iowa / Nebraska", url: "https://19hz.info/eventlisting_Iowa.php" },
];

function fetchHTML(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0 (FREQ event app)" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchHTML(new URL(res.headers.location, url).href, timeoutMs).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("HTTP " + res.statusCode)); }
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve(data));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// Plain text out (entities decoded). The app escapes it again before showing it.
function text(s) {
  return decodeEntities((s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function firstHref(s) {
  const m = (s || "").match(/href\s*=\s*'([^']+)'/i) || (s || "").match(/href\s*=\s*"([^"]+)"/i);
  return m ? decodeEntities(m[1]).trim() : "";
}

function safeUrl(u) {
  return /^https?:\/\//i.test(u || "") ? u : "";
}

const MONTHS = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };

// Real 19hz multi-day formats:
//   "Fri: Dec 11-Sun: Dec 13 (Fri: 3pm-Sun: 10pm)"   (also tolerates "... to ...")
// Returns { endDate, startTime, endTime, label, time }
function parseWhen(when, startISO) {
  const out = { endDate: "", startTime: "", endTime: "", label: when, time: "" };
  const pm = when.match(/\(([^)]*)\)\s*$/);
  const inner = pm ? pm[1] : "";
  const head = pm ? when.slice(0, pm.index).trim() : when;
  const [sy, sm, sd] = startISO.split("-").map(Number);

  // end date from the part before the parentheses
  const em = head.match(/(?:-|\s+to\s+)\s*[A-Za-z]{3,}\.?:?\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?\s*$/i);
  if (em && MONTHS[em[1].toLowerCase()] !== undefined) {
    const mon = MONTHS[em[1].toLowerCase()];
    let year = em[3] ? +em[3] : sy;
    if (!em[3] && (mon < sm - 1 || (mon === sm - 1 && +em[2] < sd))) year += 1;
    const iso = year + "-" + String(mon + 1).padStart(2, "0") + "-" + String(+em[2]).padStart(2, "0");
    if (iso > startISO) out.endDate = iso;
  }

  // times from inside the parentheses
  const mm = inner.match(/^[A-Za-z]{3,}:\s*([^-]+?)\s*-\s*[A-Za-z]{3,}:\s*(.+)$/);
  if (mm) { out.startTime = mm[1].trim(); out.endTime = mm[2].trim(); }
  else {
    const parts = inner.split("-");
    out.startTime = (parts[0] || "").trim();
    out.endTime = (parts[1] || "").trim();
  }
  out.time = mm ? out.startTime + " → " + out.endTime : inner;

  if (out.endDate) {
    const clean = (x) => x.replace(/:/g, "").replace(/\s+/g, " ").trim();
    const [h1, h2] = head.split(/\s*(?:-|\s+to\s+)\s*(?=[A-Za-z]{3,}:?\s)/i);
    out.label = clean(h1 || head) + (out.startTime ? " " + out.startTime : "") + "  →  " + clean(h2 || "") + (out.endTime ? " " + out.endTime : "");
  }
  return out;
}

const PRICE_RE = /^(\$|free|tba|sold|donation|pwyc|cover|rsvp|\d+\s*\$|€|£|ticket)/i;
const AGE_RE = /^(1[6-9]\+|2[01]\+|all ages|a\/a)$/i;

function looksLikePriceCell(s) {
  const t = s.trim();
  if (!t) return false;
  if (t.includes("|")) return true;
  if (PRICE_RE.test(t)) return true;
  return /^\d+\+?$/.test(t);
}

const fixPrice = (p) => (/^\d+(\.\d+)?\+?$/.test(p) ? "$" + p : p);
function splitPriceAge(s) {
  const i = s.indexOf("|");
  if (i === -1) {
    if (AGE_RE.test(s.trim())) return { price: "", age: s.trim() };
    return { price: fixPrice(s.trim()), age: "" };
  }
  return { price: fixPrice(s.slice(0, i).trim()), age: s.slice(i + 1).trim() };
}

function parseEvents(html, regionName) {
  const events = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rm;
  while ((rm = rowRe.exec(html)) !== null) {
    const rowHTML = rm[1];
    const dm = rowHTML.match(/<div[^>]*class\s*=\s*['"]shrink['"][^>]*>\s*(\d{4})\/(\d{2})\/(\d{2})\s*<\/div>/i);
    if (!dm) continue;
    const date = dm[1] + "-" + dm[2] + "-" + dm[3];

    // 19hz leaves some cells unclosed (no </td>), so split on the opening <td> tags
    const tds = rowHTML.split(/<td[^>]*>/i).slice(1).map((x) => x.replace(/<\/td>/gi, ""));
    if (tds.length < 3) continue;

    // Cell 0: when
    const when = text(tds[0].replace(/<div[^>]*class\s*=\s*['"]shrink['"][\s\S]*?<\/div>/i, ""));
    const w = parseWhen(when, date);
    const { endDate, startTime, endTime, time } = w;

    // Cell 1: <a href>Title</a> @ Venue (City)
    const url = safeUrl(firstHref(tds[1]));
    const raw1 = text(tds[1]);
    const at = raw1.indexOf(" @ ");
    const title = (at > -1 ? raw1.slice(0, at) : raw1).trim();
    let venue = at > -1 ? raw1.slice(at + 3).trim() : "";
    if (!title || title.length < 2) continue;

    // Remaining cells: find the price|age cell, genres sit just before it
    const rest = tds.slice(2).map(text);
    let priceIdx = rest.findIndex(looksLikePriceCell);
    let tags = "", price = "", age = "", organizers = "";
    if (priceIdx === -1) {
      tags = rest[0] || "";
      organizers = rest[2] || "";
    } else {
      ({ price, age } = splitPriceAge(rest[priceIdx]));
      if (priceIdx >= 1) tags = rest.slice(0, priceIdx).join(", ");
      organizers = rest[priceIdx + 1] || "";
    }
    // Genres sometimes trail the venue "Venue (City) house, techno"
    if (!tags) {
      const p = venue.lastIndexOf(")");
      if (p > -1 && p < venue.length - 1) {
        tags = venue.slice(p + 1).trim().replace(/^[,\s]+/, "");
        venue = venue.slice(0, p + 1).trim();
      }
    }
    // Pull the city out of "Venue (City)"
    let city = "";
    const cm = venue.match(/\(([^()]+)\)\s*$/);
    if (cm) { city = cm[1].trim(); }

    // Ticket link: main link, else any link in the links cell
    let link = url;
    if (!link) {
      for (let i = 2; i < tds.length && !link; i++) link = safeUrl(firstHref(tds[i]));
    }

    events.push({
      title, venue, city, tags, price, age, organizers,
      time, startTime, endTime, when, label: w.label, date, endDate,
      region: regionName, url: link,
    });
  }
  return events;
}

let cache = { data: null, regions: null, fetchedAt: 0 };
let inflight = null;
const CACHE_TTL = 60 * 60 * 1000; // 1 hour in memory; edge cache handles the rest

async function scrapeAll() {
  const results = await Promise.all(
    REGIONS.map(async (r) => {
      try {
        const html = await fetchHTML(r.url);
        const events = parseEvents(html, r.name);
        return { name: r.name, events, ok: true };
      } catch (err) {
        console.error("Failed " + r.name + ": " + err.message);
        return { name: r.name, events: [], ok: false, error: err.message };
      }
    })
  );
  // If a region failed this time, keep its previous events instead of dropping them
  const prev = cache.data || [];
  const all = [];
  const summary = {};
  for (const r of results) {
    let evs = r.events;
    if (!r.ok || evs.length === 0) {
      const old = prev.filter((e) => e.region === r.name);
      if (old.length) evs = old;
    }
    summary[r.name] = { count: evs.length, ok: r.ok };
    all.push(...evs);
  }
  return { all, summary };
}

async function getAllEvents(force) {
  const now = Date.now();
  if (!force && cache.data && now - cache.fetchedAt < CACHE_TTL) return cache;
  if (!inflight) {
    inflight = scrapeAll()
      .then(({ all, summary }) => {
        if (all.length) cache = { data: all, regions: summary, fetchedAt: Date.now() };
        return cache;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const q = req.query || {};

  // Debug: raw first rows of one region -> /api/events?debug=BayArea
  if (q.debug) {
    try {
      const reg = REGIONS.find((r) => r.url.includes("_" + q.debug + ".php")) || REGIONS[0];
      const html = await fetchHTML(reg.url);
      const rows = (html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []).filter((r) => /class\s*=\s*['"]shrink/.test(r));
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ region: reg.name, rows: rows.length, sample: rows.slice(0, 4), parsed: parseEvents(rows.slice(0, 4).join(""), reg.name) });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  try {
    const c = await getAllEvents(q.refresh === "1");
    if (!c.data) throw new Error("No data available");
    if (q.refresh === "1") res.setHeader("Cache-Control", "no-store");
    else res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    res.status(200).json({
      ok: true,
      fetchedAt: new Date(c.fetchedAt).toISOString(),
      count: c.data.length,
      regions: c.regions,
      events: c.data,
    });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ ok: false, error: err.message });
  }
};

module.exports.parseEvents = parseEvents;
