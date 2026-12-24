// Läuft täglich als GitHub Action.
// 1. Prüft Artists aus data/artists.json bei Ticketmaster und (optional) Bandsintown
// 2. Schreibt data/concerts.json
// 3. Schickt Push-Nachrichten über ntfy: neue Konzerte + Erinnerung am Vortag
//
// Umgebungsvariablen (als GitHub Secrets anlegen):
//   TM_API_KEY   Ticketmaster Discovery API Key (kostenlos: developer.ticketmaster.com)
//   BIT_APP_ID   Bandsintown app_id (optional)
//   NTFY_TOPIC   geheimer ntfy-Kanalname, z. B. konzertradar-8f3k2j9x
//   NTFY_SERVER  optional, Standard https://ntfy.sh
//   DRY_RUN=1    nichts senden, nur ausgeben
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { normName } from '../assets/library.js';
import { fetchVenues, fetchRA, raArea, makeMatcher } from './sources.mjs';

const ROOT = new URL('../', import.meta.url);
const TZ = 'Europe/Berlin';
const env = process.env;
const DRY = env.DRY_RUN === '1';

const readJSON = async (p, fallback) => {
  try { return JSON.parse(await readFile(new URL(p, ROOT), 'utf8')); } catch { return fallback; }
};
const writeJSON = (p, data) => writeFile(new URL(p, ROOT), JSON.stringify(data, null, 1) + '\n');
const sleep = ms => env.MOCK ? Promise.resolve() : new Promise(r => setTimeout(r, ms));

const config = await readJSON('config.json', {});
const artistsFile = await readJSON('data/artists.json', { artists: [] });
const prev = await readJSON('data/concerts.json', { events: [] });
const state = await readJSON('data/state.json', { artists: {}, reminded: [], runs: 0 });

const artists = artistsFile.artists;
const artistByNorm = new Map(artists.map(a => [normName(a.name), a]));
const countries = new Set(config.countries || ['DE']);
const countryName = new Intl.DisplayNames(['en'], { type: 'region' });
const countryByName = new Map([...countries].map(c => [countryName.of(c).toLowerCase(), c]));
countryByName.set('czechia', 'CZ'); countryByName.set('czech republic', 'CZ');

// ---------- Datum ----------
const ymd = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const now = new Date();
const today = ymd(now);
const tomorrow = ymd(new Date(now.getTime() + 864e5));
const dayIndex = Math.floor(now.getTime() / 864e5);

// ---------- Geo ----------
function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, R = 6371;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function inWatch(ev) {
  for (const w of config.watch || []) {
    if (ev.lat != null && ev.lon != null) {
      if (km(w.lat, w.lon, ev.lat, ev.lon) <= w.radiusKm) return w.name;
    } else if (normName(ev.city) === normName(w.name)) return w.name;
  }
  return null;
}

// ---------- HTTP ----------
let requests = 0;
const mock = env.MOCK ? (await import(new URL('tests/mock-api.mjs', ROOT))).default : null;
async function getJSON(url, tries = 3) {
  if (requests >= (config.scan?.maxRequests ?? 4500)) throw new Error('REQUEST_BUDGET');
  requests++;
  if (mock) return mock(url);
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (res.status === 429) { await sleep(1500 * (i + 1)); continue; }
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) throw new Error(`AUTH ${url.includes('bandsintown') ? 'Bandsintown' : 'Ticketmaster'}`);
    if (!res.ok) throw new Error(`${res.status} ${url.replace(/apikey=[^&]+|app_id=[^&]+/g, 'KEY')}`);
    return res.json();
  }
  return null;
}

