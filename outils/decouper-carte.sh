#!/usr/bin/env bash
# Découpe la carte de la zone (carte/zone.txt : ouest,sud,est,nord) dans la carte mondiale
# gratuite de Protomaps (données OpenStreetMap). Tourne sur GitHub à la mise en ligne.
# Usage : bash outils/decouper-carte.sh sortie.pmtiles
set -euo pipefail

sortie="$1"
zone="$(tr -d ' \n' < carte/zone.txt)"
outil="$(mktemp -d)"
mkdir -p "$(dirname "$sortie")"

# L'outil pmtiles, depuis sa page officielle de versions.
fichier="$(gh release view --repo protomaps/go-pmtiles --json assets --jq '.assets[].name' | grep -i 'linux' | grep -Ei 'x86_64|amd64' | grep -E '\.tar\.gz$' | head -n 1)"
gh release download --repo protomaps/go-pmtiles --pattern "$fichier" --dir "$outil"
tar -xzf "$outil/$fichier" -C "$outil"

# La carte mondiale est refaite chaque jour et gardée une semaine : on prend la plus récente.
for recul in 0 1 2 3 4 5 6 7 8 9; do
  jour="$(date -u -d "-$recul day" +%Y%m%d)"
  adresse="https://build.protomaps.com/$jour.pmtiles"
  if curl -sfI "$adresse" > /dev/null; then
    echo "Carte du $jour, zone $zone"
    "$outil/pmtiles" extract "$adresse" "$sortie" --bbox="$zone" --maxzoom=15
    ls -l "$sortie"
    exit 0
  fi
done

echo "Aucune carte récente trouvée sur build.protomaps.com" >&2
exit 1
