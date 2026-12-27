// Synchronisation (GitHub Action 4×/jour, ou à la main : npm run sync)
// FSGT : API de volley34.fr ; FFVB : ffvbbeach.org.
// Produit : data/saison-XXXX.json, data/resultats-XXXX.json, data/salles.json, data/meta.json, ics/*.ics
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_URL, norm, cleanSpaces, parseNetDate, parisParts, todayParis, saisonCourante, saisonLabel, construireICS, daysBetween } from '../js/core.js';
import { construireAnnuaire } from './gymnases.mjs';
import { decouvrir, chargerEquipe, geocoder, poulesEntite, capturerPoule } from './ffvb.mjs';
import { VOLLEY34, resultatsVolley34 } from './volley34-resultats.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const ICS = path.join(ROOT, 'ics');
const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
const writeJson = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 1) + '\n');
const writeIfChanged = (f, s) => { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== s) { fs.writeFileSync(f, s); return true; } return false; };

const saison = Number(process.argv.find(a => /^\d{4}$/.test(a))) || saisonCourante();
const saisonFfvb = `${saison - 1}/${saison}`;
const aujourdhui = todayParis();
console.log(`Saison ${saisonLabel(saison)}`);
fs.mkdirSync(ICS, { recursive: true });

const config = readJson(path.join(DATA, 'config.json'), null);
const fSaison = path.join(DATA, `saison-${saison}.json`);
const fResultats = path.join(DATA, `resultats-${saison}.json`);
const fSalles = path.join(DATA, 'salles.json');
const fPoules = path.join(DATA, 'poules-ffvb.json');
const avant = readJson(fSaison, { equipes: [], matchs: [] });
const resultatsAvant = readJson(fResultats, { equipes: {} }).equipes;
const salles = new Map(readJson(fSalles, []).map(s => [s.code, s]));
const verif = readJson(path.join(DATA, 'salles-verif.json'), {});

// ---------- volley34 (FSGT) ----------
async function post(service, body) {
  for (let essai = 1; ; essai++) {
    try {
      const r = await fetch(`${VOLLEY34}/WebServices/${service}`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()).d;
    } catch (e) {
      if (essai >= 3) throw new Error(`${service} : ${e.message}`);
      await new Promise(res => setTimeout(res, 3000 * essai));
    }
  }
}
let v34 = null;
async function volley34() {
  if (v34) return v34;
  const gymnases = (await post('Gymnases.asmx/GetMapsMarker', '')).map(g => {
    const [lat, lon] = String(g.GPS || '').split('|').map(Number);
    return { code: `V34-${g.GymnaseCode}`, nom: cleanSpaces(g.NomComplet), nomSimple: cleanSpaces(g.Nom), adresse: cleanSpaces(g.Adresse).replace(/,+$/, ''), cp: g.CP, ville: cleanSpaces(g.Ville), lat: lat || null, lon: lon || null, verification: 'Base des gymnases de volley34.fr' };
  });
  const events = [];
  // volley34 range les matchs à leur date retenue (FinalDate) : on lit aussi l'année d'avant (dates mal saisies)
  for (let i = 0; i < 24; i++) {
    const m = ((8 + i) % 12) + 1, y = saison - 2 + Math.floor((8 + i) / 12);
    events.push(...await post('Calendriers.asmx/GetCalendar', `{ month:${m}, year:${y}, match:true, tournoi:true, federaux:true, reunion:true, autre:true, saison: ${saison}, equipeCode:""}`));
  }
  const vus = new Set();
  return (v34 = { gymnases, events: events.filter(e => e.CalendarEventType === 'M' && e.MatchCode && !vus.has(e.MatchCode) && vus.add(e.MatchCode)) });
}
const COMP_FSGT = { CH: 'Championnat FSGT', CO: 'Coupe Robert Potier' };