// ---------- Quellen ----------
const TM = 'https://app.ticketmaster.com/discovery/v2';
async function ticketmaster(artist, st) {
  const key = env.TM_API_KEY;
  if (!key) return [];
  const stale = !st.tmChecked || (Date.now() - Date.parse(st.tmChecked)) > 30 * 864e5;
  if (st.tm === undefined || (st.tm === null && stale)) {
    const q = `${TM}/attractions.json?apikey=${key}&keyword=${encodeURIComponent(artist.name)}&classificationName=music&size=20&locale=*`;
    const res = await getJSON(q);
    await sleep(220);
    const hit = (res?._embedded?.attractions || []).find(x => normName(x.name) === normName(artist.name));
    st.tm = hit ? hit.id : null;
    st.tmChecked = new Date().toISOString();
  }
  if (!st.tm) return [];
  const res = await getJSON(`${TM}/events.json?apikey=${key}&attractionId=${st.tm}&size=100&sort=date,asc&locale=*`);
  await sleep(220);
  return (res?._embedded?.events || []).map(e => {
    const v = e._embedded?.venues?.[0] || {};
    const line = (e._embedded?.attractions || []).map(a => a.name);
    const status = e.dates?.status?.code;
    const saleStart = e.sales?.public?.startTBD ? null : e.sales?.public?.startDateTime || null;
    const pr = (e.priceRanges || []).filter(p => p.min != null);
    const min = pr.length ? Math.min(...pr.map(p => p.min)) : null;
    const max = pr.length ? Math.max(...pr.map(p => p.max ?? p.min)) : null;
    return {
      artist: artist.name,
      date: e.dates?.start?.localDate,
      time: e.dates?.start?.timeTBA ? null : (e.dates?.start?.localTime || '').slice(0, 5) || null,
      title: e.name,
      venue: v.name || '',
      city: v.city?.name || '',
      country: v.country?.countryCode || '',
      lat: v.location ? +v.location.latitude : null,
      lon: v.location ? +v.location.longitude : null,
      url: e.url,
      ticketUrl: e.url,
      tmId: e.id,
      status: status === 'cancelled' || status === 'canceled' ? 'abgesagt' : status === 'postponed' || status === 'rescheduled' ? 'verschoben' : null,
      // offsale vor Verkaufsstart = Vorverkauf noch nicht offen; danach = kein Verkauf mehr (meist ausverkauft)
      availability: status === 'offsale' ? (saleStart && Date.parse(saleStart) > Date.now() ? 'presale' : 'offsale') : status === 'onsale' ? 'available' : null,
      saleStart,
      priceMin: min != null ? Math.round(min * 100) / 100 : null,
      priceMax: max != null ? Math.round(max * 100) / 100 : null,
      currency: pr[0]?.currency || null,
      priceChecked: min != null ? new Date().toISOString() : null,
      festival: line.length > 4,
      lineup: line.slice(0, 12),
      source: 'ticketmaster'
    };
  });
}

function bitName(name) {
  return encodeURIComponent(name).replace(/%2F/g, '%252F').replace(/%3F/g, '%253F').replace(/\*/g, '%252A').replace(/%22/g, '%27C');
}
async function bandsintown(artist) {
  const id = env.BIT_APP_ID;
  if (!id) return [];
  const res = await getJSON(`https://rest.bandsintown.com/artists/${bitName(artist.name)}/events?app_id=${encodeURIComponent(id)}&date=upcoming`);
  await sleep(150);
  if (!Array.isArray(res)) return [];
  return res.map(e => {
    const v = e.venue || {};
    const offer = (e.offers || []).find(o => /ticket/i.test(o.type)) || e.offers?.[0];
    const line = e.lineup || [];
    return {
      artist: artist.name,
      date: (e.datetime || '').slice(0, 10),
      time: (e.datetime || '').slice(11, 16) || null,
      title: e.title || null,
      venue: v.name || '',
      city: v.city || '',
      country: countryByName.get((v.country || '').toLowerCase()) || v.country || '',
      lat: v.latitude ? +v.latitude : null,
      lon: v.longitude ? +v.longitude : null,
      url: e.url,
      ticketUrl: offer?.url || e.url,
      status: null,
      availability: offer?.status === 'sold out' ? 'soldout' : offer?.status === 'available' ? 'available' : null,
      festival: line.length > 4 || !!e.festival_start_date,
      lineup: line.slice(0, 12),
      source: 'bandsintown'
    };
  });
}

// ---------- Zusammenführen ----------
const keyOf = e => `${normName(e.artist)}|${e.date}|${normName(e.city)}`;
const idOf = k => createHash('sha1').update(k).digest('hex').slice(0, 12);

