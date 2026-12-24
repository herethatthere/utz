// Mediathek.xml (Apple Music / iTunes Export) -> Artist-Ranking.
// Läuft im Browser und in Node (ES-Modul, keine Abhängigkeiten).

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return String.fromCodePoint(code);
    }
    return ENTITIES[e] ?? m;
  });
}

// Minimaler Plist-Parser: reicht für das iTunes-XML-Format.
export function parsePlist(xml) {
  const re = /<(\/?)(dict|array|key|string|integer|real|date|data|true|false)(\s*\/)?>/g;
  let pos = 0;
  function next() {
    re.lastIndex = pos;
    const m = re.exec(xml);
    if (!m) return null;
    pos = re.lastIndex;
    return { close: !!m[1], tag: m[2], selfClose: !!m[3], end: re.lastIndex };
  }
  function text(tag) {
    const endTag = `</${tag}>`;
    const i = xml.indexOf(endTag, pos);
    const raw = xml.slice(pos, i);
    pos = i + endTag.length;
    return raw;
  }
  function value(tok) {
    switch (tok.tag) {
      case 'true': return true;
      case 'false': return false;
      case 'string': return tok.selfClose ? '' : decode(text('string'));
      case 'integer': return parseInt(text('integer'), 10);
      case 'real': return parseFloat(text('real'));
      case 'date': return text('date');
      case 'data': text('data'); return null;
      case 'array': {
        const arr = [];
        if (tok.selfClose) return arr;
        for (;;) {
          const t = next();
          if (!t || (t.close && t.tag === 'array')) return arr;
          arr.push(value(t));
        }
      }
      case 'dict': {
        const obj = {};
        if (tok.selfClose) return obj;
        for (;;) {
          const t = next();
          if (!t || (t.close && t.tag === 'dict')) return obj;
          const key = decode(text('key'));
          obj[key] = value(next());
        }
      }
    }
    return null;
  }
  const first = next();
  return first ? value(first) : null;
}

export function normName(s) {
  return String(s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
    .replace(/&/g, ' and ')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, '');
}

const VARIOUS = /^(verschiedene interpret|various artist|va$|unbekannte|unknown artist)/i;
const SPLIT = /\s+(?:&|feat\.?|ft\.?|featuring|x|with|vs\.?)\s+|,\s+/i;

function artistOf(t) {
  const albumArtist = t['Album Artist'];
  const artist = t['Artist'];
  if (t['Compilation'] || !albumArtist || VARIOUS.test(albumArtist)) return artist || albumArtist;
  return albumArtist;
}

function isMusic(t) {
  if (t['Podcast'] || t['Movie'] || t['TV Show'] || t['Music Video'] || t['Has Video']) return false;
  const kind = (t['Kind'] || '').toLowerCase();
  if (kind.includes('video') || kind.includes('hörbuch') || kind.includes('audiobook')) return false;
  return true;
}

// Liefert sortierte Artists mit Score 0-100.
// Score: 65 % Plays (log-skaliert), 35 % Songanzahl (log-skaliert), +bis zu 5 Punkte für Favoriten.
export function rankArtists(plist) {
  const tracks = Object.values(plist?.Tracks || {});
  const raw = new Map(); // name -> {name, plays, tracks, loved}
  for (const t of tracks) {
    if (!isMusic(t)) continue;
    const name = (artistOf(t) || '').trim();
    if (!name || VARIOUS.test(name)) continue;
    const a = raw.get(name) || { name, plays: 0, tracks: 0, loved: 0, top: null };
    const pc = t['Play Count'] || 0;
    if (t['Name'] && (!a.top || pc > a.top.plays)) a.top = { song: t['Name'], album: t['Album'] || '', plays: pc };
    a.plays += pc;
    a.tracks += 1;
    if (t['Loved'] || t['Favorited']) a.loved += 1;
    raw.set(name, a);
  }

  // Kollaborationen ("Mine & Fatoni") auf Einzel-Artists verteilen,
  // wenn mindestens ein Teil auch allein in der Mediathek vorkommt.
  const byNorm = new Map();
  for (const a of raw.values()) byNorm.set(normName(a.name), a);
  const merged = new Map();
  const add = (name, p) => {
    const k = normName(name);
    const a = merged.get(k) || { name, plays: 0, tracks: 0, loved: 0, top: null };
    a.plays += p.plays; a.tracks += p.tracks; a.loved += p.loved;
    if (p.top && (!a.top || p.top.plays > a.top.plays)) a.top = p.top;
    merged.set(k, a);
  };
  for (const a of raw.values()) {
    const parts = a.name.split(SPLIT).map(s => s.trim()).filter(Boolean);
    const known = parts.length > 1 && parts.some(p => byNorm.has(normName(p)) && normName(p) !== normName(a.name));
    if (known) for (const p of parts) add(byNorm.get(normName(p))?.name || p, a);
    else add(a.name, a);
  }

  const list = [...merged.values()].filter(a => normName(a.name).length > 0);
  const maxP = Math.max(1, ...list.map(a => a.plays));
  const maxT = Math.max(1, ...list.map(a => a.tracks));
  for (const a of list) {
    const p = Math.log1p(a.plays) / Math.log1p(maxP);
    const t = Math.log1p(a.tracks) / Math.log1p(maxT);
    a.score = Math.min(100, Math.round((65 * p + 35 * t + Math.min(5, a.loved)) * 10) / 10);
  }
  list.sort((x, y) => y.score - x.score || y.plays - x.plays);
  list.forEach((a, i) => {
    a.topSong = a.top?.song || null; a.topAlbum = a.top?.album || null; delete a.top;
    a.rank = i + 1;
    a.tier = a.rank <= 25 ? 'S' : a.rank <= 100 ? 'A' : a.rank <= 400 ? 'B' : 'C';
  });
  return list;
}

export function libraryToArtists(xmlText) {
  return rankArtists(parsePlist(xmlText));
}
