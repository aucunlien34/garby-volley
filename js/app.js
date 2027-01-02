// Garby Volley — matchs, résultats, salles et agendas du volley de la famille
import {
  esc, todayParis, addDays, fmtDateCourt, fmtDateLong, fmtMois, fmtHeure, saisonLabel,
  salleAdresse, salleLien, norm, adversaire, scoresVus, icsWebcal, icsGoogle, icsHttps,
} from './core.js';

const VERSION = 29; // à augmenter avec CACHE dans sw.js
const $ = s => document.querySelector(s);
const etat = {
  personne: localStorage.getItem('personne') || 'tous',
  equipe: localStorage.getItem('equipe') || '', // sous-menu par équipe (Amis) : '' = toutes
  onglet: localStorage.getItem('onglet') || 'matchs',
  periode: 'avenir',
};
let D = null; // données chargées

const charger = async f => { const r = await fetch(`${f}?t=${Date.now()}`, { cache: 'no-store' }); if (!r.ok) throw new Error(`${f} : HTTP ${r.status}`); return r.json(); };

async function demarrer() {
  try {
    const [meta, config] = await Promise.all([charger('data/meta.json'), charger('data/config.json')]);
    const s = meta.saisonCourante;
    const [saison, resultats, salles, poulesFfvb] = await Promise.all([charger(`data/saison-${s}.json`), charger(`data/resultats-${s}.json`).catch(() => ({ equipes: {} })), charger('data/salles.json'), charger(`data/ffvb-poules-${s}.json`).catch(() => ({ poules: {} }))]);
    D = {
      meta, config, saison: s, matchs: saison.matchs, resultats: resultats.equipes, poulesFfvb: Object.values(poulesFfvb.poules || {}),
      equipes: new Map(saison.equipes.map(e => [e.id, e])),
      salles: new Map(salles.map(x => [x.code, x])),
      personnes: new Map(config.personnes.map(p => [p.id, p])),
    };
    appliquerSurnoms();
    // ancien choix (Matthieu ou Aude) → Parents
    const regroupe = config.personnes.find(p => p.anciensIcs?.includes(etat.personne));
    if (regroupe) etat.personne = regroupe.id;
    if (etat.personne !== 'tous' && !D.personnes.has(etat.personne)) etat.personne = 'tous';
    $('#saison').textContent = saisonLabel(s);
    afficherPersonnes();
    afficher();
  } catch (e) {
    $('#vue').innerHTML = `<p class="vide">Impossible de charger les données.<br><small>${esc(e.message)}</small></p>`;
  }
}

// ---------- Surnoms des équipes (réglage local, sur cet appareil seulement) ----------
const lireSurnoms = () => { try { return JSON.parse(localStorage.getItem('surnoms') || '{}'); } catch { return {}; } };
function appliquerSurnoms() {
  const s = lireSurnoms();
  for (const e of D.equipes.values()) { e.nomOfficiel ??= e.court; e.court = (s[e.id] || '').trim() || e.nomOfficiel; }
}
function vueReglages() {
  const s = lireSurnoms();
  const eqs = [...D.equipes.values()];
  return `<h2>Réglages</h2>${vueMoi()}
    <section class="carte surnoms"><b>Surnoms des équipes</b>
    <p class="note">Le surnom remplace le nom de l'équipe partout dans l'appli. Il est enregistré sur cet appareil seulement ; les agendas abonnés gardent les noms officiels. Laisser vide pour revenir au nom d'origine.</p>
    ${eqs.map(e => `<label class="surnom"><span><b>${esc(e.nomOfficiel)}</b><small>${esc(e.libelle)}</small></span>
      <input type="text" maxlength="30" data-surnom="${esc(e.id)}" value="${esc(s[e.id] || '')}" placeholder="${esc(e.nomOfficiel)}" autocomplete="off"></label>`).join('')}
    ${Object.keys(s).length ? '<button class="btn" data-surnoms-effacer>Effacer tous les surnoms</button>' : ''}</section>
    <button class="btn plein" data-onglet-retour>Retour aux matchs</button>`;
}
function enregistrerSurnom(id, valeur) {
  const s = lireSurnoms();
  if (valeur.trim()) s[id] = valeur.trim(); else delete s[id];
  localStorage.setItem('surnoms', JSON.stringify(s));
  appliquerSurnoms();
  afficherPersonnes();
}
// ---------- Disponibilité : « puis-je aller voir ce match ? » (réglage local) ----------
// L'utilisateur choisit son prénom et les équipes aux matchs desquelles il est présent (il y joue, les entraîne…).
// Sur les autres matchs à venir, un point dans la date : vert = possible, orange = juste, rouge = impossible.
// Calcul : présence 1 h avant son propre match, un match dure 2 h (4 h pour une triangulaire), trajet estimé entre les
// salles (distance à vol d'oiseau × 1,3, à 70 km/h, + 10 min pour se garer).
const lireMoi = () => { try { return JSON.parse(localStorage.getItem('moi') || 'null'); } catch { return null; } };
const ecrireMoi = m => localStorage.setItem('moi', JSON.stringify(m));
const prenomsFamille = () => D.config.personnes.filter(p => !p.horsFamille)
  .flatMap(p => (p.anciensIcs?.length ? p.anciensIcs.map(x => x[0].toUpperCase() + x.slice(1)) : [p.prenom]));