function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (out[k] == null || out[k] === '' || (Array.isArray(out[k]) && !out[k].length)) out[k] = v;
  if (b.source === 'ticketmaster') {
    out.ticketUrl = b.ticketUrl; out.time = b.time || a.time; out.tmId = b.tmId;
    for (const k of ['priceMin', 'priceMax', 'currency', 'priceChecked', 'saleStart']) if (b[k] != null) out[k] = b[k];
  }
  out.status = b.status || a.status || null;
  if (b.source !== 'ticketmaster' && b.priceMin != null && a.priceMin == null) { out.priceMin = b.priceMin; out.currency = b.currency; out.priceChecked = b.priceChecked; }
  if (b.lastSeen) out.lastSeen = b.lastSeen;
  // Ticketmaster ist maßgeblich; "ausverkauft" aus anderen Quellen gewinnt trotzdem
  out.availability = b.source === 'ticketmaster'
    ? (b.availability ?? a.availability ?? null)
    : (b.availability === 'soldout' ? 'soldout' : (a.availability ?? b.availability ?? null));
  out.sources = [...new Set([...(a.sources || [a.source]), ...(b.sources || [b.source])].filter(Boolean))];
  delete out.source;
  return out;
}

// ---------- Ablauf ----------
const haveSource = !!(env.TM_API_KEY || env.BIT_APP_ID);
const events = new Map();
for (const e of prev.events || []) if (e.date >= today) events.set(e.id, e);
const prevAvail = new Map([...events.values()].map(e => [e.id, e.availability || null]));

const top = config.scan?.dailyTop ?? 300;
const rot = Math.max(1, config.scan?.rotationDays ?? 7);
const todo = artists.filter(a => a.rank <= top || (a.rank % rot) === (dayIndex % rot));
console.log(`Heute: ${today}. Prüfe ${todo.length} von ${artists.length} Artists.`);

const fresh = [];
let checked = 0, budgetHit = false, authFailed = false;
if (!haveSource) console.log('Ticketmaster/Bandsintown: kein Schlüssel gesetzt, übersprungen.');
else {
  for (const artist of todo) {
    const nk = normName(artist.name);
    const st = state.artists[nk] || (state.artists[nk] = {});
    const firstCheck = !st.lastChecked;
    let found = [];
    try {
      found = [...await ticketmaster(artist, st), ...await bandsintown(artist)];
    } catch (err) {
      if (err.message === 'REQUEST_BUDGET') { budgetHit = true; break; }
      if (err.message.startsWith('AUTH')) {
        console.error(`::error::${err.message.slice(5)} lehnt den Schlüssel ab (401/403). Secret prüfen: Consumer Key, keine Leerzeichen.`);
        authFailed = true; break;
      }
      console.warn(`Fehler bei ${artist.name}: ${err.message}`);
      continue;
    }
    st.lastChecked = new Date().toISOString();
    checked++;
    found = found.filter(e => e.date && e.date >= today && countries.has(e.country));
    for (const raw of found) {
      const id = idOf(keyOf(raw));
      const existing = events.get(id);
      if (existing) {
        events.set(id, merge(existing, raw));
      } else {
        const e = merge({ id, firstSeen: new Date().toISOString(), initial: firstCheck }, raw);
        events.set(id, e);
        if (!firstCheck) fresh.push(e);
      }
    }
  }
}

// ---------- Schlüssellose Quellen: Venues + Resident Advisor ----------
const srcCfg = config.sources || {};
const nowIso = new Date().toISOString();
const matcher = makeMatcher(artists);
state.sourcesInit = state.sourcesInit || {};
const sourceOk = {};
const okVenues = new Set();
async function addRaw(raw, srcName) {
  const firstRun = !state.sourcesInit[srcName];
  let n = 0;
  for (const r of raw) {
    if (!r.date || r.date < today) continue;
    for (const a of matcher(r.title, r.artists || [])) {
      const ev = {
        artist: a.name, date: r.date, time: r.time || null, title: r.title, venue: r.venue, city: r.city, country: r.country || 'DE',
        lat: r.lat ?? null, lon: r.lon ?? null, url: r.url, ticketUrl: r.url,
        status: r.cancelled ? 'abgesagt' : null, availability: r.soldOut ? 'soldout' : null,
        priceMin: r.price ?? null, priceMax: null, currency: r.price != null ? 'EUR' : null, priceChecked: r.price != null ? nowIso : null,
        festival: (r.artists || []).length > 4, lineup: (r.artists || [a.name]).slice(0, 12), source: srcName, lastSeen: nowIso
      };
      const id = idOf(keyOf(ev));
      const existing = events.get(id);
      if (existing) events.set(id, merge(existing, ev));
      else {
        const e = merge({ id, firstSeen: nowIso, initial: firstRun }, ev);
        events.set(id, e);
        if (!firstRun) fresh.push(e);
      }
      n++;
    }
  }
  state.sourcesInit[srcName] = true;
  return n;
}
if (srcCfg.venues !== false) {
  console.log('Venues Hamburg:');
  const raw = await fetchVenues(m => console.log(m), okVenues);
  sourceOk.venue = raw.length > 0;
  if (raw.length) console.log(`  -> ${await addRaw(raw, 'venue')} Treffer mit deiner Mediathek`);
}
if (srcCfg.residentAdvisor !== false) {
  state.raAreas = state.raAreas || {};
  for (const w of config.watch || []) {
    try {
      const area = state.raAreas[w.name] || await raArea(w.name);
      if (!area) { console.log(`  Resident Advisor: keine Region für ${w.name}`); continue; }
      state.raAreas[w.name] = area;
      const raw = await fetchRA(area, w, m => console.log(m));
      sourceOk.ra = sourceOk.ra || raw.length > 0;
      console.log(`  -> ${await addRaw(raw, 'ra')} Treffer mit deiner Mediathek`);
    } catch (err) { console.log(`  Resident Advisor ${w.name}: Fehler ${err.message}`); }
  }
}
// Termine, die nur aus Venues/RA stammen und dort seit 4 Tagen fehlen, entfernen (abgesagt oder verschoben)
for (const [id, e] of events) {
  const srcs = e.sources || [e.source];
  const reachable = srcs.every(x => x === 'ra' ? sourceOk.ra : okVenues.has(e.venue));
  if (srcs.every(x => x === 'venue' || x === 'ra') && e.lastSeen && (Date.now() - Date.parse(e.lastSeen)) > 4 * 864e5 && reachable) events.delete(id);
}

