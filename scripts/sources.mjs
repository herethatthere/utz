// Schlüssellose Quellen: Hamburger Venues (Programmseiten) und Resident Advisor.
// Jede Venue-Quelle liefert rohe Termine { title, date, time, url, venue, price, soldOut }.
// Der Abgleich mit der Mediathek passiert in fetch-concerts.mjs.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', uuml: 'ü', ouml: 'ö', auml: 'ä', Uuml: 'Ü', Ouml: 'Ö', Auml: 'Ä', szlig: 'ß', eacute: 'é', hellip: '…' };
export const decode = s => String(s ?? '')
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m))
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const MONTHS = { jan: 1, januar: 1, january: 1, feb: 2, februar: 2, february: 2, mar: 3, mär: 3, märz: 3, maerz: 3, march: 3, apr: 4, april: 4, mai: 5, may: 5, jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dez: 12, dec: 12, dezember: 12, december: 12 };
const p2 = n => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y < 100 ? 2000 + +y : y}-${p2(m)}-${p2(d)}`;
// "2. März 2027", "26 DEC 26", "28.12.2026", "2027-03-02T20:00"
export function parseDate(s) {
  s = String(s || '').trim();
  let m = s.match(/(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}` : null };
  m = s.match(/(\d{1,2})[.-](\d{1,2})[.-](\d{4}|\d{2}\b)/);
  if (m) return { date: ymd(+m[3], +m[2], +m[1]), time: null };
  m = s.match(/(\d{1,2})\.?\s+([A-Za-zÄÖÜäöü]{3,9})\.?\s+(\d{2,4})/);
  if (m && MONTHS[m[2].toLowerCase()]) return { date: ymd(+m[3], MONTHS[m[2].toLowerCase()], +m[1]), time: null };
  return null;
}
const timeIn = s => { const m = String(s || '').match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/); return m ? `${p2(m[1])}:${m[2]}` : null; };
const abs = (base, href) => { try { return new URL(href, base).href; } catch { return href; } };
const soldOutIn = s => /ausverkauft|sold\s*out/i.test(s || '');

async function get(url, opts = {}, tries = 2) {
  try { return await get1(url, opts); }
  catch (e) { if (tries <= 1) throw e; await new Promise(r => setTimeout(r, 4000)); return get(url, opts, tries - 1); }
}
async function get1(url, { json = false, timeout = 25000 } = {}) {
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'de-DE,de;q=0.9', accept: json ? 'application/json' : 'text/html,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return json ? res.json() : res.text();
}

// Titel ohne Status-Zusätze, Ausverkauft/Abgesagt separat merken
export function clean(e) {
  const raw = e.title || '';
  const soldOut = e.soldOut || /ausverkauft|sold\s*out/i.test(raw);
  const cancelled = e.cancelled || /abgesagt|cancel+ed|entfällt/i.test(raw);
  const title = raw.replace(/\*+[^*]*(ausverkauft|abgesagt|sold out|verlegt|nachholtermin)[^*]*\*+/gi, ' ')
    .replace(/[-–—:|]?\s*\(?(ausverkauft|sold\s*out|abgesagt|cancel+ed|verlegt|nachholtermin|zusatzshow|zusatzkonzert)\)?!?/gi, ' ')
    .replace(/\s*[-–—:|]\s*$/, '').replace(/\s+/g, ' ').trim();
  return { ...e, title, soldOut, cancelled };
}

