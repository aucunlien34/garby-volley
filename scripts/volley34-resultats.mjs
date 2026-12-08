// Classements et résultats FSGT : pages publiques volley34.fr (pas d'API pour les scores)
//   /Pages/Classements.aspx?C=CH|CO  et  /Pages/Resultats.aspx?C=CH|CO
import { norm, cleanSpaces } from '../js/core.js';
export const VOLLEY34 = 'https://www.volley34.fr';

const strip = s => cleanSpaces(s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"'));

async function page(url) {
  for (let essai = 1; ; essai++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (essai >= 3) throw new Error(`${url} : ${e.message}`);
      await new Promise(res => setTimeout(res, 3000 * essai));
    }
  }
}

// Lecture séquentielle : compétition (accordéon) › niveau/poule › journée › champs des lignes (id ASP.NET)
function lignes(html) {
  const re = /<button class="accordion-button"[^>]*>([\s\S]*?)<\/button>|<div class="panel-heading[^"]*"[^>]*>\s*<strong>([\s\S]*?)<\/strong>|<h2>\s*([^<]+?)\s*<\/h2>|<td>\s*(\d+\s*(?:e|er|ère)\s+Journ\S+)\s*<\/td>|<span id="ContentSection_rptCompetition_rptDivision_(\d+)_(?:rptJournee_(\d+)_)?rptClassement_(\d+)_(\w+?)_(\d+)"[^>]*>([\s\S]*?)(?=<\/td>|<\/div>)/g;
  let comp = '', div = '', jour = '';
  const out = new Map();
  for (const m of html.matchAll(re)) {
    if (m[1] != null) { comp = strip(m[1]); div = ''; } else if (m[2] != null || m[3] != null) div = strip(m[2] ?? m[3]);
    else if (m[4] != null) jour = strip(m[4]);
    else {
      const k = `${m[5]}_${m[6] ?? ''}_${m[7]}|${m[9]}`;
      if (!out.has(k)) out.set(k, { comp, div, jour, groupe: `${m[5]}_${m[6] ?? ''}_${m[7]}` });
      out.get(k)[m[8]] = strip(m[10]);
    }
  }
  return [...out.values()];
}

const nombre = v => Number(String(v ?? '').replace(',', '.')) || 0;

// Renvoie { [nom normalisé d'équipe] : [{ titre, source, classement, matchs }] } pour les équipes demandées
export async function resultatsVolley34(nomsClub) {
  const cibles = new Set(nomsClub.map(norm));
  const parEquipe = new Map(), parTitre = new Map();
  const entree = (cle, titre, source) => {
    const liste = parEquipe.get(cle) || parEquipe.set(cle, []).get(cle);
    let e = liste.find(x => x.titre === titre);
    if (!e) { e = { titre, source, classement: [], matchs: [] }; liste.push(e); }
    return e;
  };
  for (const C of ['CH', 'CO']) {
    const urlCl = `${VOLLEY34}/Pages/Classements.aspx?C=${C}`;
    const cl = lignes(await page(urlCl)).filter(l => l.lblEquipes != null);
    // un tableau = même compétition, même niveau, même groupe de répéteur
    const tables = new Map();
    for (const l of cl) { const k = `${l.comp}|${l.div}|${l.groupe}`; (tables.get(k) || tables.set(k, []).get(k)).push(l); }
    for (const t of tables.values()) {
      const rows = t.map(l => {
        const [, rang, nom] = /^(\d+)\.\s*(.*)$/.exec(l.lblEquipes) || [, 0, l.lblEquipes];
        return { rang: Number(rang), nom: cleanSpaces(nom), pts: nombre(l.lblTotal), j: nombre(l.lblJoue), g: nombre(l.lblGagne), p: nombre(l.lblPerdu), f: nombre(l.lblForfait), ds: nombre(l.lblDSets), dp: nombre(l.lblDPts) };
      });
      for (const r of rows) {
        if (!cibles.has(norm(r.nom))) continue;
        const e = entree(norm(r.nom), [t[0].comp, t[0].div].filter(Boolean).join(' · '), urlCl);
        e.classement = rows.map(x => ({ ...x, nous: norm(x.nom) === norm(r.nom) }));
      }
    }
    const urlRes = `${VOLLEY34}/Pages/Resultats.aspx?C=${C}`;
    for (const l of lignes(await page(urlRes)).filter(l => l.lblLoc != null)) {
      const sc = /(\d+)\s*-\s*(\d+)/.exec(l.lblResultat || '');
      const m = { journee: (/(\d+)/.exec(l.jour) || [])[1] ? `J${/(\d+)/.exec(l.jour)[1]}` : '', dom: l.lblLoc, ext: l.lblVis, sd: sc ? +sc[1] : null, se: sc ? +sc[2] : null, detail: l.lblDetail || '', brut: sc ? '' : l.lblResultat || '' };
      const titre = [l.comp, l.div].filter(Boolean).join(' · ');
      (parTitre.get(titre) || parTitre.set(titre, []).get(titre)).push(m);
      for (const nom of [l.lblLoc, l.lblVis]) if (cibles.has(norm(nom))) entree(norm(nom), titre, urlCl).matchs.push(m);
    }
  }
  // autres matchs joués de la poule (pour consulter les derniers matchs d'un adversaire)
  for (const [cle, liste] of parEquipe) for (const e of liste) {
    e.autres = (parTitre.get(e.titre) || []).filter(m => m.sd != null && norm(m.dom) !== cle && norm(m.ext) !== cle).map(m => ({ ...m }));
  }
  return parEquipe;
}
