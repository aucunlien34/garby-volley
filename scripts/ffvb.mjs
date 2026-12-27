// Équipes FFVB suivies (comités, ligues, coupes de France jeunes) sur ffvbbeach.org
// Repris d'ASVG Créneaux, généralisé : une équipe = un numéro de club (+ numéro d'équipe éventuel),
// retrouvée dans les poules de son entité (les poules changent entre les phases).
import { norm, cleanSpaces, joliNom } from '../js/core.js';

const BASE = 'https://www.ffvbbeach.org/ffvbapp';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const latin1 = new TextDecoder('latin1');
const pause = ms => new Promise(r => setTimeout(r, ms));

async function http(url, body) {
  for (let essai = 1; ; essai++) {
    try {
      const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA }, body } : { headers: { 'User-Agent': UA } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (essai >= 3) throw new Error(`${url} : ${e.message}`);
      await pause(2000 * essai);
    }
  }
}
const texte = async (url, body) => latin1.decode(await (await http(url, body)).arrayBuffer());
const homes = new Map();
const home = codent => homes.get(codent) || homes.set(codent, texte(`${BASE}/resu/vbspo_home.php?codent=${codent}`)).get(codent);

async function exporterCsv(codent, poule, saisonFfvb, division = '') {
  const body = new URLSearchParams({ cal_saison: saisonFfvb, cal_codent: codent, cal_codpoule: poule, cal_coddiv: division, cal_codtour: '', typ_edition: 'E', type: 'RES', rech_equipe: '' });
  const brut = await texte(`${BASE}/resu/vbspo_calendrier_export.php`, body.toString());
  const lignes = brut.split(/\r?\n/).filter(l => l.trim());
  const entete = (lignes.shift() || '').split(';').map(h => h.trim());
  return lignes.map(l => { const c = l.split(';'); return Object.fromEntries(entete.map((h, i) => [h.replace(/^Entit.*/, 'Entite'), cleanSpaces(c[i])])); })
    .filter(l => l.Match && l.EQA_no && l.EQB_no && !/^x+$/i.test(l.EQA_nom) && !/^x+$/i.test(l.EQB_nom));
}

// Est-ce notre équipe ? (numéro de club, puis numéro d'équipe en fin de nom s'il est précisé)
const estNous = (eq, no, nom) => no === eq.club && (!eq.numero || new RegExp(`\\b${eq.numero}$`).test(cleanSpaces(nom)));
const ligneNous = (eq, l) => estNous(eq, l.EQA_no, l.EQA_nom) || estNous(eq, l.EQB_no, l.EQB_nom);

// ---------- Découverte des poules / divisions d'une équipe ----------
export async function decouvrir(eq, saisonFfvb) {
  const h = await home(eq.codent);
  const sais = saisonFfvb.replace('/', '\\/');
  const trouvees = [];
  if (eq.poules) {
    const re = new RegExp(`vbspo_calendrier\\.php\\?saison=${sais}&codent=${eq.codent}&poule=([A-Z0-9]+)`, 'g');
    const poules = [...new Set([...h.matchAll(re)].map(m => m[1]))].filter(p => new RegExp(eq.poules).test(p));
    for (const poule of poules) {
      if ((await exporterCsv(eq.codent, poule, saisonFfvb)).some(l => ligneNous(eq, l))) trouvees.push({ poule });
      await pause(300);
    }
  }
  if (eq.divisions) {
    // coupes / challenges de France : divisions en tours ; intitulé = dernier texte avant le lien du tour 1
    const re = new RegExp(`vbspo_calendrier\\.php\\?saison=${sais}&codent=${eq.codent}&division=([A-Z0-9]+)&tour=01`, 'g');
    for (const division of [...new Set([...h.matchAll(re)].map(x => x[1]))]) {
      const i = h.indexOf(`codent=${eq.codent}&division=${division}&tour=01`);
      const avant = h.slice(Math.max(0, i - 400), i).replace(/<[^>]*>/g, '|').split('|').map(s => cleanSpaces(s)).filter(Boolean);
      const titre = avant.filter(s => /coupe|challenge/i.test(s)).pop() || division;
      if (!new RegExp(eq.divisions, 'i').test(titre)) continue;
      if ((await exporterCsv(eq.codent, '', saisonFfvb, division)).some(l => ligneNous(eq, l))) trouvees.push({ division, titre });
      await pause(300);
    }
  }
  return trouvees;
}

// ---------- Annuaire des clubs (PDF) : salles et adresses ----------
const sallesClubs = (codent, poule, pdfjs) => lireAdressier(`codent=${codent}&adr_poule%5B%5D=${poule}`, pdfjs);

