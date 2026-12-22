// Nutzung: node scripts/import-library.mjs Pfad/zur/Mediathek.xml
// Schreibt data/artists.json (Ranking aller Artists).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { libraryToArtists } from '../assets/library.js';

const file = process.argv[2];
if (!file) {
  console.error('Bitte Pfad zur Mediathek.xml angeben.');
  process.exit(1);
}
const artists = libraryToArtists(await readFile(file, 'utf8'));
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../data/artists.json', import.meta.url),
  JSON.stringify({ generated: new Date().toISOString(), artists }, null, 0)
);
console.log(`${artists.length} Artists gespeichert. Top 10:`);
for (const a of artists.slice(0, 10)) console.log(`#${a.rank} ${a.name}  score ${a.score}  (${a.plays} Plays, ${a.tracks} Songs)`);