const equipesParDefaut = prenom => { const k = norm(prenom); const p = D.config.personnes.find(x => norm(x.prenom) === k || x.anciensIcs?.includes(k)); return p ? [...p.equipes] : []; };
const minutes = h => { const [a, b] = h.split(':').map(Number); return a * 60 + (b || 0); };
const hh = t => `${Math.floor(t / 60)}h${String(Math.round(t % 60)).padStart(2, '0')}`;
const duree = t => (t >= 60 ? `${Math.floor(t / 60)} h${t % 60 ? ' ' + String(t % 60).padStart(2, '0') : ''}` : `${t} min`);
const dureeMatch = x => (x.adversaires?.length > 1 ? 240 : 120);
const villeDe = x => D.salles.get(x.salle)?.ville || /\(([^)]+)\)\s*$/.exec(x.lieu || '')?.[1] || '';
function kmEntre(a, b) {
  const r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
function trajet(a, b) {
  if (a.salle && a.salle === b.salle) return { min: 0, txt: 'même salle' };
  const sa = D.salles.get(a.salle), sb = D.salles.get(b.salle);
  if (sa?.lat && sb?.lat) { const km = kmEntre(sa, sb) * 1.3; return { min: Math.round(km / 70 * 60 + 10), txt: `~${Math.round(km)} km` }; }
  if (villeDe(a) && norm(villeDe(a)) === norm(villeDe(b))) return { min: 15, txt: 'même ville, estimé' };
  return { min: 60, txt: 'salle non localisée, estimé' };
}
const RANG = { ok: 0, juste: 1, non: 2 };
const TITRE_DISPO = { ok: 'tu peux y aller', juste: 'c\'est juste', non: 'impossible' };
// null : pas d'indicateur (aucun réglage, ou match passé ou joué). Tous les autres matchs ont un indicateur :
// match d'une autre équipe → point (vert : possible, orange : juste, rouge : impossible) ;
// match d'une de ses équipes → point vert, ou « ! » orange / rouge en cas de conflit avec un autre de ses matchs.
function dispo(m) {
  const moi = lireMoi();
  if (!moi?.prenom || !moi.equipes?.length || !m.equipe || !m.date) return null;
  if (m.date < todayParis() || m.scores?.length) return null;
  const nous = moi.equipes.includes(m.equipe);
  const miens = D.matchs.filter(x => moi.equipes.includes(x.equipe) && x.date === m.date && x.code !== m.code)
    .sort((a, b) => (a.heure || '').localeCompare(b.heure || ''));
  const out = { prenom: moi.prenom, nous, etat: 'ok', titre: '', conflits: [] };
  for (const a of miens) {
    const quoi = `${D.equipes.get(a.equipe).court} (${villeDe(a) || a.lieu}, ${a.heure ? fmtHeure(a.heure) : 'heure ?'})`;
    let c;
    if (!a.heure || !m.heure) c = { etat: 'juste', quoi, court: 'heure à confirmer', lignes: [`${nous ? 'Autre match' : 'Ton match'} : ${quoi}`, 'Heure à confirmer : calcul impossible'] };
    else {
      const t = trajet(a, m), tA = minutes(a.heure), tM = minutes(m.heure);
      if (tA <= tM) { // l'autre match d'abord, puis celui-ci (présence 1 h avant si c'est aussi un des siens)
        const fin = tA + dureeMatch(a), arrivee = fin + t.min, limite = nous ? tM - 60 : tM, marge = limite - arrivee;
        // même salle : déjà sur place, seule l'heure de présence avant le match est grignotée → c'est juste
        const surPlace = t.min === 0 && arrivee <= tM;
        c = { etat: marge >= 20 ? 'ok' : marge >= -45 || surPlace ? 'juste' : 'non', quoi, court: `arrivée ~${hh(arrivee)} pour ${hh(limite)}`,
          lignes: [`${nous ? 'Autre match' : 'Ton match'} : ${quoi} → fin ~${hh(fin)}`, `Trajet ${duree(t.min)} (${t.txt}) → arrivée ~${hh(arrivee)}${nous ? `, présence ici dès ${hh(limite)}` : ''}`,
            marge >= 0 ? `Marge : ${duree(marge)}` : nous ? `Retard : ${duree(-marge)}` : `Début manqué : ${duree(-marge)} de retard`] };
      } else { // celui-ci d'abord, puis l'autre (présence 1 h avant)
        const fin = tM + dureeMatch(m), arrivee = fin + t.min, limite = tA - 60, marge = limite - arrivee;
        const surPlace = t.min === 0 && arrivee <= tA;
        c = { etat: marge >= 20 ? 'ok' : marge >= -45 || surPlace ? 'juste' : 'non', quoi, court: marge >= 0 ? `départ ~${hh(fin)}` : `départ ${duree(-marge)} avant la fin`,
          lignes: [`Ce match finit ~${hh(fin)} · trajet ${duree(t.min)} (${t.txt}) → arrivée ~${hh(arrivee)}`, `${nous ? 'Autre match' : 'Ton match'} : ${quoi}, présence dès ${hh(limite)}`,
            marge >= 0 ? `Marge : ${duree(marge)}` : `Il faudrait partir ${duree(-marge)} avant la fin`] };
      }
    }
    c.code = a.code;
    out.conflits.push(c);
    if (RANG[c.etat] > RANG[out.etat]) out.etat = c.etat;
  }
  out.titre = nous ? { ok: 'ton match, sans conflit', juste: 'ton match, conflit possible (c\'est juste)', non: 'ton match, conflit avec un autre de tes matchs' }[out.etat]
    : miens.length ? TITRE_DISPO[out.etat] : 'libre ce jour-là';
  out.pire = out.conflits.filter(c => c.etat === out.etat).at(-1) || null;
  return out;
}
const msgDispo = d => `${d.prenom} : ${d.nous ? 'conflit avec ' : ''}${d.pire.quoi}, ${d.pire.court}`;
const pointDispo = d => `<span class="point-dispo ${d.etat}${d.nous && d.etat !== 'ok' ? ' alerte' : ''}"${d.etat === 'ok' ? '' : ` data-dispo-msg="${esc(msgDispo(d))}" role="button" tabindex="0"`} title="${esc(`${d.prenom} : ${d.titre}`)}" aria-label="${esc(`${d.prenom} : ${d.titre}`)}">${d.nous && d.etat !== 'ok' ? '!' : ''}</span>`;
const blocDispo = d => `<div class="dispo-fiche ${d.etat}"><b>${pointDispo({ ...d, etat: d.etat })}${esc(d.prenom)} : ${esc(d.titre)}</b>
  ${d.conflits.map(c => `<div class="dispo-cas">${c.lignes.map(l => `<div>${esc(l)}</div>`).join('')}</div>`).join('') || `<div class="dispo-cas">${d.nous ? 'Aucun autre de tes matchs ce jour-là.' : 'Aucun de tes matchs ce jour-là.'}</div>`}</div>`;
// Conflits à venir entre ses propres matchs (liste des Réglages)
function conflitsAVenir() {
  const moi = lireMoi();
  if (!moi?.prenom) return [];
  const paires = new Set();
  return D.matchs.filter(m => moi.equipes.includes(m.equipe) && m.date >= todayParis() && !m.scores.length)
    .map(m => ({ m, d: dispo(m) }))
    .filter(({ m, d }) => {
      if (!d || d.etat === 'ok') return false;
      const cle = [m.code, d.pire.code].sort().join('|'); // un conflit entre deux matchs n'est listé qu'une fois
      return !paires.has(cle) && paires.add(cle);
    });
}
function vueMoi() {
  const moi = lireMoi();
  const eqs = [...D.equipes.values()];
  const conflits = conflitsAVenir();
  return `<section class="carte moi"><b>Ma disponibilité</b>
    <p class="note">Choisis ton prénom, puis les équipes aux matchs desquelles tu es présent (tu y joues, tu les entraînes, tu les accompagnes). Chaque match à venir a un repère dans sa date :
    <span class="point-dispo ok"></span> tu peux y aller, <span class="point-dispo juste"></span> c'est juste, <span class="point-dispo non"></span> impossible ;
    sur tes propres matchs, <span class="point-dispo ok"></span> sans conflit, <span class="point-dispo juste alerte">!</span> <span class="point-dispo non alerte">!</span> conflit avec un autre de tes matchs. Touche un repère orange ou rouge pour voir le match qui gêne.</p>
    <div class="chips-moi">${prenomsFamille().map(p => `<button class="puce" data-moi-prenom="${esc(p)}" aria-pressed="${moi?.prenom === p}">${esc(p)}</button>`).join('')}
      ${moi?.prenom ? '<button class="puce" data-moi-prenom="" aria-pressed="false">Aucun</button>' : ''}</div>
    ${moi?.prenom ? `${conflits.length ? `<div class="conflits-moi"><b>Conflits à venir entre tes matchs (${conflits.length})</b>${conflits.map(({ m, d }) => `<div class="conflit-moi" data-match="${esc(m.equipe + '|' + m.code)}">${pointDispo(d)}<span>${fmtDateCourt(m.date).replace(/\/\d{4}$/, '')} · ${esc(D.equipes.get(m.equipe).court)} ${m.heure ? fmtHeure(m.heure) : ''} ↔ ${esc(d.pire.quoi)}</span></div>`).join('')}</div>` : '<p class="note">Aucun conflit à venir entre tes matchs.</p>'}
    <div class="moi-equipes">${eqs.map(e => `<label class="case-moi"><input type="checkbox" data-moi-equipe="${esc(e.id)}"${moi.equipes.includes(e.id) ? ' checked' : ''}><span><b>${esc(e.court)}</b><small>${esc(e.libelle)}</small></span></label>`).join('')}</div>
    <p class="note">Calcul : présence 1 h avant chacun de tes matchs, un match dure 2 h (4 h en triangulaire), trajet estimé d'après la distance entre les salles.</p>` : ''}
    </section>`;
}
$('#btnReglages').addEventListener('click', () => { etat.onglet = 'reglages'; localStorage.setItem('onglet', etat.onglet); afficher(); window.scrollTo(0, 0); });

// ---------- Filtre par personne ----------
// menu dépliant : le choix en cours, puis la liste (Famille, Marion, Bastien, Parents, Amis) avec leurs équipes
// personne choisie, si elle a un sous-menu par équipe (Amis)
const personneParEquipe = () => { const p = D.personnes.get(etat.personne); return p?.parEquipe ? p : null; };
const equipeChoisie = () => { const p = personneParEquipe(); return p && p.equipes.includes(etat.equipe) ? D.equipes.get(etat.equipe) : null; };
function afficherPersonnes(ouvert = false) {
  const choix = [{ id: 'tous', prenom: 'Famille', detail: 'Tous les matchs de la famille' }, ...D.config.personnes.map(p => ({
    ...p, detail: [...new Set(p.equipes.map(id => D.equipes.get(id)?.court).filter(Boolean))].join(' · '),
  }))];
  const actuel = choix.find(p => p.id === etat.personne) || choix[0];
  const point = p => `<span class="point" style="--c:${p.couleur || 'var(--bleu)'}"></span>`;
  const menu = (cle, titre, options, attr) => `<div class="menu"><button class="menu-choix" data-menu="${cle}" aria-expanded="${ouvert === cle}" aria-haspopup="listbox">${titre}<span class="fleche" aria-hidden="true">▾</span></button>
    ${ouvert === cle ? `<ul class="menu-liste" role="listbox">${options.map(o => `<li role="option" aria-selected="${o.choisi}" ${attr}="${esc(o.id)}">${o.point || ''}<span><b>${esc(o.titre)}</b><small>${esc(o.detail)}</small></span>${o.choisi ? '<span class="coche">✓</span>' : ''}</li>`).join('')}</ul>` : ''}</div>`;
  let html = menu('personne', `${point(actuel)}<b>${esc(actuel.prenom)}</b>`,
    choix.map(p => ({ id: p.id, titre: p.prenom, detail: p.detail, point: point(p), choisi: p.id === actuel.id })), 'data-personne');
  const p = personneParEquipe();
  if (p) {
    const eqs = p.equipes.map(id => D.equipes.get(id)).filter(Boolean);
    const eqC = equipeChoisie();
    html += menu('equipe', `<span class="sous" aria-hidden="true">↳</span><b>${esc(eqC ? eqC.court : 'Toutes les équipes')}</b>${eqC ? `<small class="menu-detail">${esc(eqC.libelle)}</small>` : ''}`,
      [{ id: '', titre: 'Toutes les équipes', detail: `${eqs.length} équipes suivies`, choisi: !eqC }, ...eqs.map(e => ({ id: e.id, titre: e.court, detail: e.libelle, choisi: eqC?.id === e.id }))], 'data-equipe');
  }
  $('#personnes').innerHTML = html;
}
$('#personnes').addEventListener('click', e => {
  e.stopPropagation(); // sinon le clic d'ouverture refermerait aussitôt le menu
  const m = e.target.closest('[data-menu]');
  if (m) { afficherPersonnes(m.getAttribute('aria-expanded') === 'true' ? false : m.dataset.menu); return; }
  const b = e.target.closest('[data-personne]');
  const q = e.target.closest('[data-equipe]');
  if (b) {
    if (b.dataset.personne !== etat.personne) etat.equipe = '';
    etat.personne = b.dataset.personne;
    localStorage.setItem('personne', etat.personne);
  } else if (q) etat.equipe = q.dataset.equipe;
  else return;
  localStorage.setItem('equipe', etat.equipe);
  afficherPersonnes();
  afficher();
});
// toucher ailleurs ou Échap : le menu se referme
document.addEventListener('click', e => { if (D && $('#personnes .menu-liste') && !e.target.closest('#personnes')) afficherPersonnes(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && D && $('#personnes .menu-liste')) afficherPersonnes(); });
// « Toute la famille » : sans les équipes suivies seulement par les Amis
const deLaFamille = e => e.personnes.some(id => !D.personnes.get(id)?.horsFamille);
const equipesVues = () => { const eqC = equipeChoisie(); return eqC ? [eqC] : [...D.equipes.values()].filter(e => etat.personne === 'tous' ? deLaFamille(e) : e.personnes.includes(etat.personne)); };
const matchsVus = () => { const ids = new Set(equipesVues().map(e => e.id)); return D.matchs.filter(m => ids.has(m.equipe)); };
const pastilles = eq => eq.personnes.map(id => D.personnes.get(id)).filter(Boolean)
  .map(p => `<span class="pastille" style="--c:${p.couleur}">${esc(p.prenom)}</span>`).join('');

// ---------- Onglets ----------
document.querySelector('.onglets').addEventListener('click', e => {
  const b = e.target.closest('[data-onglet]');
  if (!b) return;
  etat.onglet = b.dataset.onglet;
  localStorage.setItem('onglet', etat.onglet);
  afficher();
  window.scrollTo(0, 0);
});
function afficher() {
  document.querySelectorAll('.onglets button').forEach(b => (b.dataset.onglet === etat.onglet ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const vues = { matchs: vueMatchs, resultats: vueResultats, lieux: vueSalles, agendas: vueAgendas, reglages: vueReglages };
  $('#vue').innerHTML = bandeauInstallation() + (vues[etat.onglet] || vueMatchs)() + piedDePage();
}

// ---------- Installation sur l'écran d'accueil ----------
const installee = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let invite = null; // évènement beforeinstallprompt (Android / Chrome)
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); invite = e; if (D) afficher(); });
window.addEventListener('appinstalled', () => { invite = null; if (D) afficher(); });
function bandeauInstallation() {
  if (installee() || localStorage.getItem('installPlusTard') === todayParis().slice(0, 7)) return '';
  let corps;
  if (plateforme === 'ios') corps = tutoIos();
  else if (invite) corps = `Ajoutez Garby Volley sur l'écran d'accueil, comme une vraie appli.<div class="boutons"><button class="btn plein" data-installer>📲 Installer l'appli</button></div>`;
  else if (plateforme === 'android') corps = `Dans Chrome : menu <b>⋮</b> › <b>« Ajouter à l'écran d'accueil »</b> (ou « Installer l'application »).`;
  else return '';
  return `<aside class="carte installer"><div class="haut"><b>📲 Installer l'appli</b><button class="fermer" data-plus-tard aria-label="Plus tard">✕</button></div><div class="compet">${corps}</div></aside>`;
}
const piedDePage = () => `<p class="maj">Données volley34.fr (FSGT) et ffvbbeach.org (FFVB)${D.meta.derniereVerif ? `<br>vérifiées le ${fmtDateLong(D.meta.derniereVerif)}` : ''}<br><button class="lien-maj" data-maj>Version ${VERSION} · rechercher une mise à jour</button></p>`;

// ---------- Matchs ----------
function jourLibelle(d) {
  const auj = todayParis();
  if (d === auj) return 'Aujourd\'hui';
  if (d === addDays(auj, 1)) return 'Demain';
  return fmtDateCourt(d).replace(/\/\d{4}$/, '');
}
function boutonsSalle(s, lieu) {
  const cible = s || { nom: lieu };
  if (!s && /à confirmer/i.test(lieu)) return '';
  const bouton = (type, texte, cls) => `<a class="btn${cls}" href="${salleLien(cible, type)}" data-appli="${esc(lienAppli(cible, type) || '')}" target="_blank" rel="noopener">${texte}</a>`;
  return `<div class="boutons">${bouton('waze', '🚙 Waze', ' waze')}${bouton('maps', '🗺️ Plan', '')}</div>`;
}
// Lien qui ouvre directement l'appli Waze / Plans du téléphone, sans passer par le navigateur.
// Android : lien « intent » (repli automatique sur le site si l'appli manque) ; iPhone : waze:// et Plans d'Apple.
function lienAppli(s, type) {
  if (plateforme === 'autre') return null;
  const web = salleLien(s, type);
  if (plateforme === 'android') {
    const paquet = type === 'waze' ? 'com.waze' : 'com.google.android.apps.maps';
    return `intent://${web.slice('https://'.length)}#Intent;scheme=https;package=${paquet};S.browser_fallback_url=${encodeURIComponent(web)};end`;
  }
  const pos = s.lat && s.lon ? `${s.lat},${s.lon}` : null;
  const q = encodeURIComponent(s.adresse ? salleAdresse(s) : `${s.nom}, ${s.cp || ''} ${s.ville || ''}`);
  if (type === 'waze') return `waze://?${pos ? `ll=${pos}` : `q=${q}`}&navigate=yes`;
  return pos ? `maps://?ll=${pos}&q=${encodeURIComponent(s.nom || pos)}` : `maps://?q=${q}`;
}
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-appli]');
  if (!a || !a.dataset.appli) return;
  e.preventDefault();
  const web = a.href;
  location.href = a.dataset.appli;
  // iPhone sans Waze : rien ne s'ouvre, on se rabat sur le site
  if (plateforme === 'ios' && a.dataset.appli.startsWith('waze:')) setTimeout(() => { if (!document.hidden) location.href = web; }, 1500);
});
// Ligne compacte (comme le calendrier d'ASVG) : bloc date, équipe et lieu, adversaire, heure et salle, score.
// Le reste (sets, adresse, Waze) dans la fiche, au toucher.
const MOIS_C = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
function carteMatch(m, prochain = false) {
  const eq = D.equipes.get(m.equipe);
  const s = D.salles.get(m.salle);
  const auj = todayParis();
  const [, mo, jj] = m.date.split('-');
  const quand = m.date === auj ? 'Aujourd\'hui' : m.date === addDays(auj, 1) ? 'Demain' : '';
  const tags = [
    `<span class="mc-cat">${esc(eq.court)}</span>`,
    m.domicile ? '<span class="mc-lieu-dom">Domicile</span>' : '<span class="mc-lieu-ext">Extérieur</span>',
    quand ? `<span class="mc-quand">${quand}</span>` : '',
    m.reporte ? `<span class="tag-alerte">Reporté${m.dateOrigine && m.dateOrigine !== m.date ? ` (prévu le ${fmtDateCourt(m.dateOrigine).replace(/\/\d{4}$/, '')})` : ''}</span>` : '',
    m.dateDouteuse ? '<span class="tag-alerte">Date à confirmer</span>' : '',
    `<span class="mc-qui">${pastilles(eq)}</span>`,
  ].join('');
  const res = scoresVus(m, eq.nomsFed || []);
  const score = res.length ? `<span class="mc-res">${res.map(r => `<span class="mc-score ${r.gagne ? 'g' : 'p'}">${r.pour}-${r.contre}</span>`).join('')}</span>` : '';
  const salle = s ? [s.nom, s.ville].filter(Boolean).join(', ') : m.lieu;
  const d = dispo(m);
  return `<article class="mc ${m.domicile ? 'dom' : 'ext'}${m.date < auj ? ' passe' : ''}${prochain ? ' prochain' : ''}" data-match="${esc(m.equipe + '|' + m.code)}" role="button" tabindex="0">
    <span class="mc-date"><span class="mc-j">${fmtDateCourt(m.date).split(' ')[0]}</span><span class="mc-n">${+jj}</span><span class="mc-m">${MOIS_C[+mo - 1]}</span>${d ? pointDispo(d) : ''}</span>
    <span class="mc-corps"><span class="mc-tags">${tags}</span>
      <span class="mc-adv">${esc(adversaire(m))}</span>
      <span class="mc-info">${m.heure ? fmtHeure(m.heure) : 'heure ?'} · ${esc(salle)}</span></span>
    ${score}<span class="mc-fl" aria-hidden="true">›</span></article>`;
}
// ---------- Détail d'un match (sets et points) ----------
function tableSets(s, eq) {
  const nous = new Set((eq.nomsFed || []).map(norm));
  const sets = (s.detail || '').split(/\s+/).filter(Boolean).map(x => x.split('-').map(Number));
  const ligne = (nom, i, total) => `<tr class="${nous.has(norm(nom)) ? 'nous' : ''}"><td class="nom">${esc(nom)}</td>${sets.map(p => `<td class="${p[i] > p[1 - i] ? 'gagne' : ''}">${p[i]}</td>`).join('')}<td class="total${total > (i ? s.sd : s.se) ? ' gagne' : ''}">${total}</td></tr>`;
  const pts = i => sets.reduce((a, p) => a + (p[i] || 0), 0);
  return `<table class="sets"><thead><tr><th></th>${sets.map((_, i) => `<th>Set ${i + 1}</th>`).join('')}<th>Sets</th></tr></thead>
    <tbody>${ligne(s.dom, 0, s.sd)}${ligne(s.ext, 1, s.se)}</tbody></table>
    ${s.forfait ? '<p class="note">Match gagné par forfait.</p>' : sets.length ? `<p class="note">Total des points : ${pts(0)} – ${pts(1)}</p>` : ''}`;
}
// m : match du calendrier, ou ligne de résultat (date, dom, ext, sd, se, detail) faute de mieux
function ouvrirFiche(m, eq) {
  const s = D.salles.get(m.salle);
  const res = scoresVus(m, eq.nomsFed || []);
  const dlg = dialogue();
  dlg.innerHTML = `<div class="fiche">
    <div class="fiche-haut"><span class="qui">${pastilles(eq)}</span><button class="fermer" data-fermer aria-label="Fermer">✕</button></div>
    <h2>${esc(eq.court)} vs ${esc(adversaire(m))}</h2>
    <div class="compet">${esc(m.tour || m.competition || eq.libelle)}</div>
    ${m.date ? `<p>📅 ${fmtDateLong(m.date)}${m.heure ? ` à ${fmtHeure(m.heure)}` : ''}${m.lieu ? ` · ${m.domicile ? '🏠 Domicile' : '🚗 Extérieur'}` : ''}</p>` : ''}
    ${(d => (d ? blocDispo(d) : ''))(dispo(m))}
    ${res.length ? m.scores.map((sc, i) => `<div class="fiche-res"><span class="res ${res[i].gagne ? 'g' : 'p'}">${res[i].gagne ? 'Victoire' : 'Défaite'} ${res[i].pour}-${res[i].contre}</span>${m.scores.length > 1 ? ` contre ${esc(res[i].adversaire)}` : ''}${tableSets(sc, eq)}</div>`).join('') : '<p class="note">Match pas encore joué.</p>'}
    ${m.lieu ? `<div class="lieu">📍 ${esc(m.lieu)}${s ? `<br><small class="note" style="margin:0">${esc(salleAdresse(s))}</small>` : ''}</div>` : ''}
    ${m.lieu && m.date >= todayParis() ? boutonsSalle(s, m.lieu) : ''}
  </div>`;
  dlg.showModal();
}
const fichesRes = []; // lignes de l'onglet Résultats sans match du calendrier correspondant
function ouvrirMatch(cle) {
  const [eqId, ref] = cle.split('|');
  const eq = D.equipes.get(eqId);
  if (ref.startsWith('#')) return ouvrirFiche(fichesRes[+ref.slice(1)], eq);
  const m = D.matchs.find(x => x.equipe === eqId && x.code === ref);
  if (m) ouvrirFiche(m, eq);
}
function vueMatchs() {
  const auj = todayParis();
  const tous = matchsVus();
  const avenir = tous.filter(m => m.date >= auj && !m.scores.length);
  const joues = tous.filter(m => m.date < auj || m.scores.length).reverse();
  const liste = etat.periode === 'avenir' ? avenir : joues;
  let html = `<div class="bascule" role="group" aria-label="Période">
    <button data-periode="avenir" aria-pressed="${etat.periode === 'avenir'}">À venir (${avenir.length})</button>
    <button data-periode="joues" aria-pressed="${etat.periode === 'joues'}">Joués (${joues.length})</button></div>`;
  if (!liste.length) return html + `<p class="vide">${etat.periode === 'avenir' ? 'Aucun match à venir.' : 'Aucun match joué pour l\'instant.'}</p>`;
  let mois = '';
  liste.forEach((m, i) => {
    const mo = fmtMois(m.date);
    if (mo !== mois) { mois = mo; html += `<div class="mois">${mo}</div>`; }
    html += carteMatch(m, etat.periode === 'avenir' && i === 0);
  });
  return html;
}
$('#vue').addEventListener('click', e => {
  const b = e.target.closest('[data-periode]');
  if (b) { etat.periode = b.dataset.periode; afficher(); return; }
  const adv = e.target.closest('[data-adverse]');
  if (adv) { const [eqId, ...nom] = adv.dataset.adverse.split('|'); ficheAdverse(eqId, nom.join('|')); return; }
  const pd = e.target.closest('[data-dispo-msg]');
  if (pd) { toast(pd.dataset.dispoMsg, 4500); return; } // point orange ou rouge : le match qui gêne
  const fiche = e.target.closest('[data-match]');
  if (fiche && !e.target.closest('a, button, summary')) { ouvrirMatch(fiche.dataset.match); return; }
  const c = e.target.closest('[data-copier]');
  if (c) copier(c.dataset.copier);
  if (e.target.closest('[data-installer]') && invite) { invite.prompt(); invite.userChoice.finally(() => { invite = null; afficher(); }); }
  if (e.target.closest('[data-maj]')) majManuelle();
  if (e.target.closest('[data-plus-tard]')) { localStorage.setItem('installPlusTard', todayParis().slice(0, 7)); afficher(); }
});