// ---------- generische Leser ----------
// schema.org als JSON-LD
export function fromJsonLd(html, base) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data; try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const items = [].concat(data['@graph'] || data).flat();
    for (const it of items) {
      if (!it || !/Event$/.test(it['@type'] || '')) continue;
      const d = parseDate(it.startDate); if (!d) continue;
      const offer = [].concat(it.offers || [])[0] || {};
      out.push({ title: decode(it.name), date: d.date, time: d.time, url: abs(base, it.url || offer.url || ''), venue: decode(it.location?.name || ''),
        price: offer.price != null && +offer.price > 0 ? +offer.price : null,
        soldOut: /SoldOut/i.test(offer.availability || '') || soldOutIn(it.name),
        cancelled: /Cancelled/i.test(it.eventStatus || '') || /abgesagt/i.test(it.name || '') });
    }
  }
  return out;
}
// schema.org als Microdata (itemprop)
export function fromMicrodata(html, base) {
  const out = [];
  const blocks = html.split(/itemtype="https?:\/\/schema\.org\/(?:Music)?Event"/i).slice(1);
  for (const b of blocks) {
    const chunk = b.slice(0, 4000);
    const start = chunk.match(/itemprop="startDate"[^>]*(?:content|datetime)="([^"]+)"/i) || chunk.match(/(?:content|datetime)="([^"]+)"[^>]*itemprop="startDate"/i);
    const name = chunk.match(/itemprop="name"[^>]*>([\s\S]*?)<\//i);
    const url = chunk.match(/itemprop="url"[^>]*href="([^"]+)"/i) || chunk.match(/href="([^"]+)"[^>]*itemprop="url"/i) || chunk.match(/href="([^"]+)"/i);
    const d = start && parseDate(start[1]);
    if (!d || !name) continue;
    out.push({ title: decode(name[1]), date: d.date, time: d.time, url: url ? abs(base, url[1]) : base, soldOut: soldOutIn(chunk.slice(0, 1500)) });
  }
  return out;
}
// Karten-Raster: ein Muster pro Termin, Felder per Regex
function cards(html, base, { split, title, date, time, url, sold = true }) {
  const out = [];
  for (const c of html.split(split).slice(1)) {
    const chunk = c.slice(0, 3500);
    const t = chunk.match(title), d = chunk.match(date), u = chunk.match(url);
    if (!t || !d) continue;
    const pd = parseDate(d[1]); if (!pd) continue;
    const tm = time ? chunk.match(time) : null;
    out.push({ title: decode(t[1]), date: pd.date, time: tm ? timeIn(tm[1]) : pd.time, url: u ? abs(base, u[1]) : base, soldOut: sold && soldOutIn(chunk.slice(0, 2500)) });
  }
  return out;
}