async function chargerFsgt(eq) {
  const { gymnases, events } = await volley34();
  const gymParNom = new Map(gymnases.map(g => [norm(g.nom), g]));
  const cible = norm(eq.nom);
  const matchs = events.filter(e => norm(e.NomLocaux) === cible || norm(e.NomVisiteurs) === cible).map(e => {
    // FinalDate = date retenue après report ; CalendarEventStartDate = date d'origine
    const origine = parseNetDate(e.CalendarEventStartDate);
    let debut = parseNetDate(e.FinalDate || e.CalendarEventStartDate), douteux = false;
    // date antérieure à la saison = faute de frappe d'année sur volley34 : ramenée dans la saison et signalée
    if (parisParts(debut).date < `${saison - 1}-08-01`) { debut = new Date(debut); debut.setFullYear(debut.getFullYear() + 1); douteux = true; }
    const { date, heure } = parisParts(debut);
    const lieu = cleanSpaces(e.CalendarEventPlace);
    const g = gymParNom.get(norm(lieu));
    if (g) salles.set(g.code, { ...g, ...(verif[g.code] || {}) });
    return {
      code: e.MatchCode, equipe: eq.id, competition: COMP_FSGT[e.TypeCompetition] || 'FSGT', date, heure,
      dom: cleanSpaces(e.NomLocaux), ext: cleanSpaces(e.NomVisiteurs), domicile: norm(e.NomLocaux) === cible,
      lieu, salle: g ? g.code : null, scores: [],
      reporte: !!e.MatchReporte || +debut !== +origine, dateOrigine: parisParts(origine).date, ...(douteux ? { dateDouteuse: true } : {}),
    };
  });
  // résultats et classements (pages publiques), rattachés aux matchs du calendrier
  const entrees = (await resultatsVolley34([eq.nom])).get(cible) || [];
  for (const en of entrees) {
    const pris = new Set();
    for (const r of en.matchs) {
      const m = matchs.find(x => !pris.has(x.code) && norm(x.dom) === norm(r.dom) && norm(x.ext) === norm(r.ext));
      if (!m) continue;
      pris.add(m.code);
      Object.assign(r, { code: m.code, date: m.date });
      if (r.sd != null) m.scores = [{ dom: r.dom, ext: r.ext, sd: r.sd, se: r.se, detail: r.detail }];
    }
    en.matchs.sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.journee.localeCompare(b.journee, 'fr', { numeric: true }));
    // autres matchs de la poule : limités aux équipes du classement, datés avec le calendrier volley34
    const noms = new Set(en.classement.map(r => norm(r.nom)));
    en.autres = (en.autres || []).filter(m => !noms.size || (noms.has(norm(m.dom)) && noms.has(norm(m.ext))));
    for (const m of en.autres) {
      const e = events.find(x => norm(x.NomLocaux) === norm(m.dom) && norm(x.NomVisiteurs) === norm(m.ext));
      if (e) { m.code = e.MatchCode; m.date = parisParts(parseNetDate(e.FinalDate || e.CalendarEventStartDate)).date; }
    }
  }
  return { matchs, resultats: entrees, nomsFed: [eq.nom] };
}

// ---------- Phases terminées (FFVB) ----------
// Au changement de phase, la FFVB vide les pages de l'ancienne poule (ex. CFC puis CFE) : ses matchs, résultats et
// classement sont archivés dans data/ffvb-archives-<saison>.json, puis ajoutés à la phase en cours.
const fArchives = path.join(DATA, `ffvb-archives-${saison}.json`);
const archives = readJson(fArchives, { saison, equipes: {} });
let archivesModifiees = false;
const pouleDuMatch = m => /^[A-Z0-9]{3}/.exec(m.code || '')?.[0];
const pouleDuResultat = en => /[?&]poule=([A-Z0-9]+)/.exec(en.source || '')?.[1];
function avecPhasesTerminees(eq, r, prec, poulesActuelles) {
  const actuelles = new Set(poulesActuelles.map(p => p.poule).filter(Boolean));
  const arch = archives.equipes[eq.id] ||= {};
  // poules présentes dans les données précédentes mais plus suivies : archivées (une seule fois)
  const anciennes = new Set([...prec.resultats.map(pouleDuResultat), ...prec.matchs.filter(m => !m.tour).map(pouleDuMatch)].filter(p => p && !actuelles.has(p)));
  for (const p of anciennes) {
    if (arch[p]) continue;
    const ms = prec.matchs.filter(m => !m.tour && pouleDuMatch(m) === p);
    const rs = prec.resultats.filter(en => pouleDuResultat(en) === p);
    if (!ms.length && !rs.length) continue;
    arch[p] = { archive: aujourdhui, nomsFed: prec.nomsFed, matchs: ms, resultats: rs };
    archivesModifiees = true;
    console.log(`${eq.id} : poule ${p} terminée, archivée (${ms.length} matchs)`);
  }
  // ajout des phases archivées à la phase en cours (phase en cours d'abord)
  const out = { matchs: [...r.matchs], resultats: [...r.resultats], nomsFed: [...r.nomsFed] };
  for (const [p, a] of Object.entries(arch)) {
    if (actuelles.has(p)) continue;
    const codes = new Set(out.matchs.map(m => m.code));
    out.matchs.push(...a.matchs.filter(m => !codes.has(m.code)));
    out.resultats.push(...a.resultats.filter(en => !out.resultats.some(x => x.source === en.source)).map(en => ({ ...en, termine: true })));
    for (const n of a.nomsFed) if (!out.nomsFed.includes(n)) out.nomsFed.push(n);
  }
  return out;
}

