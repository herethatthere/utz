// Testdaten für: MOCK=1 DRY_RUN=1 node scripts/fetch-concerts.mjs
const round = +(process.env.MOCK_ROUND || 1);
const d = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(Date.now() + n * 864e5));
const venueHH = { name: 'Mojo Club', city: { name: 'Hamburg' }, country: { countryCode: 'DE' }, location: { latitude: '53.5496', longitude: '9.9659' } };
const venueB = { name: 'Columbiahalle', city: { name: 'Berlin' }, country: { countryCode: 'DE' }, location: { latitude: '52.4835', longitude: '13.3887' } };
const tm = {
  'Parra for Cuva': [[d(40), venueHH], ...(round > 1 ? [[d(90), venueB]] : [])],
  'Bilderbuch': round > 1 ? [[d(1), venueHH], [d(120), venueHH]] : [],
  'Leoniden': [['2027-04-10', { name: 'Sporthalle Hamburg', city: { name: 'Hamburg' }, country: { countryCode: 'DE' }, location: { latitude: '53.604', longitude: '10.001' } }]],
};
export default function mock(url) {
  const u = new URL(url);
  if (u.pathname.endsWith('/attractions.json')) {
    const kw = u.searchParams.get('keyword');
    return tm[kw] ? { _embedded: { attractions: [{ id: 'A-' + kw, name: kw }, { id: 'X', name: kw + ' Tribute' }] } } : {};
  }
  if (u.pathname.endsWith('/events.json')) {
    const name = u.searchParams.get('attractionId').slice(2);
    return { _embedded: { events: (tm[name] || []).map(([date, v], i) => ({
      id: name + i, name: name + ' Live', url: 'https://example.com/' + encodeURIComponent(name) + i,
      dates: { start: { localDate: date, localTime: '20:00:00' }, status: { code: name === 'Bilderbuch' && i === 1 ? 'offsale' : 'onsale' } },
      priceRanges: [{ min: 39.9, max: 64.5, currency: 'EUR' }],
      sales: { public: { startDateTime: name === 'Bilderbuch' && i === 1 ? new Date(Date.now() + 20 * 864e5).toISOString() : '2026-01-01T09:00:00Z' } },
      _embedded: { venues: [v], attractions: [{ name }] } })) } };
  }
  if (u.pathname.includes('/inventory-status/')) {
    return u.searchParams.get('events').split(',').map(id => ({ eventId: id, status: id === 'Parra for Cuva0' && round > 2 ? 'FEW_TICKETS_LEFT' : 'TICKETS_AVAILABLE' }));
  }
  if (u.hostname === 'rest.bandsintown.com') {
    const name = decodeURIComponent(u.pathname.split('/')[2]);
    if (name === 'Fakear' && round > 1) return [{ datetime: d(60) + 'T21:00:00', url: 'https://bit/1', venue: { name: 'Uebel & Gefährlich', city: 'Hamburg', country: 'Germany', latitude: '53.5566', longitude: '9.9686' }, offers: [{ type: 'Tickets', url: 'https://bit/t1', status: 'available' }], lineup: ['Fakear'] }];
    if (name === 'Leoniden') return [{ datetime: '2027-04-10T20:00:00', url: 'https://bit/2', venue: { name: 'Sporthalle', city: 'Hamburg', country: 'Germany', latitude: '53.604', longitude: '10.001' }, offers: [{ type: 'Tickets', url: 'https://bit/t2', status: 'sold out' }], lineup: ['Leoniden'] }];
    return [];
  }
  return null;
}