// ---------- Venues ----------
// lat/lon für Entfernung; Parser je nach Seitenaufbau
export const VENUES = [
  { id: 'mojo', name: 'Mojo Club', lat: 53.5496, lon: 9.9659, url: 'https://www.mojo.de/programm/',
    parse: (h, b) => cards(h, b, { split: /class="event-teaser/, title: /class="title">([\s\S]*?)<\/h3>/, date: /class=event-date>([^<]+)</, url: /class=event-link href=([^ >]+)/ }) },
  { id: 'grossefreiheit', name: 'Grosse Freiheit 36', lat: 53.5506, lon: 9.9566, url: 'https://grossefreiheit36.de/events',
    parse: (h, b) => cards(h, b, { split: /class="col-[^"]*event-snippet/, title: /<h3[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/, date: /href="\/events\/[^"]*?-(\d{2}-\d{2}-\d{4})"/, url: /href="(\/events\/[^"#]+)"/ })
  },
  { id: 'uebel', name: 'Uebel & Gefährlich', lat: 53.5566, lon: 9.9686, url: 'https://www.uebelundgefaehrlich.com/', parse: fromMicrodata },
  { id: 'knust', name: 'Knust', lat: 53.5578, lon: 9.9693, url: 'https://knusthamburg.de/programm/',
    parse: (h, b) => cards(h, b, { split: /class="kn-event-thumb/, title: /class="kn-ethumb-name[^"]*"[^>]*title="([^"]+)"/, date: /data-date="(\d{4}-\d\d-\d\d)"/, time: /kn-ethumb-time[^>]*>\s*([\d:]+)/, url: /href="([^"]+)"/ }) },
  { id: 'logo', name: 'Logo', lat: 53.5645, lon: 9.9781, url: 'https://www.logohamburg.de/programm/',
    parse: (h, b) => cards(h, b, { split: /class="logo-show-thumb/, title: /class="hs-title[^"]*">([\s\S]*?)<\/div>/, date: /class="st-date">\s*([\d.]+)/, time: /class="st-box">\s*(\d\d:\d\d)/, url: /href="([^"]+)"/ }) },
  { id: 'markthalle', name: 'Markthalle', lat: 53.5517, lon: 10.0113, url: 'https://markthalle-hamburg.de/',
    api: async () => {
      // The Events Calendar: vollständiges Programm mit Preis
      const out = []; let next = `https://markthalle-hamburg.de/wp-json/tribe/events/v1/events?per_page=50&start_date=${new Date().toISOString().slice(0, 10)}`;
      for (let i = 0; next && i < 6; i++) {
        const j = await get(next, { json: true });
        for (const e of j.events || []) {
          const d = parseDate(e.start_date); if (!d) continue;
          const cost = String(e.cost || ''); const price = cost.match(/(\d+[.,]?\d*)/);
          out.push({ title: decode(e.title), date: d.date, time: d.time, url: e.url, price: price ? +price[1].replace(',', '.') : null, soldOut: soldOutIn(e.title + ' ' + cost) });
        }
        next = j.next_rest_url || null;
      }
      return out;
    },
    parse: (h, b) => cards(h, b, { split: /class="event-box"/, title: /<h3>([\s\S]*?)<\/h3>/, date: /class="event-box__date">([^<]+)</, url: /href="([^"]+)"/ }) },
  { id: 'gruenspan', name: 'Gruenspan', lat: 53.5497, lon: 9.9585, url: 'https://www.gruenspan.de/', parse: fromJsonLd },
  { id: 'fabrik', name: 'Fabrik', lat: 53.5573, lon: 9.9329, url: 'https://fabrik.de/', parse: fromJsonLd },
  { id: 'barclays', name: 'Barclays Arena', lat: 53.5895, lon: 9.8990, url: 'https://www.barclays-arena.de/events',
    parse: (h, b) => barclays(h, b) },
  { id: 'stadtpark', name: 'Stadtpark Open Air', lat: 53.5962, lon: 10.0258, url: 'https://www.stadtparkopenair.de/', parse: fromMicrodata }
];
// Barclays: Datum steht in drei Spans
function barclays(h, b) {
  const out = [];
  for (const c of h.split(/class="eventItem/).slice(1)) {
    const t = c.match(/class="event_item_link">([^<]+)</), u = c.match(/href="([^"]+)"/);
    const d = c.match(/m-date__day">(\d+)\.<\/span><span class="m-date__month">(\d+)\.<\/span><span class="m-date__year">(\d{4})/);
    if (!t || !d) continue;
    out.push({ title: decode(t[1]), date: ymd(+d[3], +d[2], +d[1]), time: null, url: u ? abs(b, u[1]) : b, soldOut: soldOutIn(c.slice(0, 2500)) });
  }
  return out;
}

export async function fetchVenues(log = console.log, okVenues = new Set()) {
  const all = [];
  for (const v of VENUES) {
    let list = [];
    try {
      if (v.api) { try { list = await v.api(); } catch (e) { log(`  ${v.name}: API nicht erreichbar (${e.message}), nutze Programmseite`); } }
      if (!list.length) list = v.parse(await get(v.url), v.url);
    } catch (e) { log(`  ${v.name}: Fehler ${e.message}`); continue; }
    log(`  ${v.name}: ${list.length} Termine`);
    if (list.length) okVenues.add(v.name);
    for (const e of list.map(clean)) all.push({ ...e, venue: v.name, city: 'Hamburg', country: 'DE', lat: v.lat, lon: v.lon, source: 'venue' });
  }
  return all;
}

// ---------- Resident Advisor ----------
const RA = 'https://ra.co/graphql';
async function ra(query, variables) {
  const res = await fetch(RA, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA, origin: 'https://ra.co', referer: 'https://ra.co/events', 'ra-content-language': 'en' },
    body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  if (j.errors?.length) throw new Error(j.errors[0].message);
  return j.data;
}
export async function raArea(name) {
  const d = await ra('query Q($t: String) { areas(searchTerm: $t, limit: 5) { id name country { urlCode } } }', { t: name });
  return d.areas?.[0] ? { id: +d.areas[0].id, name: d.areas[0].name, country: d.areas[0].country?.urlCode } : null;
}
export async function fetchRA(area, watch, log = console.log) {
  const today = new Date().toISOString().slice(0, 10);
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const d = await ra(`query Q($filters: FilterInputDtoInput, $pageSize: Int, $page: Int) { eventListings(filters: $filters, pageSize: $pageSize, page: $page) {
      data { event { id title date startTime contentUrl cost venue { name address } artists { name } } } totalResults } }`,
      { filters: { areas: { eq: area.id }, listingDate: { gte: today } }, pageSize: 100, page });
    const L = d.eventListings; const rows = L?.data || [];
    for (const { event: e } of rows) {
      const d1 = parseDate(e.date); if (!d1) continue;
      const price = String(e.cost || '').match(/(\d+[.,]?\d*)/);
      out.push({ title: decode(e.title), artists: (e.artists || []).map(a => a.name), date: d1.date, time: timeIn((e.startTime || '').slice(11, 16)),
        url: 'https://ra.co' + e.contentUrl, venue: decode(e.venue?.name || ''), city: watch.name, country: area.country || 'DE',
        lat: watch.lat, lon: watch.lon, price: price && +price[1].replace(',', '.') > 0 ? +price[1].replace(',', '.') : null, soldOut: false, source: 'ra' });
    }
    if (page * 100 >= (L?.totalResults || 0) || !rows.length) break;
  }
  log(`  Resident Advisor ${area.name}: ${out.length} Events`);
  return out;
}

// ---------- Abgleich Titel ↔ Mediathek ----------
const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/&/g, ' and ');
const words = s => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['live', 'tour', 'tickets', 'party', 'club', 'night', 'music', 'band', 'friends', 'special', 'guests', 'guest', 'support', 'konzert', 'concert']);
// Prüft, ob ein Artist ein Haupt-Act des Titels ist (nicht nur ein Wort darin)
export function makeMatcher(artists) {
  const byWords = new Map();
  for (const a of artists) {
    const w = words(a.name);
    if (!w || w.length < 3 || STOP.has(w)) continue;
    if (!byWords.has(w)) byWords.set(w, a);
  }
  return function match(title, lineup = []) {
    const hits = new Map();
    for (const n of lineup) { const a = byWords.get(words(n)); if (a) hits.set(a.name, a); }
    // Titel in Segmente zerlegen: "A + B", "A & B", "A - Tour 2027", "A: Album", "A support: B", "A presents B"
    const segs = norm(title).split(/\s+[-–—|:+\/]\s+|\s*[|+\/]\s*|,\s+|\s+(?:support|supports|special guest|special guests|feat\.?|ft\.?|presents|pres\.|w\/|mit|with|vs\.?|und|x)\s*:?\s+|\s*\(|\)\s*/i);
    for (const s of segs) {
      const sw = words(s); if (!sw) continue;
      const exact = byWords.get(sw);
      if (exact) { hits.set(exact.name, exact); continue; }
      // Segment beginnt mit Artistnamen, Rest ist Tourname o. Ä. ("Leoniden I Still Feel Tour 2027")
      const parts = sw.split(' ');
      for (let k = Math.min(6, parts.length - 1); k >= 1; k--) {
        const head = parts.slice(0, k).join(' ');
        const a = byWords.get(head);
        if (a && (head.length >= 6 || k >= 2) && /tour|live|20\d\d|album|release|konzert|show|special|akustik|acoustic|unplugged|edition|anniversary|jubil/.test(parts.slice(k).join(' '))) { hits.set(a.name, a); break; }
      }
    }
    return [...hits.values()];
  };
}
