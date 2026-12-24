import { libraryToArtists, normName } from './library.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Lokaler Speicher (pro Browser) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('kr:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('kr:' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('kr:' + k); } catch {} }
};

const PRESETS = [
  ['Hamburg', 53.5511, 9.9937], ['Berlin', 52.52, 13.405], ['Kiel', 54.3233, 10.1228], ['Bremen', 53.0793, 8.8017],
  ['Hannover', 52.3759, 9.732], ['Lübeck', 53.8655, 10.6866], ['Köln', 50.9375, 6.9603], ['Leipzig', 51.3397, 12.3731],
  ['München', 48.1351, 11.582], ['Kopenhagen', 55.6761, 12.5683], ['Aarhus', 56.1629, 10.2039], ['Amsterdam', 52.3676, 4.9041]
];
const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const DAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const PALETTE = ['--yellow', '--taupe', '--pink', '--peri', '--olive', '--orange', '--mint', '--sand'];

const ICON_STAR = '<svg viewBox="0 0 44 44"><path d="M22 6.5l4.6 9.6 10.4 1.3-7.7 7.2 2 10.3L22 29.8l-9.3 5.1 2-10.3-7.7-7.2 10.4-1.3z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/></svg>';
const ICON_X = '<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="15" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M16 16l12 12M28 16L16 28" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
const ICON_BACK = '<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="15" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M16 22h12M21 17l-5 5 5 5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const S = {
  tab: 'feed', sel: -1, list: [],
  tier: store.get('tier', 0),
  q: '',
  city: store.get('city', null),
  radius: store.get('radius', null),
  starred: new Set(store.get('starred', [])),
  muted: new Set(store.get('muted', [])),
  artistLimit: 120,
  data: { events: [] }, artists: [], config: {}
};

// "Neu" = seit dem letzten Besuch (ein Besuch endet nach 30 Min. Pause)
const nowMs = Date.now();
const lastVisit = store.get('lastVisit', 0);
let prevVisit = store.get('prevVisit', 0);
if (nowMs - lastVisit > 30 * 60e3) { prevVisit = lastVisit; store.set('prevVisit', prevVisit); }
store.set('lastVisit', nowMs);

