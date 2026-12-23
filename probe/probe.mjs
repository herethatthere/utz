import { writeFile, mkdir } from 'node:fs/promises';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const urls = {
  gf_events: 'https://grossefreiheit36.de/events',
  markthalle_wp: 'https://markthalle-hamburg.de/wp-json/wp/v2/types',
  markthalle_k: 'https://markthalle-hamburg.de/wp-json/wp/v2/konzerte?per_page=5',
  mojo_wp: 'https://www.mojo.de/wp-json/wp/v2/types',
  knust_wp: 'https://knusthamburg.de/wp-json/wp/v2/types',
  logo_prog: 'https://www.logohamburg.de/programm/',
  uebel_all: 'https://www.uebelundgefaehrlich.com/veranstaltungen/',
  barclays_p2: 'https://www.barclays-arena.de/events?page=2',
  docks2: 'https://www.docksfreiheit36.de/', sporthalle2: 'https://sporthallehamburg.de/', inselpark2: 'https://www.inselparkhalle.de/',
  molotow2: 'https://molotowclub.com/programm/'
};
await mkdir('probe-out2', { recursive: true });
const summary = {};
for (const [k, u] of Object.entries(urls)) {
  try {
    const r = await fetch(u, { headers: { 'user-agent': UA, 'accept-language': 'de-DE,de;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    const t = await r.text(); summary[k] = { status: r.status, url: r.url, len: t.length };
    await writeFile(`probe-out2/${k}.txt`, t.slice(0, 600000));
  } catch (e) { summary[k] = { error: String(e).slice(0, 200) }; }
}
const gql = async (name, body) => {
  try {
    const r = await fetch('https://ra.co/graphql', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA, referer: 'https://ra.co/events/de/hamburg', origin: 'https://ra.co', 'ra-content-language': 'en' }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
    const t = await r.text(); summary[name] = { status: r.status, len: t.length }; await writeFile(`probe-out2/${name}.json`, t.slice(0, 500000));
  } catch (e) { summary[name] = { error: String(e).slice(0, 200) }; }
};
const today = new Date().toISOString().slice(0, 10);
await gql('ra_hh', { variables: { filters: { areas: { eq: 148 }, listingDate: { gte: today } }, pageSize: 100, page: 1 },
  query: 'query Q($filters: FilterInputDtoInput, $pageSize: Int, $page: Int) { eventListings(filters: $filters, pageSize: $pageSize, page: $page) { data { event { id title date startTime contentUrl isTicketed cost attending venue { name address area { name } } artists { name } } } totalResults } }' });
await gql('ra_tickets', { variables: { filters: { areas: { eq: 148 }, listingDate: { gte: today } }, pageSize: 3, page: 1 },
  query: 'query Q($filters: FilterInputDtoInput, $pageSize: Int, $page: Int) { eventListings(filters: $filters, pageSize: $pageSize, page: $page) { data { event { id title tickets(queryType: AVAILABLE) { title priceRetail onSaleFrom validType } } } } }' });
await writeFile('probe-out2/summary.json', JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