// ---------- Résultats ----------
// fenêtre partagée : fiche d'un match, derniers matchs d'un adversaire
function dialogue() {
  let dlg = $('#fiche');
  if (!dlg) {
    dlg = document.createElement('dialog'); dlg.id = 'fiche'; document.body.appendChild(dlg);
    dlg.addEventListener('click', e => {
      if (e.target === dlg || e.target.closest('[data-fermer]')) return dlg.close();
      const ph = e.target.closest('[data-phase]');
      if (ph) return fichePhase(+ph.dataset.phase);
      const r = e.target.closest('[data-retour-adverse], [data-adverse]');
      if (r) { const [id, ...nom] = (r.dataset.retourAdverse || r.dataset.adverse).split('|'); dlg.close(); ficheAdverse(id, nom.join('|')); }
    });
  }
  return dlg;
}
// Phases de brassage où figure une équipe : poules terminées (archivées par le robot), ou poules « 1ère phase » suivies
// pour une autre équipe (ex. la poule D de Mauguio, gardée alors que la FFVB a vidé ses pages). Cherchées dans les
// résultats de toutes les équipes, car l'adversaire d'aujourd'hui a pu jouer son brassage dans la poule d'une autre.
const estBrassage = en => !en.date && (en.termine || /brassage/i.test(en.titre || ''));
const premierePhase = en => !en.date && /\b1\s*(?:ère|re|e)\s+phase/i.test(en.titre || '');
function brassagesDe(n, eqId) {
  const vus = new Set(), out = [];
  for (const [id, ens] of Object.entries(D.resultats)) for (const en of ens) {
    if (!(estBrassage(en) || (id !== eqId && premierePhase(en))) || vus.has(en.source) || !en.classement.some(r => norm(r.nom) === n)) continue;
    vus.add(en.source); out.push({ en, eqId: id });
  }
  // poules de toute l'entité enregistrées chaque jour par le robot (data/ffvb-poules-*.json), phase terminée
  for (const en of D.poulesFfvb) if (en.terminee && !vus.has(en.source) && en.classement.some(r => norm(r.nom) === n)) { vus.add(en.source); out.push({ en, eqId: null }); }
  return out;
}
const phasesVues = []; // phases ouvrables depuis la fiche (boutons « phase de brassage »)
// Derniers matchs d'une équipe adverse : ses matchs dans les poules de notre équipe (contre nous et contre les autres),
// et dans les poules de brassage connues ; bouton pour voir chaque phase de brassage
function ficheAdverse(eqId, nom) {
  const eq = D.equipes.get(eqId);
  const n = norm(nom), nous = new Set((eq.nomsFed || []).map(norm));
  const brassages = brassagesDe(n, eqId);
  const vus = new Set(), liste = [];
  let rang = null;
  for (const en of D.resultats[eqId] || []) {
    const r = en.classement.find(x => norm(x.nom) === n);
    if (r && !en.date && !en.provisoire && !(rang && en.termine)) rang = { r, en }; // classement de la phase en cours d'abord
  }
  const sources = [...(D.resultats[eqId] || []), ...brassages.map(b => b.en)];
  for (const en of sources) {
    for (const m of [...en.matchs, ...(en.autres || [])]) {
      if (m.sd == null || (norm(m.dom) !== n && norm(m.ext) !== n)) continue;
      const cle = m.code || `${en.titre}|${m.journee}|${m.dom}|${m.ext}`;
      if (!vus.has(cle) && vus.add(cle)) liste.push({ m, en });
    }
  }
  liste.sort((a, b) => (b.m.date || '').localeCompare(a.m.date || '') || (b.m.journee || '').localeCompare(a.m.journee || '', 'fr', { numeric: true }));
  let v = 0;
  const lignes = liste.map(({ m, en }) => {
    if (norm(m.dom) === n ? m.sd > m.se : m.se > m.sd) v++;
    return ligneAdverse(m, n, nous, brassages.some(b => b.en === en));
  });
  phasesVues.length = 0;
  const boutons = brassages.map(({ en, eqId: id }) => {
    const r = en.classement.find(x => norm(x.nom) === n);
    const i = phasesVues.push({ en, eqId: id, nom, retour: eqId }) - 1;
    return `<button class="btn brassage" data-phase="${i}">🔀 Phase de brassage · ${esc(titrePhase(en))}<small>${r.rang}<sup>${r.rang === 1 ? 'er' : 'e'}</sup> sur ${en.classement.length}</small><span class="voir">›</span></button>`;
  }).join('');
  const dlg = dialogue();
  dlg.innerHTML = `<div class="fiche">
    <div class="fiche-haut"><span class="qui">${pastilles(eq)}</span><button class="fermer" data-fermer aria-label="Fermer">✕</button></div>
    <h2>${esc(nom)}</h2>
    ${rang ? `<div class="compet">${rang.r.rang}<sup>${rang.r.rang === 1 ? 'er' : 'e'}</sup> sur ${rang.en.classement.length} · ${rang.r.pts} pts · ${esc(rang.en.titre)}</div>` : ''}
    ${liste.length ? `<p class="note">${v} victoire${v > 1 ? 's' : ''}, ${liste.length - v} défaite${liste.length - v > 1 ? 's' : ''} · du plus récent au plus ancien</p>${lignes.join('')}`
      : '<p class="note">Aucun match joué connu pour cette équipe.</p>'}
    ${boutons ? `<div class="boutons-phases">${boutons}</div>` : ''}
    ${!boutons && (D.resultats[eqId] || []).some(en => estBrassage(en) || premierePhase(en)) ? '<p class="note">Son brassage s\'est joué dans une autre poule : la fédération ne publie plus ces résultats et l\'appli ne les a pas gardés.</p>' : ''}
  </div>`;
  dlg.showModal();
}
// « JUNIORS CADETTES 1ère phase POULE C » → « 1ère phase POULE C »
const titrePhase = en => (/(\d+\s*(?:ère|e|è?me)\s+phase.*|brassage.*)$/i.exec(en.titre)?.[1] || en.titre);
function ligneAdverse(m, n, nous, brassage = false) {
  const dom = norm(m.dom) === n;
  const gagne = dom ? m.sd > m.se : m.se > m.sd;
  const cls = x => (norm(x) === n ? 'lui' : nous.has(norm(x)) ? 'nous' : '');
  return `<div class="adv-match"><div class="adv-haut"><span class="note" style="margin:0">${m.date ? fmtDateCourt(m.date) : ''}${m.journee ? `${m.date ? ' · ' : ''}${esc(m.journee)}` : ''}${brassage ? ' · <span class="tag-brassage">brassage</span>' : ''}</span>
    <span class="res ${gagne ? 'g' : 'p'}">${gagne ? 'Victoire' : 'Défaite'}</span></div>
    <div class="adv-face"><span class="${cls(m.dom)}">${esc(m.dom)}</span><b>${m.sd}-${m.se}</b><span class="${cls(m.ext)}">${esc(m.ext)}</span></div>
    ${m.detail ? `<small class="note" style="margin:0">${esc(m.detail)}</small>` : ''}</div>`;
}
// Phase de brassage : classement final de la poule et matchs de l'adversaire dans cette poule
function fichePhase(i) {
  const { en, eqId, nom, retour } = phasesVues[i];
  const eq = eqId && D.equipes.get(eqId), eqR = D.equipes.get(retour);
  const n = norm(nom), nous = new Set((eqR.nomsFed || []).map(norm));
  const ms = [...en.matchs, ...(en.autres || [])].filter(m => m.sd != null && (norm(m.dom) === n || norm(m.ext) === n))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.journee || '').localeCompare(a.journee || '', 'fr', { numeric: true }));
  const dlg = dialogue();
  dlg.innerHTML = `<div class="fiche">
    <div class="fiche-haut"><button class="btn" data-retour-adverse="${esc(retour + '|' + nom)}">‹ ${esc(nom)}</button><button class="fermer" data-fermer aria-label="Fermer">✕</button></div>
    <h2>Phase de brassage</h2>
    <div class="compet">${esc(en.titre)}</div>
    ${tableClassement(en.classement.map(r => ({ ...r, nous: nous.has(norm(r.nom)) })), retour, n)}
    <h3 class="compet" style="margin:14px 0 0">Matchs de ${esc(nom)} dans cette poule</h3>
    ${ms.map(m => ligneAdverse(m, n, nous)).join('') || '<p class="note">Aucun match joué connu.</p>'}
    <p class="note">${eq ? `Source : ${esc(eq.court)} (${esc(eq.libelle)}). ` : 'Poule enregistrée par le robot avant que la fédération ne vide ses pages. '}<a href="${esc(en.source)}" target="_blank" rel="noopener">Voir sur le site de la fédération</a></p>
  </div>`;
  dlg.scrollTop = 0;
}
function tableClassement(cl, eqId, lui = '') {
  if (!cl.length) return '';
  return `<table><thead><tr><th>#</th><th class="nom">Équipe</th><th>Pts</th><th>J</th><th>G</th><th>P</th><th title="Différence de sets">±S</th></tr></thead><tbody>
    ${cl.map(r => `<tr class="${r.nous ? 'nous' : 'cliquable'}${lui && norm(r.nom) === lui ? ' lui' : ''}"${r.nous ? '' : ` data-adverse="${esc(eqId + '|' + r.nom)}"`}><td>${r.rang}</td><td class="nom">${esc(r.nom)}${r.nous ? '' : ' <span class="voir">›</span>'}</td><td>${r.pts}</td><td>${r.j}</td><td>${r.g}</td><td>${r.p}</td><td>${r.ds > 0 ? '+' : ''}${r.ds}</td></tr>`).join('')}
  </tbody></table>`;
}
function listeScores(ms, eq) {
  const joues = ms.filter(m => m.sd != null);
  if (!joues.length) return '<p class="note">Pas encore de match joué.</p>';
  return `<div class="res-matchs">${joues.map(m => {
    const [r] = scoresVus({ scores: [m] }, eq.nomsFed || []);
    // le match du calendrier s'il existe (lieu, heure), sinon la ligne de résultat seule
    const lie = m.code && D.matchs.find(x => x.equipe === eq.id && x.code === m.code && x.scores.length);
    const ref = lie ? m.code : '#' + (fichesRes.push({ ...m, scores: [m], adversaires: [r.adversaire] }) - 1);
    return `<div class="cliquable" data-match="${esc(eq.id + '|' + ref)}"><span class="j">${m.date ? fmtDateCourt(m.date).replace(/\/\d{4}$/, '') : esc(m.journee)}</span><span class="lien-adv" data-adverse="${esc(eq.id + '|' + r.adversaire)}">${esc(r.adversaire)}</span><span class="s ${r.gagne ? 'g' : 'p'}" style="color:var(--${r.gagne ? 'vert' : 'rouge'})">${r.pour}-${r.contre}</span></div>`;
  }).join('')}</div>`;
}
function vueResultats() {
  fichesRes.length = 0;
  const eqs = equipesVues();
  return eqs.map(eq => {
    const entrees = [...(D.resultats[eq.id] || [])].filter(en => en.classement.length || en.matchs.length).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const enCours = entrees.some(en => !en.termine && !en.provisoire); // phase terminée repliée seulement si la suivante a déjà des résultats
    const blocs = entrees.length ? entrees.map((en, i) => {
      const contenu = `${en.provisoire ? '<p class="note">Tirage de la poule : classement provisoire, en attente du 1<sup>er</sup> match.</p>' : ''}${tableClassement(en.classement, eq.id)}${listeScores(en.matchs, eq)}<p class="note"><a href="${esc(en.source)}" target="_blank" rel="noopener">Voir sur le site de la fédération</a></p>`;
      // coupes : le tour le plus récent ouvert, les précédents repliés
      return (i === 0 || !en.date) && (!en.termine || !enCours) ? `<h3 class="compet" style="margin:12px 0 0">${esc(en.titre)}</h3>${contenu}` : `<details><summary>${esc(en.titre)}${en.termine ? " (phase terminée)" : ""}</summary>${contenu}</details>`;
    }).join('') : '<p class="note">Pas encore de résultat.</p>';
    return `<section class="carte"><div class="equipe-titre"><b>${esc(eq.court)}</b><span class="compet">${esc(eq.libelle)}</span><span class="qui">${pastilles(eq)}</span></div>${blocs}</section>`;
  }).join('') || '<p class="vide">Aucune équipe.</p>';
}