// Ticketmaster Inventory Status: "wenige Tickets" / "ausverkauft" (nur falls der Key dafür freigeschaltet ist)
if (env.TM_API_KEY && !budgetHit && !authFailed) {
  const relevant = [...events.values()].filter(e => e.tmId && (inWatch(e) || (artistByNorm.get(normName(e.artist))?.rank ?? 9999) <= (config.notify?.anywhereMaxRank ?? 25)));
  for (let i = 0; i < relevant.length; i += 20) {
    const chunk = relevant.slice(i, i + 20);
    let res;
    try { res = await getJSON(`https://app.ticketmaster.com/inventory-status/v1/availability?events=${chunk.map(e => e.tmId).join(',')}&apikey=${env.TM_API_KEY}`, 1); }
    catch (err) { if (!/REQUEST_BUDGET/.test(err.message)) console.warn('Inventory Status nicht verfügbar:', err.message.slice(0, 60)); break; }
    await sleep(220);
    if (!Array.isArray(res)) break;
    for (const r of res) {
      const e = chunk.find(x => x.tmId === r.eventId);
      if (!e) continue;
      if (r.status === 'TICKETS_NOT_AVAILABLE') e.availability = 'soldout';
      else if (r.status === 'FEW_TICKETS_LEFT') e.availability = 'few';
      else if (r.status === 'TICKETS_AVAILABLE' && e.availability !== 'presale') e.availability = 'available';
    }
  }
}

// Score/Rang anreichern
for (const e of events.values()) {
  const a = artistByNorm.get(normName(e.artist));
  e.rank = a?.rank ?? null;
  e.score = a?.score ?? 0;
  e.tier = a?.tier ?? 'C';
  e.area = inWatch(e);
}

const list = [...events.values()].sort((a, b) => a.date.localeCompare(b.date) || b.score - a.score);
await writeJSON('data/concerts.json', {
  updated: new Date().toISOString(),
  checkedArtists: haveSource ? checked : (prev.checkedArtists ?? 0),
  totalArtists: artists.length,
  sources: { ticketmaster: !!env.TM_API_KEY && !authFailed, bandsintown: !!env.BIT_APP_ID, venues: !!sourceOk.venue, residentAdvisor: !!sourceOk.ra, web: list.some(e => (e.sources || []).includes('web')) },
  events: list
});