// Annuaire complet d'une entité (toutes ses poules) : Map n° club → salles (avec .club = nom du club)
export async function annuaireEntite(codent, pdfjs) {
  const f = await texte(`${BASE}/adressier/adressier.php?codent=${codent}`);
  const poules = [...f.matchAll(/NAME='adr_poule\[\]' value='([^']+)'/g)].map(m => m[1]);
  if (!poules.length) return new Map();
  return lireAdressier(`codent=${codent}&${poules.map(p => `adr_poule%5B%5D=${encodeURIComponent(p)}`).join('&')}`, pdfjs);
}

// Seules les salles sont extraites : les coordonnées des dirigeants (téléphones, mails) sont ignorées
async function lireAdressier(body, pdfjs) {
  const r = await http(`${BASE}/adressier/adressier_pdf.php`, body);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()), verbosity: 0 }).promise;
  const clubs = new Map();
  for (let p = 1; p <= doc.numPages; p++) {
    const items = (await (await doc.getPage(p)).getTextContent()).items
      .filter(i => i.str.trim()).map(i => ({ s: cleanSpaces(i.str), x: i.transform[4], y: i.transform[5] }));
    const entetes = items.filter(i => /^\d+ - \d{7}$/.test(i.s)).sort((a, b) => b.y - a.y);
    entetes.forEach((h, k) => {
      const no = h.s.split(' - ')[1];
      // nom du club : même ligne que l'en-tête « 1 - 0660019 », au centre de la page
      const nomClub = items.find(i => Math.abs(i.y - h.y) < 3 && i.x > 100 && i.x < 480 && !/^(Ligue|Comit)/i.test(i.s))?.s || '';
      const bas = k + 1 < entetes.length ? entetes[k + 1].y + 2 : -1;
      const zone = items.filter(i => i.y <= h.y + 2 && i.y > bas);
      const salles = [];
      for (const lab of zone.filter(i => /^Salle (principale|de repli) :$/.test(i.s))) {
        const col = zone.filter(i => Math.abs(i.x - lab.x) < 4 && i.y < lab.y - 1).sort((a, b) => b.y - a.y);
        const lignes = [];
        for (const i of col) { if (/:\s*$/.test(i.s) || /^(Tél|Tel|Sol|Capacit|Accès)/i.test(i.s)) break; lignes.push(i.s); }
        const s = salleDepuisLignes(lignes);
        if (s) salles.push(s);
      }
      const sup = zone.find(i => /^Salle\(s\) suppl/i.test(i.s));
      if (sup) {
        for (const nom of zone.filter(i => i.y < sup.y - 1 && i.x > 45 && i.x < 120)) {
          const adr = zone.find(i => Math.abs(i.y - nom.y) < 2 && i.x > 200 && i.x < 380);
          const m = adr && /^(.*?)\s*(\d{5})\s+(.+)$/.exec(adr.s);
          if (m) salles.push({ nom: nom.s, adresse: m[1], cp: m[2], ville: m[3] });
        }
      }
      salles.club = nomClub;
      if (!clubs.has(no) || salles.length > clubs.get(no).length) clubs.set(no, salles);
    });
  }
  return clubs;
}
function salleDepuisLignes(lignes) {
  if (!lignes.length) return null;
  const iCp = lignes.findIndex(l => /^\d{5}\s/.test(l));
  if (iCp < 1) return null;
  const [, cp, ville] = /^(\d{5})\s+(.+)$/.exec(lignes[iCp]);
  return { nom: lignes[0], adresse: lignes.slice(1, iCp).join(', '), cp, ville };
}
// « HALLES DES SPORTS » = « HALLE DES SPORTS », « GYMNASE N°2 » = « GYMNASE N 2 »…
export const cleSalle = s => norm(s).replace(/s(?=des|du|de)/g, '').replace(/gymnase|salle|halle|palais/g, m => m[0]);
const memeSalle = (a, b) => cleSalle(a) === cleSalle(b);
const salleProche = (a, b) => cleSalle(a).includes(cleSalle(b)) || cleSalle(b).includes(cleSalle(a));