// ---------- Salles ----------
function vueSalles() {
  const auj = todayParis();
  const parSalle = new Map();
  for (const m of matchsVus()) {
    const cle = m.salle || m.lieu;
    if (/à confirmer/i.test(cle)) continue;
    const x = parSalle.get(cle) || parSalle.set(cle, { s: D.salles.get(m.salle), lieu: m.lieu, matchs: [] }).get(cle);
    x.matchs.push(m);
  }
  const liste = [...parSalle.values()].map(x => ({ ...x, prochain: x.matchs.find(m => m.date >= auj && !m.scores.length) }));
  const aVenir = liste.filter(x => x.prochain).sort((a, b) => a.prochain.date.localeCompare(b.prochain.date));
  const passees = liste.filter(x => !x.prochain).sort((a, b) => (a.s?.nom || a.lieu).localeCompare(b.s?.nom || b.lieu, 'fr'));
  const carte = x => {
    const qui = [...new Set(x.matchs.flatMap(m => D.equipes.get(m.equipe).personnes))].map(id => D.personnes.get(id)).filter(Boolean);
    return `<article class="carte"><div class="haut"><b>${esc(x.s?.nom || x.lieu)}</b><span class="qui">${qui.map(p => `<span class="pastille" style="--c:${p.couleur}">${esc(p.prenom)}</span>`).join('')}</span></div>
      <div class="compet">${esc(x.s ? salleAdresse(x.s) : x.lieu)}</div>
      ${x.prochain ? `<div class="lieu">Prochain match : <b>${jourLibelle(x.prochain.date)}${x.prochain.heure ? ` à ${fmtHeure(x.prochain.heure)}` : ''}</b> · ${esc(D.equipes.get(x.prochain.equipe).court)} vs ${esc(adversaire(x.prochain))}</div>` : ''}
      ${boutonsSalle(x.s, x.lieu)}</article>`;
  };
  setTimeout(chargerAnnuaire);
  return `<h2>Rechercher une salle</h2>
    <p class="note">Annuaire des salles des clubs FFVB et des gymnases FSGT (volley34) : Aude, Gard, Hérault, Lozère, Pyrénées-Orientales.</p>
    <div class="recherche"><input type="search" id="annu-q" placeholder="Ville, salle ou club…" value="${esc(filtreAnnu.q)}" autocomplete="off">
      <select id="annu-dep" aria-label="Département"><option value="">Tous</option>${Object.entries(DEPS).map(([k, v]) => `<option value="${k}"${filtreAnnu.dep === k ? ' selected' : ''}>${k} · ${v}</option>`).join('')}</select></div>
    <div id="annuaire"></div>
    <h2>Prochains déplacements</h2>${aVenir.map(carte).join('') || '<p class="note">Aucune salle à venir.</p>'}
    ${passees.length ? `<details><summary>Salles des matchs passés (${passees.length})</summary>${passees.map(carte).join('')}</details>` : ''}`;
}