// ---------- Apple-Music-Links zum meistgehörten Song (data/songs.json) ----------
// iTunes Search API, ohne Schlüssel, ca. 20 Anfragen pro Minute erlaubt.
{
  const songs = await readJSON('data/songs.json', {});
  const cfg = config.songs || {};
  const perRun = cfg.perRun ?? 200;
  const country = cfg.country || 'DE';
  const withShows = new Set(list.map(e => normName(e.artist)));
  const stale = x => !x || (!x.url && Date.now() - Date.parse(x.checked || 0) > 60 * 864e5);
  const todoSongs = artists
    .filter(a => a.topSong && (stale(songs[normName(a.name)]) || songs[normName(a.name)]?.song !== a.topSong))
    .sort((a, b) => (withShows.has(normName(b.name)) - withShows.has(normName(a.name))) || a.rank - b.rank)
    .slice(0, perRun);
  const strip = t => normName(String(t).replace(/\s*[\(\[](feat|ft|with|prod)[^\)\]]*[\)\]]/gi, '').replace(/\s+-\s+.*(remaster|version|edit|mix).*$/i, ''));
  let found = 0, done = 0;
  for (const a of todoSongs) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(a.name + ' ' + a.topSong)}&media=music&entity=song&country=${country}&limit=15`;
    let res;
    try {
      res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (res.status === 403 || res.status === 429) { console.log(`  iTunes-Suche: Limit erreicht nach ${done} Anfragen`); break; }
      res = res.ok ? await res.json() : null;
    } catch { res = null; }
    done++;
    const rs = res?.results || [];
    const an = normName(a.name), sn = strip(a.topSong);
    const artistOk = r => { const x = normName(r.artistName || ''); return x === an || x.includes(an) || an.includes(x); };
    const hit = rs.find(r => artistOk(r) && strip(r.trackName) === sn)
      || rs.find(r => artistOk(r) && (strip(r.trackName).startsWith(sn) || sn.startsWith(strip(r.trackName))));
    songs[an] = { song: a.topSong, url: hit ? hit.trackViewUrl.replace(/[?&]uo=\d+/, '') : null, checked: new Date().toISOString() };
    if (hit) found++;
    await sleep(3100);
  }
  if (done) console.log(`Apple-Music-Links: ${found} von ${done} gefunden, ${Object.values(songs).filter(x => x.url).length} insgesamt.`);
  await writeJSON('data/songs.json', songs);
}

// ---------- Kalender-Abo (data/radar.ics) ----------
// Notiz pro Termin: immer eine Preiszeile, dazu Ticketstatus und Link
function icsNotes(e) {
  const eur = v => v.toLocaleString('de-DE', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
  const dm = iso => { const d = new Date(iso); return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.`; };
  const min = e.priceMin ?? e.price ?? null, max = e.priceMax ?? null;
  let price;
  if (e.availability === 'soldout') price = 'Ausverkauft' + (min != null ? ` (regulär ab ${eur(min)})` : '');
  else if (min != null) price = max && max > min ? `${eur(min)} bis ${eur(max)}` : `ab ${eur(min)}`;
  else price = 'noch nicht bekannt';
  const lines = [`Preis: ${price}${min != null && e.priceChecked ? ` (Stand ${dm(e.priceChecked)})` : ''}`];
  if (e.availability === 'few') lines.push('Status: Wenige Tickets');
  if (e.availability === 'presale') lines.push(`Vorverkauf ab ${e.saleStart ? dm(e.saleStart) : 'bald'}`);
  if (e.availability === 'offsale') lines.push('Status: Kein Verkauf');
  if (e.status) lines.push(`Status: ${e.status}`);
  lines.push(`Ort: ${e.venue}, ${e.city}`);
  if (e.ticketUrl || e.url) lines.push(`Tickets: ${e.ticketUrl || e.url}`);
  return lines.join('\n');
}
// Konzerte im Radius + Top-Artists überall, mit Erinnerung am Vortag.
{
  const esc = s => String(s || '').replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const sel = list.filter(e => e.status !== 'abgesagt' && (e.area || (e.rank && e.rank <= (config.notify?.anywhereMaxRank ?? 25))));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//konzertradar//DE', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${config.appName || 'Konzertradar'}`, 'X-WR-TIMEZONE:Europe/Berlin', 'REFRESH-INTERVAL;VALUE=DURATION:PT12H'];
  for (const e of sel) {
    const d = e.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${e.id}@konzertradar`, `DTSTAMP:${stamp}`);
    if (e.time) {
      const t = e.time.replace(':', '') + '00';
      const endH = String(Math.min(23, +e.time.slice(0, 2) + 3)).padStart(2, '0');
      lines.push(`DTSTART;TZID=Europe/Berlin:${d}T${t}`, `DTEND;TZID=Europe/Berlin:${d}T${endH}${t.slice(2)}`);
    } else {
      const next = new Date(e.date + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, '')}`);
    }
    lines.push(`SUMMARY:${esc(e.artist)}${e.status ? ' (' + esc(e.status) + ')' : ''}`, `LOCATION:${esc(`${e.venue}, ${e.city}`)}`,
      `DESCRIPTION:${esc(icsNotes(e))}`);
    if (e.ticketUrl) lines.push(`URL:${e.ticketUrl}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:Morgen: ${esc(e.artist)}`, 'TRIGGER:-P1D', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  await writeFile(new URL('data/radar.ics', ROOT), lines.join('\r\n') + '\r\n');
}