// ---------- Géocodage (OpenStreetMap), une seule fois par salle ----------
export async function geocoder(s) {
  try {
    // sans adresse, une recherche « CP ville » donnerait le centre-ville : on passe directement au nom de la salle
    const j = s.adresse ? await (await http(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=fr&q=${encodeURIComponent(`${s.adresse}, ${s.cp} ${s.ville}, France`)}`)).json() : [];
    if (s.adresse) await pause(1100);
    if (j[0]) return { lat: +(+j[0].lat).toFixed(6), lon: +(+j[0].lon).toFixed(6), verification: 'Adresse de l\'annuaire FFVB, localisée avec OpenStreetMap' };
    const j2 = await (await http(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=fr&q=${encodeURIComponent(`${s.nom}, ${s.cp} ${s.ville}`)}`)).json();
    await pause(1100);
    if (j2[0]) return { lat: +(+j2[0].lat).toFixed(6), lon: +(+j2[0].lon).toFixed(6), verification: 'Localisée avec OpenStreetMap à partir du nom de la salle' };
  } catch { /* lien Waze sur l'adresse texte en secours */ }
  return { lat: null, lon: null, verification: 'Adresse de l\'annuaire FFVB (non localisée : lien sur l\'adresse)' };
}

// ---------- Résultats : classements (page HTML) et scores (CSV) ----------
const cellules = tr => [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(c => cleanSpaces(c[1].replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#039;|&#39;/g, "'").replace(/&amp;/g, '&')));
// Tous les tableaux de classement d'une page (une poule, ou toutes les triangulaires d'un tour de coupe)
function classementsPage(html) {
  const lignes = [...html.replace(/<script[\s\S]*?<\/script>/g, '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => cellules(m[1]));
  const tables = [];
  let col = null;
  for (const r of lignes) {
    if (r.includes('Points') && r.includes('Jou.')) { col = Object.fromEntries(r.map((h, i) => [h, i])); tables.push([]); continue; }
    if (col && /^\d+\.$/.test(r[0] || '')) {
      const n = k => Number(r[col[k]]) || 0;
      tables[tables.length - 1].push({ rang: parseInt(r[0], 10), nom: joliNom(r[1]), pts: n('Points'), j: n('Jou.'), g: n('Gag.'), p: n('Per.'), f: n('F.'), ds: n('Set.P') - n('Set.C') });
    } else col = null;
  }
  return tables;
}
// Score d'une ligne du CSV (« 3/1 », « 2/P » = forfait) ; null si pas encore joué
// Composition de la poule (équipes et numéros du tirage), toutes à 0
function compositionPage(html) {
  const i = html.indexOf('Composition de la Poule');
  if (i < 0) return [];
  const bloc = html.slice(i, html.indexOf('</table>', i) > 0 ? html.indexOf('</table>', i) : undefined);
  return [...bloc.matchAll(/<td class='liengris_pt'[^>]*>([^<]+)<\/td><td class='liengris_pt'[^>]*>\s*(\d+)\s*<\/td>/g)]
    .map(m => ({ tirage: Number(m[2]), nom: joliNom(cleanSpaces(m[1])) }))
    .sort((a, b) => a.tirage - b.tirage)
    .map(({ nom }, k) => ({ rang: k + 1, nom, pts: 0, j: 0, g: 0, p: 0, f: 0, ds: 0 }));
}

function scoreCsv(l) {
  const s = /([0-9PF])\s*\/\s*([0-9PF])/.exec(l.Set || '');
  if (!s) return null;
  const v = x => (/\d/.test(x) ? +x : 0);
  return { dom: joliNom(l.EQA_nom), ext: joliNom(l.EQB_nom), sd: v(s[1]), se: v(s[2]), forfait: /[PF]/.test(s[1] + s[2]), detail: (l.Score || '').split(',').map(x => x.trim()).filter(Boolean).join(' ') };
}
const heureCsv = h => (h && h !== '00:00' ? h : '');

// Salle d'un club recevant : annuaire de la poule, sinon nom brut (pas de lien)
function salleDe(adr, salles, clubRecevant, nomSalle) {
  const liste = adr?.get(clubRecevant) || [];
  const s = liste.find(x => memeSalle(x.nom, nomSalle)) || liste.find(x => salleProche(x.nom, nomSalle));
  if (!s) return null;
  const code = `${clubRecevant}-${norm(s.nom)}`.slice(0, 60);
  if (!salles.has(code)) salles.set(code, { code, nom: joliNom(s.nom), adresse: s.adresse, cp: s.cp, ville: joliNom(s.ville), lat: null, lon: null, aLocaliser: true });
  return code;
}

/**
 * Charge une équipe FFVB : matchs, résultats et salles.
 * entrees : résultat de decouvrir() ; salles : Map code → salle (complétée sur place)
 * Renvoie { matchs, resultats, nomsFed }
 */
export async function chargerEquipe(eq, entrees, { saisonFfvb, salles, pdfjs }) {
  const matchs = [], resultats = [], nomsFed = new Set();
  for (const entree of entrees) {
    if (entree.division) { await chargerCoupe(eq, entree, { saisonFfvb, salles, pdfjs, matchs, resultats, nomsFed }); continue; }
    const { poule } = entree;
    const urlPage = `${BASE}/resu/vbspo_calendrier.php?saison=${saisonFfvb}&codent=${eq.codent}&poule=${poule}`;
    const page = await texte(urlPage);
    const titre = cleanSpaces((new RegExp(`${poule} - ([^<]+)`).exec(page) || [])[1] || poule);
    const csv = await exporterCsv(eq.codent, poule, saisonFfvb);
    let adr = null;
    try { adr = await sallesClubs(eq.codent, poule, pdfjs); } catch (e) { console.warn(`Annuaire ${poule} indisponible : ${e.message}`); }
    const nous = csv.filter(l => ligneNous(eq, l));
    const noms = [...new Set(nous.map(l => (estNous(eq, l.EQA_no, l.EQA_nom) ? l.EQA_nom : l.EQB_nom)))];
    noms.forEach(n => nomsFed.add(joliNom(n)));
    for (const l of nous) {
      const domicile = estNous(eq, l.EQA_no, l.EQA_nom);
      const salle = l.Salle ? salleDe(adr, salles, l.EQA_no, l.Salle) : null;
      const sc = scoreCsv(l);
      matchs.push({
        code: l.Match, equipe: eq.id, competition: titre, date: l.Date, heure: heureCsv(l.Heure),
        dom: joliNom(l.EQA_nom), ext: joliNom(l.EQB_nom), domicile,
        lieu: l.Salle ? `${joliNom(l.Salle)}${salle ? ` (${salles.get(salle).ville})` : ''}` : 'Salle à confirmer', salle,
        scores: sc ? [sc] : [],
      });
    }
    let table = classementsPage(page).find(t => t.some(r => noms.some(n => norm(r.nom) === norm(n)))) || [];
    // avant le 1er match, pas de tableau : classement provisoire tiré de la composition de la poule (ordre du tirage)
    const provisoire = !table.length && !csv.some(l => scoreCsv(l));
    if (provisoire) table = compositionPage(page);
    resultats.push({
      titre, source: urlPage, ...(provisoire && table.length ? { provisoire: true } : {}),
      classement: table.map(r => ({ ...r, nous: noms.some(n => norm(r.nom) === norm(n)) })),
      matchs: nous.map(l => ({ code: l.Match, journee: `J${Number(l.Jo) || l.Jo}`, date: l.Date, ...scoreCsv(l) })).filter(m => m.dom),
      // autres matchs joués de la poule (pour consulter les derniers matchs d'un adversaire)
      autres: csv.filter(l => !ligneNous(eq, l)).map(l => ({ code: l.Match, journee: `J${Number(l.Jo) || l.Jo}`, date: l.Date, ...scoreCsv(l) })).filter(m => m.dom),
    });
    await pause(300);
  }
  return { matchs, resultats, nomsFed: [...nomsFed] };
}

// ---------- Coupe / Challenge de France jeunes : tours en triangulaires ----------
async function chargerCoupe(eq, { division, titre }, { saisonFfvb, salles, pdfjs, matchs, resultats, nomsFed }) {
  const competition = /challenge/i.test(titre) ? 'Challenge de France' : 'Coupe de France';
  const tousCsv = await exporterCsv(eq.codent, '', saisonFfvb, division);
  const csv = tousCsv.filter(l => ligneNous(eq, l));
  const parJour = new Map();
  for (const l of csv) (parJour.get(l.Date) || parJour.set(l.Date, []).get(l.Date)).push(l);
  for (const [date, ls] of parJour) {
    ls.sort((a, b) => a.Match.localeCompare(b.Match));
    const poule = ls[0].Match.slice(0, 3);
    let adr = null;
    try { adr = await sallesClubs(eq.codent, poule, pdfjs); } catch (e) { console.warn(`Annuaire ${poule} indisponible : ${e.message}`); }
    const nomSalle = ls.find(l => l.Salle)?.Salle || '';
    // club qui reçoit : celui dont l'annuaire contient la salle (nous en priorité), sinon le recevant du 1er match
    const clubs = [...new Set(ls.flatMap(l => [l.EQA_no, l.EQB_no]))];
    const aLaSalle = no => (adr?.get(no) || []).some(x => memeSalle(x.nom, nomSalle) || salleProche(x.nom, nomSalle));
    const recevant = (nomSalle && aLaSalle(eq.club) && eq.club) || clubs.find(no => no !== eq.club && nomSalle && aLaSalle(no)) || ls[0].EQA_no;
    const nomClub = no => { const l = ls.find(x => x.EQA_no === no || x.EQB_no === no); return l ? joliNom(l.EQA_no === no ? l.EQA_nom : l.EQB_nom) : no; };
    const nomNous = nomClub(eq.club);
    nomsFed.add(nomNous);
    const salle = nomSalle ? salleDe(adr, salles, recevant, nomSalle) : null;
    const adversaires = [...new Set(ls.map(l => (estNous(eq, l.EQA_no, l.EQA_nom) ? l.EQB_nom : l.EQA_nom)).map(joliNom))];
    const tour = Number(ls[0].Jo) || '';
    const domicile = recevant === eq.club;
    const scores = ls.map(scoreCsv).filter(Boolean);
    matchs.push({
      code: `${ls[0].Match}-${division}`, equipe: eq.id, competition, tour: `${competition}${tour ? ` · tour ${tour}` : ''}${ls.length > 1 ? ' (triangulaire)' : ''}`,
      date, heure: ls.map(l => heureCsv(l.Heure)).filter(Boolean).sort()[0] || '',
      dom: domicile ? nomNous : nomClub(recevant), ext: domicile ? adversaires.join(', ') : nomNous, domicile, adversaires,
      lieu: nomSalle ? `${joliNom(nomSalle)}${salle ? ` (${salles.get(salle).ville})` : ` (${nomClub(recevant)})`}` : 'Salle à confirmer', salle, scores,
    });
    const urlTour = `${BASE}/resu/vbspo_calendrier.php?saison=${saisonFfvb}&codent=${eq.codent}&division=${division}&tour=${String(ls[0].Jo).padStart(2, '0')}`;
    let table = [];
    if (scores.length) {
      try { table = classementsPage(await texte(urlTour)).find(t => t.some(r => norm(r.nom) === norm(nomNous))) || []; } catch (e) { console.warn(`Classement ${division} indisponible : ${e.message}`); }
    }
    resultats.push({
      titre: `${competition}${tour ? ` · tour ${tour}` : ''}`, date, source: urlTour,
      classement: table.map(r => ({ ...r, nous: norm(r.nom) === norm(nomNous) })),
      matchs: ls.map(l => ({ code: l.Match, journee: tour ? `Tour ${tour}` : '', date: l.Date, ...scoreCsv(l) })).filter(m => m.dom),
      // autre(s) match(s) du même plateau entre nos adversaires
      autres: tousCsv.filter(l => l.Date === date && !ligneNous(eq, l) && clubs.includes(l.EQA_no) && clubs.includes(l.EQB_no))
        .map(l => ({ code: l.Match, journee: tour ? `Tour ${tour}` : '', date: l.Date, ...scoreCsv(l) })).filter(m => m.dom),
    });
    await pause(300);
  }
}

// ---------- Toutes les poules d'une phase (pour garder le brassage des adversaires) ----------
// Au changement de phase, la FFVB vide les pages des anciennes poules : le robot enregistre chaque jour toutes les
// poules de l'entité qui correspondent au filtre de l'équipe (ex. ^CF : CFA, CFB, CFC…), pas seulement la nôtre.
export async function poulesEntite(eq, saisonFfvb) {
  if (!eq.poules) return [];
  const h = await home(eq.codent);
  const re = new RegExp(`vbspo_calendrier\\.php\\?saison=${saisonFfvb.replace('/', '\\/')}&codent=${eq.codent}&poule=([A-Z0-9]+)`, 'g');
  return [...new Set([...h.matchAll(re)].map(m => m[1]))].filter(p => new RegExp(eq.poules).test(p));
}
// Classement et matchs joués d'une poule ; null si la page est vide
export async function capturerPoule(codent, poule, saisonFfvb) {
  const source = `${BASE}/resu/vbspo_calendrier.php?saison=${saisonFfvb}&codent=${codent}&poule=${poule}`;
  const page = await texte(source);
  const titre = cleanSpaces((new RegExp(`${poule} - ([^<]+)`).exec(page) || [])[1] || poule);
  const csv = await exporterCsv(codent, poule, saisonFfvb);
  const matchs = csv.map(l => ({ code: l.Match, journee: `J${Number(l.Jo) || l.Jo}`, date: l.Date, ...scoreCsv(l) })).filter(m => m.dom);
  const classement = classementsPage(page)[0] || [];
  if (!matchs.length && !classement.length) return null;
  return { titre, source, classement, matchs };
}