// ---------- Annuaire des gymnases (chargé à la demande) ----------
const DEPS = { 11: 'Aude', 30: 'Gard', 34: 'Hérault', 48: 'Lozère', 66: 'Pyrénées-Or.' };
const filtreAnnu = { q: '', dep: '' };
let annuaire = null;
async function chargerAnnuaire() {
  if (!annuaire) annuaire = await charger('data/gymnases.json').catch(() => []);
  afficherAnnuaire();
}
function afficherAnnuaire() {
  const el = $('#annuaire');
  if (!el || !annuaire) return;
  const mots = filtreAnnu.q.split(/\s+/).map(norm).filter(Boolean);
  // sans recherche, rien n'est listé : les prochains déplacements restent juste en dessous
  if (!mots.length && !filtreAnnu.dep) { el.innerHTML = ''; return; }
  const res = annuaire.filter(g => (!filtreAnnu.dep || g.dep === filtreAnnu.dep)
    && mots.every(m => norm([g.nom, g.ville, g.cp, g.adresse, ...(g.clubs || []), ...(g.autresNoms || [])].join(' ')).includes(m)));
  const MAX = 40;
  const carte = g => `<article class="carte"><div class="haut"><b>${esc(g.nom)}</b><span class="qui">${g.feds.map(f => `<span class="badge${f === 'FSGT' ? ' ext' : ''}">${f}</span>`).join('')}</span></div>
    <div class="compet">${esc(salleAdresse(g))}${g.autresNoms?.length ? ` · aussi « ${esc(g.autresNoms.join(' », « '))} »` : ''}</div>
    ${g.clubs?.length ? `<div class="lieu">🏐 ${esc(g.clubs.slice(0, 4).join(', '))}${g.clubs.length > 4 ? ` et ${g.clubs.length - 4} autre(s)` : ''}</div>` : ''}
    ${boutonsSalle(g, g.nom)}</article>`;
  el.innerHTML = `<p class="note">${res.length} gymnase${res.length > 1 ? 's' : ''}${res.length > MAX ? ` : les ${MAX} premiers sont affichés, précisez la recherche` : ''}</p>${res.slice(0, MAX).map(carte).join('')}`;
}
// lignes de match : ouverture au clavier aussi (Entrée, Espace)
$('#vue').addEventListener('keydown', e => { const f = e.target.closest?.('.mc[data-match]'); if (f && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const pd = e.target.closest('[data-dispo-msg]'); if (pd) toast(pd.dataset.dispoMsg, 4500); else ouvrirMatch(f.dataset.match); } });
$('#vue').addEventListener('input', e => {
  if (e.target.id === 'annu-q') { filtreAnnu.q = e.target.value; afficherAnnuaire(); }
  if (e.target.id === 'annu-dep') { filtreAnnu.dep = e.target.value; afficherAnnuaire(); }
  if (e.target.dataset.surnom) enregistrerSurnom(e.target.dataset.surnom, e.target.value);
});
$('#vue').addEventListener('change', e => {
  const c = e.target.closest('[data-moi-equipe]');
  if (!c) return;
  const moi = lireMoi();
  moi.equipes = moi.equipes.filter(id => id !== c.dataset.moiEquipe);
  if (c.checked) moi.equipes.push(c.dataset.moiEquipe);
  ecrireMoi(moi);
  const y = window.scrollY; afficher(); window.scrollTo(0, y);
});
$('#vue').addEventListener('click', e => {
  const pm = e.target.closest('[data-moi-prenom]');
  if (pm) { const p = pm.dataset.moiPrenom; const moi = lireMoi(); if (!p) localStorage.removeItem('moi'); else if (moi?.prenom !== p) ecrireMoi({ prenom: p, equipes: equipesParDefaut(p) }); afficher(); return; }
  if (e.target.closest('[data-surnoms-effacer]') && confirm('Effacer tous les surnoms ?')) { localStorage.removeItem('surnoms'); appliquerSurnoms(); afficherPersonnes(); afficher(); }
  if (e.target.closest('[data-onglet-retour]')) { etat.onglet = 'matchs'; localStorage.setItem('onglet', etat.onglet); afficher(); window.scrollTo(0, 0); }
});