// ---------- Benachrichtigungen ----------
const n = config.notify || {};
const fmtDate = d => new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));
const euro = v => v.toFixed(2).replace('.', ',').replace(',00', '') + ' €';
const line = e => `${e.artist} · ${fmtDate(e.date)}${e.time ? ' ' + e.time : ''} · ${e.venue}, ${e.city}${e.availability === 'soldout' ? ' · ausverkauft' : e.priceMin ? ' · ab ' + euro(e.priceMin) : ''}`;

async function push(title, message, tags, priority = 3, click) {
  const topic = env.NTFY_TOPIC;
  const body = { topic, title, message, tags, priority, click: click || config.appUrl };
  if (DRY || !topic) { console.log(`[PUSH${topic ? '' : ' – kein NTFY_TOPIC'}] ${title}\n${message}\n`); return; }
  const res = await fetch(env.NTFY_SERVER || 'https://ntfy.sh', { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) console.warn(`ntfy Fehler ${res.status}`);
}

if (n.newConcerts !== false && fresh.length) {
  const relevant = fresh
    .map(e => events.get(e.id))
    .filter(e => (e.area && e.score >= (n.newMinScore ?? 0)) || (e.rank && e.rank <= (n.anywhereMaxRank ?? 0)))
    .sort((a, b) => b.score - a.score);
  if (relevant.length) {
    const max = n.maxPerPush ?? 8;
    const msg = relevant.slice(0, max).map(e => `${e.area ? '◆' : '◇'} ${line(e)}`).join('\n')
      + (relevant.length > max ? `\n+ ${relevant.length - max} weitere` : '');
    await push(`${relevant.length} neue${relevant.length === 1 ? 's Konzert' : ' Konzerte'}`, msg, ['sparkles'], relevant[0].rank <= 25 ? 4 : 3);
  }
}

{
  const changed = list.filter(e => {
    const before = prevAvail.get(e.id);
    return before !== undefined && before !== e.availability && (e.availability === 'few' || e.availability === 'soldout')
      && (e.area || (e.rank && e.rank <= (n.anywhereMaxRank ?? 25)));
  });
  if (n.availability !== false && changed.length) {
    const few = changed.filter(e => e.availability === 'few'), sold = changed.filter(e => e.availability === 'soldout');
    const msg = [...few.map(e => `◆ Wenige Tickets: ${line(e)}`), ...sold.map(e => `✕ Ausverkauft: ${line(e)}`)].slice(0, n.maxPerPush ?? 8).join('\n');
    await push(few.length ? `Fast ausverkauft: ${few[0].artist}${few.length > 1 ? ` +${few.length - 1}` : ''}` : `Ausverkauft: ${sold[0].artist}`, msg, ['ticket'], few.length ? 4 : 3);
  }
}

state.reminded = (state.reminded || []).filter(id => events.has(id));
if (n.reminderDayBefore !== false) {
  for (const e of list.filter(e => e.date === tomorrow && e.area && e.score >= (n.reminderMinScore ?? 0) && e.status !== 'abgesagt')) {
    if (state.reminded.includes(e.id)) continue;
    await push(`Morgen: ${e.artist}`, `${e.time ? e.time + ' Uhr · ' : ''}${e.venue}, ${e.city}${e.availability === 'soldout' ? '\nAusverkauft' : e.priceMin ? `\nTickets ab ${euro(e.priceMin)}` : ''}`, ['alarm_clock'], 4, e.ticketUrl || config.appUrl);
    state.reminded.push(e.id);
  }
}

state.runs = (state.runs || 0) + 1;
state.lastRun = new Date().toISOString();
await writeJSON('data/state.json', state);
console.log(`Fertig: ${checked} Artists geprüft, ${requests} Anfragen, ${list.length} Konzerte, ${fresh.length} neu.${budgetHit ? ' Anfragebudget erreicht.' : ''}`);
