import { writeFile, mkdir } from 'node:fs/promises';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const urls = {
  mojo: 'https://www.mojo.de/', grossefreiheit: 'https://www.grossefreiheit36.de/', uebel: 'https://www.uebelundgefaehrlich.com/',
  knust: 'https://www.knusthamburg.de/', molotow: 'https://www.molotowclub.com/', docks: 'https://www.docks-prinzenbar.de/',
  markthalle: 'https://www.markthalle-hamburg.de/', gruenspan: 'https://www.gruenspan.de/', fabrik: 'https://www.fabrik.de/',
  sporthalle: 'https://www.sporthallehamburg.de/', barclays: 'https://www.barclays-arena.de/events', inselpark: 'https://www.inselpark-arena.de/',
  elphi: 'https://www.elbphilharmonie.de/de/programm/', logo: 'https://www.logohamburg.de/', nochtspeicher: 'https://www.nochtspeicher.de/',
  hafenklang: 'https://www.hafenklang.org/', kampnagel: 'https://www.kampnagel.de/programm/', mehr: 'https://www.mehr.de/',
  kj: 'https://www.kj.de/', kj_konzerte: 'https://www.kj.de/konzerte', fkp: 'https://www.fkpscorpio.com/de/tourneen',
  mvp: 'https://www.mvp.de/hamburg/veranstaltungen/', mvp_konzerte: 'https://www.mvp.de/hamburg/konzerte/',
  regioactive: 'https://www.regioactive.de/events/hamburg', stadtpark: 'https://www.stadtparkopenair.de/',
  uebel_prog: 'https://www.uebelundgefaehrlich.com/programm/', bahnhofpauli: 'https://www.bahnhof-pauli.de/',
  knust_prog: 'https://www.knusthamburg.de/programm/', mojo_prog: 'https://www.mojo.de/programm/', gf_prog: 'https://www.grossefreiheit36.de/programm/',
  hamburgde: 'https://www.hamburg.de/kultur/konzerte/', eventim_hh: 'https://www.eventim.de/city/hamburg-7/',
  ra_web: 'https://ra.co/events/de/hamburg'
};
await mkdir('probe-out', { recursive: true });
const summary = {};
for (const [k, u] of Object.entries(urls)) {
  try {
    const r = await fetch(u, { headers: { 'user-agent': UA, 'accept-language': 'de-DE,de;q=0.9', accept: 'text/html,application/xhtml+xml,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const t = await r.text();
    summary[k] = { status: r.status, url: r.url, len: t.length, jsonld: (t.match(/application\/ld\+json/g) || []).length,
      events: (t.match(/"@type"\s*:\s*"(Music)?Event"/g) || []).length,
      feeds: [...new Set((t.match(/href="[^"]*\.(ics|rss|xml)[^"]*"|href="[^"]*(feed|ical|webcal)[^"]*"/gi) || []))].slice(0, 6),
      nextData: t.includes('__NEXT_DATA__'), wpJson: t.includes('wp-json') };
    await writeFile(`probe-out/${k}.html`, t.slice(0, 700000));
  } catch (e) { summary[k] = { error: String(e).slice(0, 200) }; }
}
const gql = async (name, body) => {
  try {
    const r = await fetch('https://ra.co/graphql', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA, referer: 'https://ra.co/events/de/hamburg', origin: 'https://ra.co', 'ra-content-language': 'en' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const t = await r.text(); summary[name] = { status: r.status, len: t.length }; await writeFile(`probe-out/${name}.json`, t.slice(0, 400000));
  } catch (e) { summary[name] = { error: String(e).slice(0, 200) }; }
};
await gql('ra_area', { query: 'query { areas(searchTerm: "hamburg", limit: 5) { id name urlName country { name urlCode } } }' });
await gql('ra_events', { operationName: 'GET_EVENT_LISTINGS', variables: { filters: { areas: { eq: 177 }, listingDate: { gte: new Date().toISOString().slice(0,10) } }, pageSize: 20, page: 1 },
  query: 'query GET_EVENT_LISTINGS($filters: FilterInputDtoInput, $pageSize: Int, $page: Int) { eventListings(filters: $filters, pageSize: $pageSize, page: $page) { data { id listingDate event { id title date startTime contentUrl isTicketed venue { name area { name } } artists { name } } } totalResults } }' });
await writeFile('probe-out/summary.json', JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