// ---------- Hilfen ----------
const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysUntil = ymd => Math.round((Date.parse(ymd + 'T12:00:00Z') - Date.parse(todayStr() + 'T12:00:00Z')) / 864e5);
const D = ymd => new Date(ymd + 'T12:00:00Z');
const short = ymd => { const d = D(ymd); return `${DAY[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear() !== D(todayStr()).getUTCFullYear() ? String(d.getUTCFullYear()).slice(2) : ''}`; };
const long = ymd => { const d = D(ymd); return `${DAY[d.getUTCDay()]} ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}`; };
function km(a, b, c, d) {
  const r = Math.PI / 180;
  const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(x));
}
function dist(e) {
  if (e.lat != null && e.lon != null) return km(S.city.lat, S.city.lon, e.lat, e.lon);
  return normName(e.city) === normName(S.city.name) ? 0 : null;
}
const inRadius = e => { if (S.radius >= 99999) return true; const d = dist(e); return d != null && d <= S.radius; };
const isNew = e => !e.initial && Date.parse(e.firstSeen) > (prevVisit || nowMs - 7 * 864e5);
const byDate = (a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '') || (b.score || 0) - (a.score || 0);
const pad = n => String(n).padStart(2, '0');
const euro = v => v.toLocaleString('de-DE', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
const ddmm = iso => { const d = new Date(iso); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`; };
// Ticket-Info in einem Wort: Preis, ausverkauft oder Vorverkaufsstart
function ticketInfo(e) {
  const min = e.priceMin ?? e.price ?? null;
  if (e.availability === 'soldout') return { flag: 'Ausverkauft', hot: true, price: null };
  if (e.availability === 'presale') return { flag: e.saleStart ? `VVK ab ${ddmm(e.saleStart)}` : 'VVK bald', price: null };
  if (e.availability === 'offsale') return { flag: 'Kein Verkauf', price: null };
  const price = min != null ? (e.priceMax && e.priceMax > min ? `ab ${euro(min)}` : euro(min)) : null;
  return { flag: e.availability === 'few' ? 'Wenige Tickets' : null, hot: e.availability === 'few', price };
}
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 2200);
}
function color(el, i) { el.style.setProperty('--c', `var(${PALETTE[i % PALETTE.length]})`); }
// Apple-Music-Link zum meistgehörten Song: exakter Link aus data/songs.json, sonst Suche
function songLink(name) {
  const k = normName(name);
  const a = S.artistBy?.get(k);
  const song = a?.topSong;
  if (!song) return '';
  const hit = S.songs?.[k];
  const url = hit?.url && hit.song === song ? hit.url : `https://music.apple.com/de/search?term=${encodeURIComponent(name + ' ' + song)}`;
  return `<a class="pill song" href="${esc(url)}" target="_blank" rel="noopener" title="In Apple Music öffnen">♫ ${esc(song)}</a>`;
}
// Schriftgröße so wählen, dass der Name in eine Zeile passt
const fit = name => `--len:${Math.max(6, [...name].length)}`;

// ---------- Kalender (.ics) ----------
function notes(e) {
  const min = e.priceMin ?? e.price ?? null, max = e.priceMax ?? null;
  const price = e.availability === 'soldout' ? 'Ausverkauft' + (min != null ? ` (regulär ab ${euro(min)})` : '')
    : min != null ? (max && max > min ? `${euro(min)} bis ${euro(max)}` : `ab ${euro(min)}`) : 'noch nicht bekannt';
  const L = [`Preis: ${price}${min != null && e.priceChecked ? ` (Stand ${ddmm(e.priceChecked)})` : ''}`];
  const ti = ticketInfo(e);
  if (ti.flag && e.availability !== 'soldout') L.push(`Status: ${ti.flag}`);
  L.push(`Ort: ${e.venue}, ${e.city}`);
  if (e.ticketUrl || e.url) L.push(`Tickets: ${e.ticketUrl || e.url}`);
  return L.join('\n');
}
function icsFor(events) {
  const e2 = s => String(s || '').replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//konzertradar//DE'];
  for (const e of events) {
    const d = e.date.replace(/-/g, '');
    L.push('BEGIN:VEVENT', `UID:${e.id}@konzertradar`, `DTSTAMP:${stamp}`);
    if (e.time) {
      const h = +e.time.slice(0, 2);
      L.push(`DTSTART;TZID=Europe/Berlin:${d}T${e.time.replace(':', '')}00`,
        `DTEND;TZID=Europe/Berlin:${d}T${pad(Math.min(23, h + 3))}${e.time.slice(3, 5)}00`);
    } else L.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(e.date, 1).replace(/-/g, '')}`);
    L.push(`SUMMARY:${e2(e.artist)}`, `LOCATION:${e2(e.venue + ', ' + e.city)}`, `DESCRIPTION:${e2(notes(e))}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:Morgen: ${e2(e.artist)}`, 'TRIGGER:-P1D', 'END:VALARM', 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.join('\r\n');
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------- Daten ----------
async function load() {
  const get = (p, d) => fetch(p, { cache: 'no-cache' }).then(r => r.ok ? r.json() : d).catch(() => d);
  const [config, data, artists, songs] = await Promise.all([get('config.json', {}), get('data/concerts.json', { events: [] }), get('data/artists.json', { artists: [] }), get('data/songs.json', {})]);
  S.config = config; S.data = data; S.artists = artists.artists || []; S.songs = songs || {};
  const w = config.watch?.[0];
  if (!S.city) S.city = w ? { name: w.name, lat: w.lat, lon: w.lon } : { name: 'Hamburg', lat: 53.5511, lon: 9.9937 };
  if (!S.radius) S.radius = w?.radiusKm || 60;
  const sel = $('#radius');
  if (![...sel.options].some(o => +o.value === S.radius)) sel.add(new Option(`${S.radius} km`, S.radius));
  sel.value = String(S.radius);
  const local = store.get('localArtists', null);
  if (local?.length) S.artists = local;
  const today = todayStr();
  S.data.events = (S.data.events || []).filter(e => e.date >= today);
  const by = new Map(S.artists.map(a => [normName(a.name), a]));
  S.byArtist = new Map();
  for (const e of S.data.events) {
    const a = by.get(normName(e.artist));
    if (a) { e.rank = a.rank; e.score = a.score; }
    const k = normName(e.artist);
    if (!S.byArtist.has(k)) S.byArtist.set(k, []);
    S.byArtist.get(k).push(e);
  }
  for (const l of S.byArtist.values()) l.sort(byDate);
  S.artistBy = by;
  header();
  render();
  notifyNew();
}

function header() {
  const d = new Date();
  $('#clock').textContent = `${DAY[d.getDay()]} ${d.getDate()}. ${MON[d.getMonth()]}`;
  const u = S.data.updated ? new Date(S.data.updated) : null;
  $('#status').textContent = u ? `Stand ${u.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : '';
  $('#cityName').textContent = S.city.name;
}

// ---------- Filter ----------
function filter(list) {
  const q = S.q.trim().toLowerCase();
  return list.filter(e =>
    !S.muted.has(normName(e.artist)) &&
    (!S.tier || (e.rank && e.rank <= S.tier)) &&
    (!q || `${e.artist} ${e.venue} ${e.city}`.toLowerCase().includes(q)));
}

// ---------- Konzert-Band ----------
function eventBand(e, i) {
  const el = document.createElement('article');
  el.className = 'band';
  color(el, i);
  if (e.status === 'abgesagt') el.classList.add('cancel');
  if (e.availability === 'soldout') el.classList.add('soldout');
  const near = inRadius(e);
  if (!near) el.classList.add('far');
  const dd = daysUntil(e.date);
  const dk = dist(e);
  const flags = [];
  if (dd === 0) flags.push('Heute'); else if (dd === 1) flags.push('Morgen');
  if (isNew(e)) flags.push('Neu');
  if (e.status) flags.push(e.status);
  const ti = ticketInfo(e);
  if (ti.flag) flags.push(ti.flag);
  const when = `${short(e.date)}${e.time ? ' · ' + e.time : ''}${ti.price ? ' · ' + ti.price : ''}`;
  const priceTxt = (e.priceMin ?? e.price) != null
    ? `Tickets ${e.priceMax && e.priceMax > e.priceMin ? `${euro(e.priceMin)} bis ${euro(e.priceMax)}` : `ab ${euro(e.priceMin ?? e.price)}`}${e.priceChecked ? `, Stand ${ddmm(e.priceChecked)}` : ''}`
    : '';
  const rel = dd > 1 ? `in ${dd} Tagen` : '';
  const others = (e.lineup || []).filter(n => normName(n) !== normName(e.artist)).slice(0, 5);
  el.innerHTML = `
    <div class="l"><div class="ttlrow"><span class="num">${i + 1}</span>
      <h3 class="ttl" style="${fit(e.artist)}">${esc(e.artist)}<span class="ttl2">${long(e.date)}</span></h3></div></div>
    <div class="meta"><b>${flags.map(f => `<span class="flag${f === ti.flag && ti.hot ? ' hot' : ''}">${esc(f)}</span>`).join('')}${when}</b><b>${esc(e.venue)}</b>
      <span>${esc(e.city)}${dk != null ? ` · ${dk < 1 ? '<1' : Math.round(dk)} km` : ''}${rel ? ' · ' + rel : ''}</span></div>
    <button class="ico star${S.starred.has(e.id) ? ' on' : ''}" aria-label="Merken">${ICON_STAR}</button>
    <div class="more">
      ${e.ticketUrl || e.url ? `<a class="go" href="${esc(e.ticketUrl || e.url)}" target="_blank" rel="noopener" aria-label="Tickets">→</a>
      <a class="pill dark" href="${esc(e.ticketUrl || e.url)}" target="_blank" rel="noopener">${e.availability === 'soldout' ? 'Restkarten suchen' : 'Tickets'}</a>` : ''}
      <button class="pill cal">+ Kalender</button>
      ${songLink(e.artist)}
      <button class="pill mute">Artist ausblenden</button>
      ${others.length || e.festival || priceTxt ? `<div class="txt">${[priceTxt, e.festival ? 'Festival' : '', others.length ? 'mit ' + esc(others.join(', ')) : ''].filter(Boolean).join(' · ')}</div>` : ''}
    </div>`;
  el.onclick = ev => { if (!ev.target.closest('button, a')) select(i, true); };
  $('.star', el).onclick = () => {
    S.starred.has(e.id) ? S.starred.delete(e.id) : S.starred.add(e.id);
    store.set('starred', [...S.starred]); $('.star', el).classList.toggle('on', S.starred.has(e.id)); counts();
    if (S.tab === 'saved') render();
  };
  $('.cal', el).onclick = () => download(`${normName(e.artist)}-${e.date}.ics`, icsFor([e]), 'text/calendar');
  $('.mute', el).onclick = () => { S.muted.add(normName(e.artist)); store.set('muted', [...S.muted]); toast(`${e.artist} ausgeblendet`); render(); };
  return el;
}

// ---------- Artist-Band ----------
function artistBand(a, i) {
  const k = normName(a.name);
  const shows = S.byArtist.get(k) || [];
  const near = shows.filter(inRadius);
  const muted = S.muted.has(k);
  const el = document.createElement('article');
  el.className = 'band';
  color(el, i);
  if (muted || !near.length) el.classList.add('far');
  let meta;
  if (near.length) {
    const e = near[0], dk = dist(e);
    const ti = ticketInfo(e);
    meta = `<b>${ti.flag ? `<span class="flag${ti.hot ? ' hot' : ''}">${esc(ti.flag)}</span>` : ''}${short(e.date)}${e.time ? ' · ' + e.time : ''}${ti.price ? ' · ' + ti.price : ''}</b><b>${esc(e.venue)}</b><span>${esc(e.city)}${dk != null ? ` · ${Math.round(dk)} km` : ''}${near.length > 1 ? ` · +${near.length - 1} weitere` : ''}</span>`;
  } else if (shows.length) {
    meta = `<b>Nicht in der Nähe</b><span>${shows.slice(0, 2).map(e => `${esc(e.city)} ${short(e.date)}`).join(', ')}</span>`;
  } else meta = '<span>Gerade keine Konzerte</span>';
  el.innerHTML = `
    <div class="l"><div class="ttlrow"><span class="num">${a.rank}</span>
      <h3 class="ttl" style="${fit(a.name)}">${esc(a.name)}<span class="ttl2">${near[0] ? long(near[0].date) : shows[0] ? shows[0].city : '—'}</span></h3></div></div>
    <div class="meta">${meta}</div>
    <button class="ico" aria-label="${muted ? 'Wieder anzeigen' : 'Ausblenden'}">${muted ? ICON_BACK : ICON_X}</button>
    <div class="more">${songLink(a.name)}${shows.map(e => `<a class="pill" href="${esc(e.ticketUrl || e.url || '#')}" target="_blank" rel="noopener">${short(e.date)} ${esc(e.city)}${e.availability === 'soldout' ? ' · ausverkauft' : (e.priceMin ?? e.price) != null ? ' · ab ' + euro(e.priceMin ?? e.price) : ''}</a>`).join('') || '<div class="txt">Sobald ein Konzert angekündigt wird, taucht es hier auf.</div>'}</div>`;
  el.onclick = ev => { if (!ev.target.closest('button, a')) select(i, true); };
  $('.ico', el).onclick = () => { muted ? S.muted.delete(k) : S.muted.add(k); store.set('muted', [...S.muted]); render(); };
  return el;
}

// ---------- Ansichten ----------
const empty = (t, x) => `<div class="empty"><b>${t}</b><span>${x}</span></div>`;

function listFor(tab) {
  if (tab === 'feed') return filter(S.data.events).filter(inRadius).sort(byDate);
  if (tab === 'new') return filter(S.data.events).filter(isNew).sort((a, b) => (inRadius(b) - inRadius(a)) || byDate(a, b));
  if (tab === 'saved') return S.data.events.filter(e => S.starred.has(e.id)).sort(byDate);
  if (tab === 'artists') {
    const q = S.q.trim().toLowerCase();
    const all = S.artists.filter(a => (!S.tier || a.rank <= S.tier) && (!q || a.name.toLowerCase().includes(q)));
    const next = a => {
      const sh = S.byArtist.get(normName(a.name)) || [];
      const n = sh.find(inRadius);
      return n ? [0, n.date] : sh.length ? [1, sh[0].date] : [2, ''];
    };
    // zuerst Artists mit dem nächsten Konzert in der Region, dann woanders, dann nach Rang
    return all.map(a => ({ a, n: next(a) })).sort((x, y) => x.n[0] - y.n[0] || x.n[1].localeCompare(y.n[1]) || x.a.rank - y.a.rank).map(x => x.a);
  }
  return [];
}

function render() {
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  $$('#tier button').forEach(b => b.classList.toggle('on', +b.dataset.v === S.tier));
  $('#tier').hidden = S.tab === 'setup' || S.tab === 'saved';
  $('#dock').hidden = S.tab === 'setup';
  alertBar(); counts();
  const v = $('#view'); v.innerHTML = '';
  if (S.tab === 'setup') { S.list = []; viewSetup(v); return; }
  S.list = listFor(S.tab);
  if (S.sel >= S.list.length) S.sel = -1;
  const box = document.createElement('div'); box.className = 'list';
  if (S.tab === 'artists') S.list.slice(0, S.artistLimit).forEach((a, i) => box.append(artistBand(a, i)));
  else S.list.forEach((e, i) => box.append(eventBand(e, i)));
  v.append(box);
  if (!S.list.length) {
    const r = S.radius >= 99999 ? 'überall' : `${S.radius} km um ${esc(S.city.name)}`;
    v.innerHTML = {
      feed: S.data.events.length ? empty('Nichts in der Nähe.', `Keine Konzerte im Umkreis (${r}). Radius erhöhen oder Filter lockern.`) : empty('Noch leer.', 'Die GitHub Action sammelt einmal täglich Konzerte. Siehe Setup.'),
      new: empty('Alles gesehen.', 'Keine neuen Ankündigungen seit deinem letzten Besuch.'),
      saved: empty('Merkliste leer.', 'Tippe auf den Stern eines Konzerts.'),
      artists: empty('Kein Treffer.', 'Suche oder Filter anpassen.')
    }[S.tab];
  }
  if (S.tab === 'saved' && S.list.length) {
    const b = document.createElement('button'); b.className = 'pill morebtn'; b.textContent = 'Alle in den Kalender';
    b.onclick = () => download('merkliste.ics', icsFor(S.list), 'text/calendar'); v.append(b);
  }
  if (S.tab === 'artists' && S.list.length > S.artistLimit) {
    const b = document.createElement('button'); b.className = 'pill morebtn'; b.textContent = 'Mehr anzeigen';
    b.onclick = () => { S.artistLimit += 300; render(); }; v.append(b);
  }
  if (S.sel >= 0) $$('.band', v)[S.sel]?.classList.add('open');
  dock();
}

// Auswahl: ein Band aufklappen, Zähler und Zeitstrahl nachziehen
function select(i, toggle = false, scroll = false) {
  const bands = $$('#view .band');
  if (!bands.length) return;
  i = Math.max(0, Math.min(i, Math.min(S.list.length, bands.length) - 1));
  const was = S.sel === i;
  bands.forEach(b => b.classList.remove('open'));
  S.sel = toggle && was ? -1 : i;
  if (S.sel >= 0) {
    bands[S.sel].classList.add('open');
    if (scroll) bands[S.sel].scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  dock();
}

function dock() {
  const n = Math.min(S.list.length, S.tab === 'artists' ? S.artistLimit : Infinity);
  $('#cur').textContent = pad(S.sel >= 0 ? S.sel + 1 : n ? 1 : 0);
  $('#tot').textContent = '/' + (S.tab === 'artists' ? S.list.length : n);
  $('#prev').disabled = S.sel <= 0;
  $('#next').disabled = S.sel >= n - 1;
  // Zeitstrahl: heute bis +12 Monate, ein Strich pro Konzert
  const r = $('#ruler');
  const events = S.tab === 'artists'
    ? S.list.slice(0, n).map(a => (S.byArtist.get(normName(a.name)) || []).find(inRadius)).filter(Boolean)
    : S.list;
  const today = todayStr(), span = 365;
  const pos = ymd => Math.max(0, Math.min(100, daysUntil(ymd) / span * 100));
  let html = '';
  for (let m = 1; m <= 12; m += 2) {
    const d = D(today); d.setUTCMonth(d.getUTCMonth() + m, 1);
    html += `<em style="left:${pos(d.toISOString().slice(0, 10))}%">${MON[d.getUTCMonth()]}</em>`;
  }
  const curEvent = S.sel >= 0 ? (S.tab === 'artists' ? (S.byArtist.get(normName(S.list[S.sel].name)) || []).find(inRadius) : S.list[S.sel]) : null;
  for (const e of events) if (e !== curEvent) html += `<i style="left:${pos(e.date)}%"></i>`;
  if (curEvent) html += `<i class="cur" style="left:${pos(curEvent.date)}%"></i>`;
  r.innerHTML = html;
}

function alertBar() {
  const box = $('#alert');
  const t = todayStr(), m = addDays(t, 1);
  const e = S.data.events.filter(e => (e.date === t || e.date === m) && inRadius(e) && !S.muted.has(normName(e.artist)) && e.status !== 'abgesagt').sort(byDate)[0];
  box.hidden = !e || S.tab === 'setup';
  if (!e) return;
  box.innerHTML = `<b>${e.date === t ? 'Heute' : 'Morgen'}</b><span>${esc(e.artist)}</span><small>${e.time ? esc(e.time) + ' · ' : ''}${esc(e.venue)}${e.availability === 'soldout' ? ' · ausverkauft' : ''}</small>`;
  box.onclick = () => e.ticketUrl && open(e.ticketUrl, '_blank', 'noopener');
}
function counts() {
  const n = filter(S.data.events).filter(isNew).length;
  $('#newCount').textContent = n || '';
  $('#savedCount').textContent = S.starred.size || '';
}

function viewSetup(v) {
  const ics = new URL('data/radar.ics', new URL('.', location.href)).href;
  const webcal = ics.replace(/^https?:/, 'webcal:');
  const src = S.data.sources || {};
  const on = b => b ? '<b>aktiv</b>' : '<b style="color:#a3261b">aus</b>';
  v.innerHTML = `<div class="setup">
  <div class="panel" style="--c:var(--yellow)"><h2>Status</h2><div class="kv">
    <span>Stand</span><span>${S.data.updated ? new Date(S.data.updated).toLocaleString('de-DE') : '–'}</span>
    <span>Venues Hamburg</span><span>${on(src.venues)}</span>
    <span>Resident Advisor</span><span>${on(src.residentAdvisor)}</span>
    <span>Ticketmaster</span><span>${on(src.ticketmaster)}</span>
    <span>Region</span><span>${esc(S.city.name)}, ${S.radius >= 99999 ? 'überall' : S.radius + ' km'}</span>
    <span>Ausgeblendet</span><span>${S.muted.size} Artists ${S.muted.size ? '<button class="pill" id="unmute">Alle zeigen</button>' : ''}</span>
  </div></div>
  <div class="panel" style="--c:var(--taupe)"><h2>Push aufs Handy</h2>
    <p>Neue Konzerte und die Erinnerung am Vortag kommen über die kostenlose App <b>ntfy</b>.</p>
    <ol><li>ntfy aus dem App Store installieren.</li>
      <li>Den geheimen Kanalnamen abonnieren, der im Repo als Secret <code>NTFY_TOPIC</code> hinterlegt ist.</li>
      <li>Die GitHub Action meldet sich einmal täglich am Morgen.</li></ol>
    <p>Städte und Schwellen für Push stehen in <code>config.json</code>.</p></div>
  <div class="panel" style="--c:var(--pink)"><h2>Kalender-Abo</h2>
    <p>Alle Konzerte in deiner Region und deine Top 25 überall, mit Erinnerung am Vortag.</p>
    <div class="row"><a class="pill dark" href="${esc(webcal)}">Abonnieren</a><button class="pill" id="copyIcs">Link kopieren</button></div>
    <p>iPhone: Einstellungen › Kalender › Accounts › Abonnierter Kalender › „Hinweise entfernen“ aus.</p></div>
  <div class="panel" style="--c:var(--peri)"><h2>Browser-Hinweis</h2>
    <p>Meldet beim Öffnen, wenn seit dem letzten Besuch Konzerte dazugekommen sind.</p>
    <button class="pill" id="notif">${'Notification' in window && Notification.permission === 'granted' ? 'Aktiv' : 'Erlauben'}</button></div>
  <div class="panel" style="--c:var(--olive)"><h2>Mediathek</h2>
    <p>Musik-App am Mac: Ablage › Mediathek › Mediathek exportieren. Datei hier ablegen. Die Bewertung wird sofort übernommen.
    Für die tägliche Suche die erzeugte <code>artists.json</code> im Repo unter <code>data/</code> ersetzen.</p>
    <label class="drop" id="drop">Mediathek.xml ablegen oder tippen<input type="file" accept=".xml,text/xml" hidden id="file"></label>
    <div id="importOut"></div></div>
  <div class="panel" style="--c:var(--mint)"><h2>Lokale Daten</h2>
    <p>Merkliste, Ausblendungen und Region liegen nur in diesem Browser.</p>
    <button class="pill" id="reset">Zurücksetzen</button></div>
  </div>`;
  $('#unmute', v)?.addEventListener('click', () => { S.muted.clear(); store.set('muted', []); render(); });
  $('#copyIcs', v).onclick = () => navigator.clipboard?.writeText(webcal).then(() => toast('Link kopiert'), () => toast(webcal));
  $('#notif', v).onclick = async () => {
    if (!('Notification' in window)) return toast('Nicht unterstützt');
    const p = await Notification.requestPermission(); toast(p === 'granted' ? 'Aktiv' : 'Nicht erlaubt'); render();
  };
  $('#reset', v).onclick = () => {
    if (!confirm('Merkliste, Ausblendungen und Region zurücksetzen?')) return;
    ['starred', 'muted', 'city', 'radius', 'tier', 'localArtists'].forEach(store.del);
    location.reload();
  };
  const drop = $('#drop', v), file = $('#file', v), out = $('#importOut', v);
  const handle = async f => {
    out.innerHTML = '<p>Lese Mediathek…</p>';
    const list = libraryToArtists(await f.text());
    if (!list.length) { out.innerHTML = '<p>Keine Songs gefunden. Ist das die exportierte Mediathek.xml?</p>'; return; }
    store.set('localArtists', list);
    out.innerHTML = `<p><b>${list.length} Artists übernommen.</b></p>`;
    const b = document.createElement('button'); b.className = 'pill dark'; b.textContent = 'artists.json laden';
    b.onclick = () => download('artists.json', JSON.stringify({ generated: new Date().toISOString(), artists: list }), 'application/json');
    out.append(b);
    S.artists = list;
  };
  file.onchange = () => file.files[0] && handle(file.files[0]);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); e.dataTransfer.files[0] && handle(e.dataTransfer.files[0]); };
}

function notifyNew() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const n = filter(S.data.events).filter(isNew);
  if (!n.length) return;
  const top = n.sort((a, b) => (b.score || 0) - (a.score || 0))[0];
  try { new Notification(`${n.length} neue Konzerte`, { body: `${top.artist} · ${short(top.date)} · ${top.city}`, icon: 'assets/icon-180.png' }); } catch {}
}