// ---------- Toutes les équipes ----------
let pdfjs = null;
const poulesCache = readJson(fPoules, {});
const poulesAJour = poulesCache.saison === saison && poulesCache.verifie === aujourdhui;
const poules = { saison, verifie: aujourdhui, equipes: { ...(poulesCache.saison === saison ? poulesCache.equipes : {}) } };
const equipes = [], matchs = [], resultats = {};
for (const eq of config.equipes) {
  const prec = { matchs: avant.matchs.filter(m => m.equipe === eq.id), nomsFed: avant.equipes.find(e => e.id === eq.id)?.nomsFed || [], resultats: resultatsAvant[eq.id] || [] };
  let r = prec;
  try {
    if (eq.fed === 'FFVB') {
      pdfjs ||= (await import('pdfjs-dist/legacy/build/pdf.js')).default;
      // les poules changent entre les phases : redécouverte une fois par jour
      if (!poulesAJour || !poules.equipes[eq.id]?.length) {
        const trouvees = await decouvrir(eq, saisonFfvb);
        if (trouvees.length) poules.equipes[eq.id] = trouvees;
      }
      r = await chargerEquipe(eq, poules.equipes[eq.id] || [], { saisonFfvb, salles, pdfjs });
    } else r = await chargerFsgt(eq);
    if (!r.matchs.length && prec.matchs.length) { console.warn(`${eq.id} : aucun match trouvé, données précédentes conservées`); r = prec; }
    if (eq.fed === 'FFVB' && r !== prec) r = avecPhasesTerminees(eq, r, prec, poules.equipes[eq.id] || []);
    console.log(`${eq.id} : ${r.matchs.length} matchs, ${r.matchs.filter(m => m.scores.length).length} joués${eq.fed === 'FFVB' ? ` (${(poules.equipes[eq.id] || []).map(p => p.poule || p.division).join(', ')})` : ''}`);
  } catch (e) {
    console.warn(`${eq.id} indisponible, données précédentes conservées : ${e.message}`);
  }
  const personnes = config.personnes.filter(p => p.equipes.includes(eq.id)).map(p => p.id);
  equipes.push({ id: eq.id, fed: eq.fed, court: eq.court, libelle: eq.libelle, personnes, nomsFed: r.nomsFed });
  matchs.push(...r.matchs);
  if (r.resultats.length) resultats[eq.id] = r.resultats;
}
writeJson(fPoules, poules);
if (archivesModifiees) writeJson(fArchives, archives);

