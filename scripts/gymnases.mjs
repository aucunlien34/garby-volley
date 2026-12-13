// Annuaire des gymnases de volley : Aude (11), Gard (30), Hérault (34), Lozère (48), Pyrénées-Orientales (66)
//  - FFVB : annuaires des clubs (PDF) du national, de la Ligue Occitanie et des comités départementaux
//  - FSGT : base des gymnases de volley34.fr (seul comité FSGT de la zone à publier ses salles)
// Seules les salles sont conservées : jamais les coordonnées des dirigeants.
import { norm, cleanSpaces, joliNom } from '../js/core.js';
import { annuaireEntite, geocoder, cleSalle } from './ffvb.mjs';

export const DEPARTEMENTS = { 11: 'Aude', 30: 'Gard', 34: 'Hérault', 48: 'Lozère', 66: 'Pyrénées-Orientales' };
const ENTITES = ['ABCCS', 'LILR', 'PTLR11', 'PTLR30', 'PTLR34', 'PTLR48', 'PTLR66'];

// distance en mètres (approximation équirectangulaire, suffisante à cette échelle)
const distance = (a, b) => {
  const k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
};

/**
 * gymsV34 : gymnases volley34 ({ nomSimple, adresse, cp, ville, lat, lon })
 * geo : Map code → { adresse, lat, lon, verification } (cache de géocodage, complété sur place)
 * corrections : { code: { nom?, adresse?, cp?, ville?, lat?, lon?, verification? } } (data/salles-verif.json)
 * Renvoie la liste des gymnases, doublons fusionnés.
 */
export async function construireAnnuaire({ pdfjs, gymsV34, geo, corrections = {} }) {
  const parCle = new Map();
  const ajouter = (s, fed, club) => {
    const dep = String(s.cp || '').slice(0, 2);
    if (!DEPARTEMENTS[dep] || !s.nom) return;
    const code = `${s.cp}-${cleSalle(s.nom)}`.slice(0, 70);
    let g = parCle.get(code);
    if (!g) {
      g = { code, nom: joliNom(s.nom), adresse: joliNom(s.adresse || ''), cp: String(s.cp), ville: joliNom(s.ville), dep, lat: null, lon: null, verification: '', feds: [], clubs: [], codes: [code] };
      parCle.set(code, g);
    }
    if (!g.feds.includes(fed)) g.feds.push(fed);
    if (club && !g.clubs.includes(club)) g.clubs.push(club);
    if (!g.adresse && s.adresse) g.adresse = joliNom(s.adresse);
    if (s.lat && !g.lat) Object.assign(g, { lat: s.lat, lon: s.lon, verification: s.verification || '' });
  };
  for (const g of gymsV34) ajouter({ ...g, nom: g.nomSimple, verification: 'GPS de volley34.fr' }, 'FSGT', null);
  for (const e of ENTITES) {
    try {
      const clubs = await annuaireEntite(e, pdfjs);
      for (const salles of clubs.values()) for (const s of salles) ajouter(s, 'FFVB', salles.club ? joliNom(salles.club) : null);
      console.log(`Annuaire ${e} : ${clubs.size} clubs`);
    } catch (err) {
      console.warn(`Annuaire ${e} indisponible : ${err.message}`);
    }
  }
  // localisation : cache de géocodage, sinon OpenStreetMap (1 requête/s)
  let nouveaux = 0;
  for (const g of parCle.values()) {
    if (g.lat) continue;
    const a = geo.get(g.code);
    if (a && a.adresse === g.adresse) { Object.assign(g, { lat: a.lat, lon: a.lon, verification: a.verification }); continue; }
    Object.assign(g, await geocoder(g));
    geo.set(g.code, { adresse: g.adresse, lat: g.lat, lon: g.lon, verification: g.verification });
    nouveaux++;
  }
  if (nouveaux) console.log(`Gymnases localisés : ${nouveaux}`);
  // doublons (noms différents d'un annuaire à l'autre), même code postal et :
  //  - même adresse, ou
  //  - une salle FFVB et un gymnase FSGT à moins de 150 m ;
  // ou même nom et même ville (code postal erroné)
  // (la seule proximité ne suffit pas : un géocodage approximatif rapproche des salles distinctes)
  const memeAdresse = (a, b) => norm(a.adresse).length > 5 && norm(a.adresse) === norm(b.adresse);
  const fedsDiff = (a, b) => a.feds.some(f => !b.feds.includes(f)) || b.feds.some(f => !a.feds.includes(f));
  const liste = [...parCle.values()].sort((a, b) => b.feds.length - a.feds.length || b.clubs.length - a.clubs.length);
  const gardes = [];
  for (const g of liste) {
    const d = gardes.find(x => (x.cp === g.cp && (memeAdresse(x, g) || (x.lat && g.lat && fedsDiff(x, g) && distance(x, g) < 150)))
      // même salle, même ville, code postal mal saisi dans un annuaire
      || (norm(x.ville) === norm(g.ville) && cleSalle(x.nom) === cleSalle(g.nom)));
    if (!d) { gardes.push(g); continue; }
    // le GPS de volley34 (vérifié) l'emporte sur un géocodage OpenStreetMap
    if (/volley34/.test(g.verification) && !/volley34/.test(d.verification)) Object.assign(d, { lat: g.lat, lon: g.lon, verification: g.verification });
    d.codes.push(...g.codes);
    for (const f of g.feds) if (!d.feds.includes(f)) d.feds.push(f);
    for (const c of g.clubs) if (!d.clubs.includes(c)) d.clubs.push(c);
    if (!d.autresNoms) d.autresNoms = [];
    if (norm(g.nom) !== norm(d.nom) && !d.autresNoms.includes(g.nom)) d.autresNoms.push(g.nom);
  }
  // corrections vérifiées à la main (sur le code de n'importe quelle salle fusionnée)
  for (const g of gardes) {
    const c = g.codes.map(k => corrections[k]).find(Boolean);
    if (c) { const { nomsFfvb, ...corr } = c; Object.assign(g, corr); }
    if (g.autresNoms) g.autresNoms = g.autresNoms.filter(n => norm(n) !== norm(g.nom));
    if (!g.autresNoms?.length) delete g.autresNoms;
    delete g.codes;
  }
  return gardes.sort((a, b) => a.dep.localeCompare(b.dep) || a.ville.localeCompare(b.ville, 'fr') || a.nom.localeCompare(b.nom, 'fr'))
    .map(g => ({ ...g, clubs: g.clubs.sort((a, b) => a.localeCompare(b, 'fr')) }));
}