// ---------- Stadt ----------
function cityDialog() {
  const dlg = $('#cityDlg');
  const pick = (name, lat, lon) => {
    S.city = { name, lat: +lat, lon: +lon }; store.set('city', S.city);
    dlg.close(); header(); S.sel = -1; render(); toast(name);
  };
  const box = $('#presets'); box.innerHTML = '';
  for (const [n, la, lo] of PRESETS) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pill' + (n === S.city.name ? ' dark' : ''); b.textContent = n;
    b.onclick = () => pick(n, la, lo); box.append(b);
  }
  const loc = document.createElement('button'); loc.type = 'button'; loc.className = 'pill'; loc.textContent = '⌖ Mein Standort';
  loc.onclick = () => navigator.geolocation?.getCurrentPosition(p => pick('Mein Standort', p.coords.latitude, p.coords.longitude), () => toast('Standort nicht verfügbar'));
  box.append(loc);
  $('#cityResults').innerHTML = '';
  $('#citySearch').onclick = async () => {
    const q = $('#cityQ').value.trim(); if (!q) return;
    $('#cityResults').innerHTML = '<p>Suche…</p>';
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=de&featureType=city&q=${encodeURIComponent(q)}`).then(r => r.json());
      $('#cityResults').innerHTML = r.length ? '' : '<p>Nichts gefunden</p>';
      for (const x of r) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'pill';
        b.textContent = x.display_name.split(',').slice(0, 3).join(',');
        b.onclick = () => pick(x.display_name.split(',')[0], x.lat, x.lon);
        $('#cityResults').append(b);
      }
    } catch { $('#cityResults').innerHTML = '<p>Suche nicht erreichbar</p>'; }
  };
  $('#cityQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#citySearch').click(); } };
  dlg.showModal();
}

// ---------- Bedienung ----------
$$('.tabs button').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; S.sel = -1; render(); scrollTo({ top: 0 }); });
$$('#tier button').forEach(b => b.onclick = () => { S.tier = +b.dataset.v; store.set('tier', S.tier); S.sel = -1; render(); });
let qt; $('#q').oninput = e => { clearTimeout(qt); qt = setTimeout(() => { S.q = e.target.value; S.sel = -1; render(); }, 120); };
$('#radius').onchange = e => { S.radius = +e.target.value; store.set('radius', S.radius); S.sel = -1; render(); };
$('#cityBtn').onclick = cityDialog;
$('#first').onclick = () => select(0, false, true);
$('#prev').onclick = () => select(S.sel - 1, false, true);
$('#next').onclick = () => select(S.sel + 1, false, true);
$('#find').onclick = () => {
  const box = $('#searchBox'); box.hidden = !box.hidden;
  if (!box.hidden) $('#q').focus(); else if (S.q) { $('#q').value = ''; S.q = ''; render(); }
};

load();