// ---------- Toutes les poules des phases en cours (une fois par jour, ou avec --poules) ----------
// Gardées dans data/ffvb-poules-<saison>.json : quand la FFVB vide les pages d'une phase terminée, l'appli peut encore
// montrer la poule de brassage de n'importe quel adversaire. Une capture n'en remplace jamais une plus complète.
const fToutes = path.join(DATA, `ffvb-poules-${saison}.json`);
const toutes = readJson(fToutes, { saison, poules: {} });
if (toutes.verifie !== aujourdhui || process.argv.includes('--poules')) {
  const attendre = ms => new Promise(r => setTimeout(r, ms));
  const joues = x => x?.matchs.length || 0;
  const listees = new Set(), entitesLues = new Set();
  for (const eq of config.equipes.filter(e => e.fed === 'FFVB' && e.poules)) {
    let ps;
    try { ps = await poulesEntite(eq, saisonFfvb); } catch (e) { console.warn(`Poules ${eq.codent} indisponibles : ${e.message}`); continue; }
    entitesLues.add(eq.codent);
    for (const p of ps) {
      const cle = `${eq.codent}|${p}`;
      if (listees.has(cle)) continue;
      listees.add(cle);
      try {
        const c = await capturerPoule(eq.codent, p, saisonFfvb);
        const a = toutes.poules[cle];
        if (c && (!a || joues(c) >= joues(a))) toutes.poules[cle] = c;
        else if (!c && a && !a.terminee) a.terminee = aujourdhui; // page vidée : phase terminée, capture gardée
      } catch (e) { console.warn(`Poule ${cle} indisponible : ${e.message}`); }
      await attendre(800); // la FFVB répond « 429 » si on enchaîne trop vite
    }
  }
  // journée comptée seulement si la FFVB a répondu (sinon nouvel essai au passage suivant)
  if (entitesLues.size) toutes.verifie = aujourdhui;
  // poules qui ne sont plus listées par leur entité : phase terminée
  for (const [cle, a] of Object.entries(toutes.poules)) if (!listees.has(cle) && entitesLues.has(cle.split('|')[0]) && !a.terminee) a.terminee = aujourdhui;
  writeIfChanged(fToutes, JSON.stringify({ saison, verifie: toutes.verifie, poules: Object.fromEntries(Object.entries(toutes.poules).sort(([x], [y]) => x.localeCompare(y))) }) + '\n');
  console.log(`Poules FFVB enregistrées : ${Object.keys(toutes.poules).length} (${Object.values(toutes.poules).filter(a => a.terminee).length} terminées)`);
}

// ---------- Salles : corrections manuelles, puis localisation des nouvelles ----------
// salle annoncée par la FFVB mais absente de l'annuaire du club (ex. « Villeveyrac » pour Gigean) :
// fiche de data/salles-verif.json retrouvée par son nom FFVB (nomsFfvb)
for (const m of matchs) {
  if (m.salle || !m.lieu) continue;
  const nomSalle = norm(m.lieu.replace(/\s*\(.*\)$/, ''));
  const code = Object.keys(verif).find(k => verif[k].nomsFfvb?.some(n => norm(n) === nomSalle));
  if (code) { if (!salles.has(code)) salles.set(code, { code }); m.salle = code; }
}
for (const s of salles.values()) if (verif[s.code]) { const { nomsFfvb, ...c } = verif[s.code]; Object.assign(s, c); }
const motsSalle = t => cleanSpaces(String(t)).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 5 && !/^(gymnase|salle|halle|halles|sports|palais|complexe|sportif)$/.test(w));
for (const s of salles.values()) {
  if (!s.aLocaliser) continue;
  delete s.aLocaliser;
  // même salle dans la base volley34 (GPS vérifié) ?
  const g = v34?.gymnases.find(g => g.lat && norm(g.ville) === norm(s.ville) && motsSalle(g.nom).some(w => motsSalle(s.nom).includes(w)));
  Object.assign(s, g ? { lat: g.lat, lon: g.lon, verification: `Adresse de l'annuaire FFVB ; GPS de volley34 (${g.nom})` } : await geocoder(s));
}
writeIfChanged(fSalles, JSON.stringify([...salles.values()].sort((a, b) => a.code.localeCompare(b.code)), null, 1) + '\n');

// ---------- Date de dernière modification de chaque match (DTSTAMP des agendas) ----------
// lieu affiché : nom de salle corrigé à la main (data/salles-verif.json) s'il existe
for (const m of matchs) { const c = verif[m.salle]; if (c?.nom) m.lieu = `${c.nom} (${c.ville || salles.get(m.salle)?.ville || ''})`; }
const empreinte = m => JSON.stringify([m.date, m.heure, m.lieu, m.dom, m.ext, m.scores]);
const ancien = new Map(avant.matchs.map(m => [`${m.equipe}|${m.code}`, m]));
for (const m of matchs) {
  const a = ancien.get(`${m.equipe}|${m.code}`);
  m.maj = a && empreinte(a) === empreinte(m) ? a.maj : aujourdhui;
}
matchs.sort((a, b) => (a.date + (a.heure || '99')).localeCompare(b.date + (b.heure || '99')));

