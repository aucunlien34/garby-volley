// Module partagé entre l'appli (navigateur) et le robot de synchro (Node).
// Aucune dépendance, aucun accès au DOM. Repris d'ASVG Créneaux.

export const SITE_URL = 'https://aucunlien34.github.io/garby-volley/';
export const TZ = 'Europe/Paris';

// ---------- Textes ----------
export function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}
export const cleanSpaces = s => String(s || '').replace(/\s+/g, ' ').trim();
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// « ARAGO DE SETE VOLLEY-BALL 5 » → « Arago De Sete Volley-Ball 5 »
export const joliNom = s => cleanSpaces(s).toLowerCase().replace(/(^|[\s/('’-])\p{L}/gu, c => c.toUpperCase())
  .replace(/\b(Vb|Vbc|Asvg|Mcvb|Hvb|Uga|As|Us|Sc|Ac|Ca|Ol|Ec|Asc|Ms)\b/g, m => m.toUpperCase())
  .replace(/(?<=.)\b(De|Du|Des|La|Le|Les|Et|En|Sur)\b/g, m => m.toLowerCase());

// ---------- Dates (chaînes 'YYYY-MM-DD', calculs en UTC pour éviter les décalages) ----------
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const JOURS_C = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export { JOURS, MOIS };

export function d2u(ds) { const [y, m, d] = ds.split('-').map(Number); return Date.UTC(y, m - 1, d); }
export function u2d(t) { return new Date(t).toISOString().slice(0, 10); }
export const addDays = (ds, n) => u2d(d2u(ds) + n * 86400000);
export const weekday = ds => new Date(d2u(ds)).getUTCDay();
export const daysBetween = (a, b) => Math.round((d2u(b) - d2u(a)) / 86400000);

export function parisParts(date) {
  const f = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, heure: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
}
export function todayParis() { return parisParts(new Date()).date; }
export function parseNetDate(s) { const m = /\/Date\((-?\d+)\)\//.exec(s || ''); return m ? new Date(Number(m[1])) : null; }

export function fmtDateCourt(ds) { const [y, m, d] = ds.split('-'); return `${JOURS_C[weekday(ds)]} ${d}/${m}/${y}`; }
export function fmtDateLong(ds) { const [y, m, d] = ds.split('-').map(Number); return `${JOURS[weekday(ds)]} ${d} ${MOIS[m - 1]} ${y}`; }
export function fmtMois(ds) { const [y, m] = ds.split('-').map(Number); return `${MOIS[m - 1]} ${y}`; }
export const fmtHeure = h => (h || '').replace(':', 'h');
export const saisonLabel = s => `${s - 1}-${s}`;
export function saisonCourante(ds = todayParis()) { const [y, m] = ds.split('-').map(Number); return m < 8 ? y : y + 1; }

// ---------- Salles ----------
export function salleAdresse(s) {
  if (!s) return '';
  return cleanSpaces([s.adresse, [s.cp, s.ville].filter(Boolean).join(' ')].filter(Boolean).join(', ').replace(/,\s*,/g, ','));
}
export function salleLien(s, type) {
  if (!s) return null;
  if (s.lat && s.lon) {
    if (type === 'waze') return `https://waze.com/ul?ll=${s.lat},${s.lon}&navigate=yes`;
    return `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}`;
  }
  const q = encodeURIComponent(s.adresse ? salleAdresse(s) : `${s.nom}, ${s.cp || ''} ${s.ville || ''}`);
  return type === 'waze' ? `https://waze.com/ul?q=${q}&navigate=yes` : `https://www.google.com/maps/search/?api=1&query=${q}`;
}

// ---------- Matchs ----------
// match : { code, equipe, date, heure, dom, ext, domicile, lieu, salle, adversaires?, scores:[{dom,ext,sd,se,detail}] }
export const adversaire = m => m.adversaires?.length ? m.adversaires.join(', ') : (m.domicile ? m.ext : m.dom);
export const estJoue = m => (m.scores || []).length > 0;
// Bilan vu de notre équipe : « 3-1 » (gagné) ; pour une triangulaire, un score par adversaire
export function scoresVus(m, nomsNous) {
  const nous = new Set(nomsNous.map(norm));
  return (m.scores || []).map(s => {
    const dom = nous.has(norm(s.dom));
    const pour = dom ? s.sd : s.se, contre = dom ? s.se : s.sd;
    return { adversaire: dom ? s.ext : s.dom, pour, contre, gagne: pour > contre, detail: s.detail || '' };
  });
}

// ---------- Abonnements agenda ----------
export const icsHttps = fichier => `${SITE_URL}ics/${fichier}`;
export const icsWebcal = fichier => icsHttps(fichier).replace(/^https:/, 'webcal:');
// Google Agenda (Android) : ajout d'un agenda par URL
export const icsGoogle = fichier => `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(icsWebcal(fichier))}`;

// ---------- iCalendar ----------
const VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Paris',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE'];
const icsEsc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  // repli à 75 octets (UTF-8) sans couper un caractère
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts = []; let cur = ''; let len = 0;
  for (const ch of line) {
    const l = enc.encode(ch).length;
    if (len + l > (parts.length ? 74 : 75)) { parts.push(cur); cur = ''; len = 0; }
    cur += ch; len += l;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}
const hmin = h => { const [a, b] = String(h || '0:0').split(':').map(Number); return a * 60 + b; };
const icsLocal = (date, heure) => `${date.replace(/-/g, '')}T${(heure || '00:00').replace(':', '')}00`;

// opts : { nom, matchs, salles (Map code→salle), equipes (Map id→équipe), prenoms (fn équipe → « Marion »), avecPrenom }
export function construireICS({ nom, matchs, salles, equipes, prenoms, avecPrenom = false }) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Garby Volley//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEsc(nom)}`, 'X-WR-TIMEZONE:Europe/Paris', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H', ...VTIMEZONE];
  for (const m of [...matchs].sort((a, b) => (a.date + (a.heure || '')).localeCompare(b.date + (b.heure || '')))) {
    const eq = equipes.get(m.equipe);
    const s = salles.get(m.salle);
    const sansHeure = !m.heure;
    const duree = m.adversaires?.length > 1 ? 240 : 120;
    const fin = hmin(m.heure) + duree;
    const hFin = `${String(Math.floor(fin / 60) % 24).padStart(2, '0')}:${String(fin % 60).padStart(2, '0')}`;
    const res = scoresVus(m, eq?.nomsFed || []);
    const bilan = res.length ? ` · ${res.map(r => `${r.gagne ? '✅' : '❌'} ${r.pour}-${r.contre}`).join(' ')}` : '';
    const qui = avecPrenom ? `${prenoms(m.equipe)} · ` : '';
    const summary = `🏐 ${qui}${sansHeure ? '⏰? ' : ''}${m.domicile ? '🏠' : '🚗'} ${eq?.court || ''} vs ${adversaire(m)}${bilan}`;
    const desc = [
      `${eq?.libelle || ''}${m.tour ? ` · ${m.tour}` : ''}`,
      `${m.domicile ? 'À domicile' : 'À l\'extérieur'}${sansHeure ? ' · heure à confirmer' : ''}`,
      m.adversaires?.length ? `Adversaires : ${m.adversaires.join(', ')}` : `${m.dom} reçoit ${m.ext}`,
      res.length ? `Résultat : ${res.map(r => `${r.gagne ? 'victoire' : 'défaite'} ${r.pour}-${r.contre} contre ${r.adversaire}${r.detail ? ` (${r.detail})` : ''}`).join(' ; ')}` : '',
      `Lieu : ${m.lieu}`,
      s ? `Adresse : ${salleAdresse(s)}` : '',
      s ? `Waze : ${salleLien(s, 'waze')}` : '',
      s ? `Google Maps : ${salleLien(s, 'maps')}` : '',
      `Appli : ${SITE_URL}`,
    ].filter(Boolean).join('\n');
    L.push('BEGIN:VEVENT',
      `UID:${m.code}-${m.equipe}@garby-volley`,
      `DTSTAMP:${(m.maj || '2026-09-01').replace(/-/g, '')}T000000Z`,
      sansHeure ? `DTSTART;VALUE=DATE:${m.date.replace(/-/g, '')}` : `DTSTART;TZID=Europe/Paris:${icsLocal(m.date, m.heure)}`,
      sansHeure ? `DTEND;VALUE=DATE:${addDays(m.date, 1).replace(/-/g, '')}` : `DTEND;TZID=Europe/Paris:${icsLocal(fin >= 1440 ? addDays(m.date, 1) : m.date, hFin)}`,
      `SUMMARY:${icsEsc(summary)}`,
      `LOCATION:${icsEsc(s ? `${m.lieu}, ${salleAdresse(s)}` : m.lieu)}`,
      s && s.lat ? `GEO:${s.lat};${s.lon}` : '',
      `DESCRIPTION:${icsEsc(desc)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(summary)}`, 'TRIGGER:-PT24H', 'END:VALARM',
      'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.filter(Boolean).map(fold).join('\r\n') + '\r\n';
}