// ---------- Agendas ----------
// Plateforme (comme ASVG Créneaux) : un iPad récent se présente comme un Mac tactile
const UA = navigator.userAgent || '';
const IPAD = /iPad/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const plateforme = /iPhone|iPod/.test(UA) || IPAD ? 'ios' : /Android/i.test(UA) ? 'android' : 'autre';
const SAFARI = !/CriOS|FxiOS|EdgiOS|OPiOS/.test(UA);
// Safari iOS : « Sur l'écran d'accueil » est caché derrière « En voir plus » dans le menu Partager
function tutoIos() {
  return `<ol class="tuto">
    ${SAFARI ? '' : `<li>Ouvrez de préférence cette page dans <b>Safari</b> (dans Chrome, le bouton Partager est dans la barre d'adresse et les étapes sont les mêmes).</li>`}
    <li>Touchez <b>Partager</b> <span class="icone-tuto" aria-hidden="true">⬆︎</span> (carré avec une flèche vers le haut ; selon la version d'iOS, il peut être dans le menu <b>•••</b>), ${IPAD ? 'en haut à droite' : 'en bas de l\'écran'}.</li>
    <li>Sur la ligne de boutons ronds (Copier, Ajouter à Signets, Ajouter à la liste de lecture…), touchez le dernier : <b>« En voir plus »</b> <span class="icone-tuto" aria-hidden="true">⌄</span>.</li>
    <li>Dans la liste qui s'affiche, choisissez <b>« Sur l'écran d'accueil »</b> <span class="icone-tuto" aria-hidden="true">⊞</span> (carré avec un +).</li>
    <li>Touchez <b>« Ajouter »</b>.</li></ol>`;
}
function carteAgenda(fichier, titre, sousTitre, couleur) {
  const ios = `<a class="btn${plateforme === 'ios' ? ' plein' : ''}" href="${icsWebcal(fichier)}">📱 iPhone / iPad</a>`;
  const android = `<a class="btn${plateforme === 'android' ? ' plein' : ''}" href="${icsGoogle(fichier)}" target="_blank" rel="noopener">🤖 Android (Google Agenda)</a>`;
  return `<article class="carte agenda"><div class="haut"><b>${esc(titre)}</b>${couleur ? `<span class="qui"><span class="pastille" style="--c:${couleur}">${esc(titre)}</span></span>` : ''}</div>
    <div class="compet">${esc(sousTitre)}</div>
    <div class="boutons">${plateforme === 'android' ? android + ios : ios + android}<button class="btn" data-copier="${icsHttps(fichier)}">📋 Copier le lien</button></div></article>`;
}
function vueAgendas() {
  const personnes = etat.personne === 'tous' ? D.config.personnes : [D.personnes.get(etat.personne)];
  const equipesDe = p => p.equipes.map(id => D.equipes.get(id)?.court && `${D.equipes.get(id).court} (${D.equipes.get(id).libelle})`).filter(Boolean).join(' · ');
  return `<h2>S'abonner aux matchs</h2>
    <p class="note">L'agenda se met à jour tout seul : nouveaux matchs, changements d'horaire ou de salle, et score une fois le match joué. Rappel la veille de chaque match.</p>
    ${etat.personne === 'tous' ? carteAgenda('famille.ics', 'Toute la famille', 'Tous les matchs, avec le prénom dans le titre') : ''}
    ${equipeChoisie() ? carteAgenda(`equipe-${equipeChoisie().id}.ics`, equipeChoisie().court, equipeChoisie().libelle, personnes[0].couleur)
      : personnes.map(p => carteAgenda(`${p.id}.ics`, p.prenom, equipesDe(p), p.couleur)).join('')}
    ${personneParEquipe() && !equipeChoisie() ? '<p class="note">Pour suivre une seule équipe, choisissez-la dans le menu sous « ' + esc(personneParEquipe().prenom) + ' ».</p>' : ''}
    <section class="carte aide"><b>📱 Sur iPhone</b><ol><li>Touchez « iPhone / iPad ».</li><li>Confirmez avec « S'abonner », puis « Ajouter ».</li></ol>
    <p>Pour régler la fréquence de mise à jour : Réglages › Calendrier › Comptes › Abonnements.</p></section>
    <section class="carte aide"><b>🤖 Sur Android</b><ol><li>Touchez « Android (Google Agenda) » : la page Google Agenda s'ouvre dans le navigateur. Elle doit être connectée au même compte Google que le téléphone.</li>
    <li>Confirmez avec « Ajouter ».</li><li>Dans l'appli Agenda : Menu › Paramètres, touchez le nouvel agenda et activez « Synchroniser ».</li></ol>
    <p>Si le bouton ne fonctionne pas : « Copier le lien », puis sur calendar.google.com › Autres agendas › + › À partir de l'URL. Google rafraîchit les abonnements toutes les quelques heures.</p></section>
    ${carteRobot()}`;
}
async function copier(texte) {
  try { await navigator.clipboard.writeText(texte); toast('Lien copié'); } catch { prompt('Copiez ce lien :', texte); }
}
let tToast;
function toast(t, ms = 1800) { const el = $('#toast'); el.textContent = t; el.classList.add('vu'); clearTimeout(tToast); tToast = setTimeout(() => el.classList.remove('vu'), ms); }

// ---------- Mises à jour sans réinstaller ----------
// À chaque retour sur l'appli : recherche d'une nouvelle version (sw.js) et données rechargées si elles datent.
// Nouvelle version installée → la page se recharge toute seule.
let chargeA = Date.now();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const dejaControlee = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  });
  let recharge = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!dejaControlee || recharge) return; // première installation : rien à recharger
    recharge = true;
    toast('Nouvelle version : mise à jour…');
    setTimeout(() => location.reload(), 600);
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - chargeA > 30 * 60 * 1000) { chargeA = Date.now(); demarrer(); }
});
// ---------- Mise à jour automatique (comme ASVG) ----------
// À l'ouverture et à chaque retour sur l'appli : version en ligne (lue dans sw.js) ≠ version installée
// → caches vidés et rechargement, sans rien demander.
async function versionEnLigne() {
  const r = await fetch('sw.js?t=' + Date.now(), { cache: 'no-store' });
  const v = (await r.text()).match(/garby-volley-v(\d+)/)?.[1];
  return v ? +v : null;
}
async function mettreAJourAppli() {
  toast('Nouvelle version : mise à jour…');
  try {
    await (await navigator.serviceWorker?.getRegistration())?.update();
    for (const k of await caches.keys()) await caches.delete(k);
  } catch { /* rien */ }
  setTimeout(() => location.reload(), 600);
}
async function verifierVersion(manuel = false) {
  try {
    const v = await versionEnLigne();
    if (!v || v <= VERSION) { if (manuel) toast(`Appli à jour (version ${VERSION})`); return; }
    // une seule tentative automatique par version et par quart d'heure (le site met jusqu'à 10 min à servir les nouveaux fichiers)
    const essai = JSON.parse(localStorage.getItem('garby-maj') || '{}');
    if (!manuel && essai.v === v && Date.now() - essai.t < 15 * 60 * 1000) return;
    localStorage.setItem('garby-maj', JSON.stringify({ v, t: Date.now() }));
    mettreAJourAppli();
  } catch { if (manuel) toast('Vérification impossible (connexion internet ?)'); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') verifierVersion(); });
setTimeout(verifierVersion, 3000);
// ---------- Mise à jour des données (bouton ⟳ de l'en-tête), pour tout le monde ----------
// Le robot (GitHub Actions) interroge volley34.fr et ffvbbeach.org toutes les heures et publie data/ et ics/.
// ⟳ appelle un webhook de Home Assistant (garby.synology.me) qui garde la clé GitHub et lance le robot
// (au plus une fois toutes les 5 min) ; l'appli suit le robot par l'API publique de GitHub puis recharge les données.
// Relais injoignable (ex. Wi-Fi de la maison, sans boucle NAT) : les dernières données publiées sont rechargées.
const ROBOT = { webhook: 'https://garby.synology.me/api/webhook/garby-volley-robot-27a31d61248dfa519a', runs: 'https://api.github.com/repos/aucunlien34/garby-volley/actions/workflows/sync.yml/runs?per_page=5' };
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const depuisQuand = t => { const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : `il y a ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
async function passagesRobot() {
  const r = await fetch(ROBOT.runs, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return (await r.json()).workflow_runs || [];
}
let majEnCours = false;
async function rechargerDonnees() { await demarrer(); chargeA = Date.now(); }
async function majDonnees() {
  if (majEnCours) return toast('Mise à jour déjà en cours…');
  majEnCours = true;
  const btn = $('#btnMaj'); btn.classList.add('tourne');
  try {
    const depuis = Date.now();
    try {
      await fetch(ROBOT.webhook, { method: 'POST', mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(6000) });
    } catch {
      await rechargerDonnees();
      let quand = '';
      try { const r = (await passagesRobot()).find(x => x.conclusion === 'success'); if (r) quand = ` (robot passé ${depuisQuand(r.updated_at)})`; } catch { /* rien */ }
      toast(`Robot injoignable d'ici (Wi-Fi de la maison ?) : données rechargées${quand}`);
      return;
    }
    toast('Robot lancé : FFVB et volley34 interrogés (2 à 4 min)…');
    // le passage lancé (ou, si un autre vient d'être lancé il y a moins de 5 min, celui-là)
    const fin = Date.now() + 8 * 60000;
    let run = null;
    while (Date.now() < fin) {
      await pause(20000);
      try { run = (await passagesRobot()).find(x => Date.parse(x.created_at) >= depuis - 5 * 60000) || null; } catch { run = null; }
      if (!run && Date.now() - depuis > 90000) break; // rien de lancé : relais pas encore actif ou en panne
      if (run?.status === 'completed') break;
    }
    if (!run) { await rechargerDonnees(); toast('Le robot n’a pas démarré : données rechargées'); return; }
    if (run.status !== 'completed') { toast('Le robot tourne encore : touchez ⟳ dans quelques minutes'); return; }
    if (run.conclusion !== 'success') { await rechargerDonnees(); toast(`Le robot a échoué (${run.conclusion}) : données rechargées`); return; }
    toast('Robot terminé, publication des données…');
    await pause(45000); // délai de mise en ligne GitHub Pages
    await rechargerDonnees();
    toast('✔ Données à jour');
  } catch (e) {
    toast('Mise à jour : ' + e.message);
    rechargerDonnees().catch(() => {});
  } finally {
    majEnCours = false; btn.classList.remove('tourne');
  }
}
$('#btnMaj').addEventListener('click', majDonnees);
const carteRobot = () => `<section class="carte aide"><b>⟳ Mise à jour des données</b>
  <p>Le robot interroge la FFVB et volley34 toutes les heures. Le bouton ⟳ en haut le lance tout de suite (2 à 4 min), puis recharge les données.</p>
  <p>À la maison en Wi-Fi, le lancement peut être impossible : ⟳ recharge alors les dernières données publiées. En 4G, il marche toujours.</p></section>`;
// bouton du pied de page
function majManuelle() { toast('Recherche d’une mise à jour…'); verifierVersion(true); }
demarrer();