const changeSaison = writeIfChanged(fSaison, JSON.stringify({ saison, equipes, matchs }, null, 1) + '\n');
writeIfChanged(fResultats, JSON.stringify({ saison, equipes: resultats }, null, 1) + '\n');

// ---------- Agendas : un pour la famille, un par personne ----------
const sallesMap = new Map([...salles.values()].map(s => [s.code, s]));
const equipesMap = new Map(equipes.map(e => [e.id, e]));
const prenoms = id => config.personnes.filter(p => p.equipes.includes(id)).map(p => p.prenom).join(' & ');
const base = { salles: sallesMap, equipes: equipesMap, prenoms };
// agenda famille : sans les équipes suivies seulement par des « hors famille » (Amis)
const equipesFamille = new Set(config.personnes.filter(p => !p.horsFamille).flatMap(p => p.equipes));
writeIfChanged(path.join(ICS, 'famille.ics'), construireICS({ ...base, nom: 'Volley · famille', matchs: matchs.filter(m => equipesFamille.has(m.equipe)), avecPrenom: true }));
for (const p of config.personnes) {
  const ics = construireICS({ ...base, nom: `Volley · ${p.prenom}`, matchs: matchs.filter(m => p.equipes.includes(m.equipe)) });
  // anciens agendas (ex. matthieu.ics et aude.ics, regroupés dans parents.ics) : toujours publiés pour les abonnements existants
  for (const f of [p.id, ...(p.anciensIcs || [])]) writeIfChanged(path.join(ICS, `${f}.ics`), ics);
  // sous-menu par équipe (Amis) : un agenda par équipe en plus
  if (p.parEquipe) for (const id of p.equipes) {
    const eq = equipesMap.get(id);
    if (eq) writeIfChanged(path.join(ICS, `equipe-${id}.ics`), construireICS({ ...base, nom: `Volley · ${eq.court} (${eq.libelle})`, matchs: matchs.filter(m => m.equipe === id) }));
  }
}

// ---------- Annuaire des gymnases (11, 30, 34, 48, 66) : une fois par semaine, ou avec --gymnases ----------
const fGym = path.join(DATA, 'gymnases.json');
let gymnasesMaj = readJson(path.join(DATA, 'meta.json'), {}).gymnasesMaj;
if (!fs.existsSync(fGym) || !gymnasesMaj || daysBetween(gymnasesMaj, aujourdhui) >= 7 || process.argv.includes('--gymnases')) {
  try {
    pdfjs ||= (await import('pdfjs-dist/legacy/build/pdf.js')).default;
    const fGeo = path.join(DATA, 'geocodage.json');
    const geo = new Map(Object.entries(readJson(fGeo, {})));
    const annuaire = await construireAnnuaire({ pdfjs, gymsV34: (await volley34()).gymnases, geo, corrections: verif });
    writeIfChanged(fGeo, JSON.stringify(Object.fromEntries([...geo].sort(([a], [b]) => a.localeCompare(b))), null, 1) + '\n');
    if (annuaire.length) {
      writeIfChanged(fGym, JSON.stringify(annuaire, null, 1) + '\n');
      gymnasesMaj = aujourdhui;
      console.log(`Annuaire : ${annuaire.length} gymnases`);
    }
  } catch (e) {
    console.warn(`Annuaire des gymnases indisponible, précédent conservé : ${e.message}`);
  }
}

// ---------- Méta ----------
const fMeta = path.join(DATA, 'meta.json');
const meta = readJson(fMeta, {});
Object.assign(meta, { saisonCourante: saison, derniereVerif: aujourdhui, site: SITE_URL, gymnasesMaj });
if (changeSaison || !meta.derniereMaj) meta.derniereMaj = aujourdhui;
writeJson(fMeta, meta);
console.log(`${matchs.length} matchs, ${salles.size} salles, ${Object.keys(resultats).length} équipes avec résultats.`);
