#!/bin/sh
# Robot de synchro supplémentaire, lancé chaque heure par le planificateur de tâches du Synology.
# Le robot GitHub (.github/workflows/sync.yml) reste le robot principal : celui-ci ne fait que l'épauler
# depuis une connexion de particulier. Si les deux publient en même temps, la version déjà en ligne gagne.
# Appelé par la commande d'amorçage (outils/robot-nas.md du dépôt asvg-creneaux) après mise à jour du dépôt ; GH_TOKEN requis.
REPO=aucunlien34/garby-volley
CHEMINS="data ics"

[ -n "$GH_TOKEN" ] || { echo "GH_TOKEN manquant"; exit 1; }
cd "$(dirname "$0")/.." || exit 1
export GITHUB_REPOSITORY=$REPO
URL="https://x-access-token:${GH_TOKEN}@github.com/${REPO}.git"

# Dépendances : seulement si package-lock.json a changé depuis la dernière installation
EMPREINTE=$(cksum package-lock.json | cut -d' ' -f1)
if [ ! -d node_modules ] || [ "$(cat node_modules/.empreinte 2>/dev/null)" != "$EMPREINTE" ]; then
  npm ci --no-audit --no-fund --omit=dev --loglevel=error || exit 1
  echo "$EMPREINTE" > node_modules/.empreinte
fi

node scripts/sync.mjs || exit 1

git add $CHEMINS
if git diff --cached --quiet; then echo "Rien de nouveau"; exit 0; fi
git -c user.name=garby-volley-nas -c user.email=aucunlien34@users.noreply.github.com \
  commit -qm "Synchro volley34 + FFVB (NAS) $(date -u +%Y-%m-%d)"

for essai in 1 2 3; do
  git push -q "$URL" HEAD:main && { echo "Publié"; exit 0; }
  git fetch -q https://github.com/${REPO}.git main
  if ! git rebase -q FETCH_HEAD; then
    git rebase --abort
    echo "Le robot GitHub a publié entre-temps : sa version est gardée"
    exit 0
  fi
done
echo "Publication impossible"; exit 1
