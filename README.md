# Garby Volley

Appli web (PWA) qui regroupe les matchs de volley de la famille : calendrier, résultats et classements, salles avec lien Waze, et agendas auxquels s'abonner (iPhone et Android).

Site : https://aucunlien34.github.io/garby-volley/

## Fonctionnement

- `data/config.json` : personnes et équipes suivies.
  - FFVB : entité (`codent`), numéro de club, numéro d'équipe éventuel, filtre de poules ou de divisions. Les poules sont retrouvées chaque jour, ce qui suit les changements de phase.
  - FSGT : nom de l'équipe sur volley34.fr.
- `scripts/sync.mjs` (GitHub Action, 4 fois par jour) interroge volley34.fr et ffvbbeach.org, puis publie `data/` et `ics/` :
  - `famille.ics` : tous les matchs ;
  - un fichier `.ics` par personne.
- `data/salles-verif.json` : corrections manuelles d'adresses ou de GPS.

Code repris d'[ASVG Créneaux](https://github.com/aucunlien34/asvg-creneaux).

Synchro locale : `npm install` puis `npm run sync`. Serveur local : `npm run serve`.
