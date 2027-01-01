"""Fabrique une petite ville d'essai au format de la vraie carte (schéma Protomaps v4), au centre de
Grenoble : des rues qui serpentent un peu, deux grands axes, des immeubles, des parcs, une rivière.
Fabrique aussi une tournée d'essai sur ces rues, au format des traces de l'appli.

Sert à vérifier l'affichage, les polices, le hors-ligne et le guidage sans dépendre d'un téléchargement.
Les noms de rues sont de vrais noms grenoblois, mais le plan est inventé.

Usage : python3 outils/ville-essai.py carte.pmtiles [trace.json]
"""
import gzip
import json
import math
import random
import sys

import mapbox_vector_tile
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from shapely.geometry import LineString, Point, Polygon, box

CENTRE = (5.7245, 45.1885)
M_LAT = 111195.0
M_LON = M_LAT * math.cos(math.radians(CENTRE[1]))
PAS = 130.0  # mètres entre deux rues
N = 9  # rues dans chaque sens
DEMI = PAS * (N + 1) / 2
ZOOM_MAX = 15
ETENDUE = 4096
MARGE = 64

NOMS_EO = ["Rue Ampère", "Rue Nicolas Chorier", "Rue d'Alembert", "Cours Berriat", "Rue Abbé Grégoire",
           "Rue Marx Dormoy", "Rue Anatole France", "Rue de Stalingrad", "Rue Général Mangin"]
NOMS_NS = ["Rue Pierre Semard", "Rue de Turenne", "Rue Lesdiguières", "Cours Jean Jaurès", "Rue Thiers",
           "Rue Lakanal", "Rue Condorcet", "Rue du Drac", "Rue Diderot"]
GRANDS = {"Cours Berriat", "Cours Jean Jaurès"}


def vers_geo(x, y):
    """Mètres autour du centre (x vers l'est, y vers le nord) -> (lon, lat)."""
    return CENTRE[0] + x / M_LON, CENTRE[1] + y / M_LAT


def y_rue_eo(i, x):
    """Ordonnée de la rue est-ouest numéro i (1..N) à l'abscisse x : elle ondule doucement."""
    ampleur = 5 if NOMS_EO[i - 1] in GRANDS else 14
    return -DEMI + i * PAS + ampleur * math.sin(x / 95.0 + i * 1.7)


def x_rue_ns(j, y):
    ampleur = 5 if NOMS_NS[j - 1] in GRANDS else 14
    return -DEMI + j * PAS + ampleur * math.sin(y / 110.0 + j * 2.3)


def croisement(i, j):
    """Point où la rue est-ouest i croise la rue nord-sud j."""
    x, y = -DEMI + j * PAS, -DEMI + i * PAS
    for _ in range(30):
        y = y_rue_eo(i, x)
        x = x_rue_ns(j, y)
    return x, y_rue_eo(i, x)


def ligne_eo(i, x0, x1, pas=10.0):
    n = max(1, int(abs(x1 - x0) / pas))
    return [(x0 + (x1 - x0) * k / n, y_rue_eo(i, x0 + (x1 - x0) * k / n)) for k in range(n + 1)]


def ligne_ns(j, y0, y1, pas=10.0):
    n = max(1, int(abs(y1 - y0) / pas))
    return [(x_rue_ns(j, y0 + (y1 - y0) * k / n), y0 + (y1 - y0) * k / n) for k in range(n + 1)]


def rues():
    bout = DEMI - PAS * 0.45
    resultat = []
    for i, nom in enumerate(NOMS_EO, start=1):
        resultat.append((nom, nom in GRANDS, ligne_eo(i, -bout, bout)))
    for j, nom in enumerate(NOMS_NS, start=1):
        resultat.append((nom, nom in GRANDS, ligne_ns(j, -bout, bout)))
    return resultat


def immeubles():
    """Quelques rectangles par pâté de maisons, en retrait des rues."""
    hasard = random.Random(7)
    formes = []
    for i in range(1, N):
        for j in range(1, N):
            if (i, j) in PARCS:
                continue
            x0, y0 = croisement(i, j)
            x1, y1 = croisement(i + 1, j + 1)
            retrait = 22
            for _ in range(hasard.randint(3, 5)):
                largeur, hauteur = hasard.uniform(18, 42), hasard.uniform(14, 34)
                cx = hasard.uniform(x0 + retrait + largeur / 2, x1 - retrait - largeur / 2)
                cy = hasard.uniform(y0 + retrait + hauteur / 2, y1 - retrait - hauteur / 2)
                formes.append([(cx - largeur / 2, cy - hauteur / 2), (cx + largeur / 2, cy - hauteur / 2),
                               (cx + largeur / 2, cy + hauteur / 2), (cx - largeur / 2, cy + hauteur / 2)])
    return formes


PARCS = {(2, 6), (6, 2), (6, 3)}
REPERES = [("Parc Paul Mistral", "park", (2, 6)), ("Jardin de Ville", "park", (6, 2)), ("École Ampère", "school", (3, 3)),
           ("Stade Lesdiguières", "stadium", (4, 6)), ("Supermarché", "supermarket", (3, 5)), ("Mairie", "townhall", (5, 4))]


def parcs():
    formes = []
    for i, j in PARCS:
        x0, y0 = croisement(i, j)
        x1, y1 = croisement(i + 1, j + 1)
        r = 14
        formes.append([(x0 + r, y0 + r), (x1 - r, y0 + r), (x1 - r, y1 - r), (x0 + r, y1 - r)])
    return formes


def riviere():
    haut = DEMI + 40
    sud = [(x, haut + 25 * math.sin(x / 180.0)) for x in range(int(-DEMI - 400), int(DEMI + 401), 40)]
    nord = [(x, y + 70) for x, y in reversed(sud)]
    return sud + nord


# ───────── La carte ─────────

def mercator(lon, lat):
    return (lon + 180.0) / 360.0, (1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0


def vers_tuile(points, z, tx, ty):
    n = 2 ** z
    sortie = []
    for x, y in points:
        mx, my = mercator(*vers_geo(x, y))
        sortie.append(((mx * n - tx) * ETENDUE, (my * n - ty) * ETENDUE))
    return sortie


def tuile(z, tx, ty, donnees):
    cadre = box(-MARGE, -MARGE, ETENDUE + MARGE, ETENDUE + MARGE)
    couches = [{"name": "earth", "features": [{"geometry": box(0, 0, ETENDUE, ETENDUE), "properties": {"kind": "earth"}}]}]

    def decoupe(forme):
        g = forme.intersection(cadre)
        return None if g.is_empty else g

    eau = decoupe(Polygon(vers_tuile(donnees["riviere"], z, tx, ty)))
    if eau is not None:
        couches.append({"name": "water", "features": [{"geometry": eau, "properties": {"kind": "water"}}]})

    verts = [g for g in (decoupe(Polygon(vers_tuile(p, z, tx, ty))) for p in donnees["parcs"]) if g is not None]
    if verts and z >= 11:
        couches.append({"name": "landuse", "features": [{"geometry": g, "properties": {"kind": "park"}} for g in verts]})

    if z >= 14:
        batis = [g for g in (decoupe(Polygon(vers_tuile(p, z, tx, ty))) for p in donnees["immeubles"]) if g is not None]
        if batis:
            couches.append({"name": "buildings", "features": [{"geometry": g, "properties": {"kind": "building"}} for g in batis]})

    traits = []
    if z >= 11:
        for nom, grande, points in donnees["rues"]:
            if not grande and z < 13:
                continue
            ligne = decoupe(LineString(vers_tuile(points, z, tx, ty)))
            if ligne is None:
                continue
            traits.append({"geometry": ligne, "properties": {
                "kind": "major_road" if grande else "minor_road",
                "kind_detail": "primary" if grande else "residential",
                "name": nom, "min_zoom": 11 if grande else 13}})
    if traits:
        couches.append({"name": "roads", "features": traits})

    if z >= 14:
        lieux = []
        for nom, genre, (i, j) in donnees["reperes"]:
            x0, y0 = croisement(i, j)
            x1, y1 = croisement(i + 1, j + 1)
            ou = Point(vers_tuile([((x0 + x1) / 2, (y0 + y1) / 2)], z, tx, ty)[0])
            if 0 <= ou.x < ETENDUE and 0 <= ou.y < ETENDUE:
                lieux.append({"geometry": ou, "properties": {"kind": genre, "name": nom, "min_zoom": 14}})
        if lieux:
            couches.append({"name": "pois", "features": lieux})

    ville = Point(vers_tuile([(0, 0)], z, tx, ty)[0])
    if 0 <= ville.x < ETENDUE and 0 <= ville.y < ETENDUE:
        couches.append({"name": "places", "features": [{"geometry": ville, "properties": {
            "kind": "locality", "kind_detail": "city", "name": "Grenoble", "min_zoom": 5, "population": 158000, "population_rank": 9}}]})

    return gzip.compress(mapbox_vector_tile.encode(couches, default_options={"y_coord_down": True, "extents": ETENDUE}))


def ecrire_carte(sortie):
    donnees = {"rues": rues(), "immeubles": immeubles(), "parcs": parcs(), "riviere": riviere(), "reperes": REPERES}
    ouest, sud = vers_geo(-DEMI - 150, -DEMI - 150)
    est, nord = vers_geo(DEMI + 150, DEMI + 200)
    tuiles = []
    for z in range(0, ZOOM_MAX + 1):
        n = 2 ** z
        x0, y1 = mercator(ouest, sud)
        x1, y0 = mercator(est, nord)
        for tx in range(int(x0 * n), int(x1 * n) + 1):
            for ty in range(int(y0 * n), int(y1 * n) + 1):
                tuiles.append((zxy_to_tileid(z, tx, ty), z, tx, ty))
    tuiles.sort()
    e7 = lambda v: int(round(v * 1e7))
    with open(sortie, "wb") as fichier:
        ecrivain = Writer(fichier)
        for identifiant, z, tx, ty in tuiles:
            ecrivain.write_tile(identifiant, tuile(z, tx, ty, donnees))
        ecrivain.finalize(
            {"tile_type": TileType.MVT, "tile_compression": Compression.GZIP, "min_zoom": 0, "max_zoom": ZOOM_MAX,
             "min_lon_e7": e7(ouest), "min_lat_e7": e7(sud), "max_lon_e7": e7(est), "max_lat_e7": e7(nord),
             "center_zoom": 14, "center_lon_e7": e7(CENTRE[0]), "center_lat_e7": e7(CENTRE[1])},
            {"name": "Ville d'essai", "attribution": "Carte d'essai fabriquée", "vector_layers": [
                {"id": c, "fields": {}} for c in ("earth", "water", "landuse", "buildings", "roads", "pois", "places")]},
        )
    print(f"{len(tuiles)} tuiles écrites dans {sortie}")


# ───────── La tournée d'essai ─────────

def tournee():
    """Le chemin d'une tournée : une suite de (nom de rue, points en mètres)."""
    def eo(i, ja, jb):
        return NOMS_EO[i - 1], ligne_eo(i, croisement(i, ja)[0], croisement(i, jb)[0], 4.0)

    def ns(j, ia, ib):
        return NOMS_NS[j - 1], ligne_ns(j, croisement(ia, j)[1], croisement(ib, j)[1], 4.0)

    return [
        eo(4, 2, 5),   # Cours Berriat vers l'est
        ns(5, 4, 2),   # à droite, Rue Thiers vers le sud
        eo(2, 5, 7),   # à gauche, Rue Nicolas Chorier vers l'est
        ns(7, 2, 5),   # à gauche, Rue Condorcet vers le nord
        eo(5, 7, 6),   # à gauche, Rue Abbé Grégoire vers l'ouest
        eo(5, 6, 8),   # demi-tour, la même rue vers l'est
        ns(8, 5, 7),   # à gauche, Rue du Drac vers le nord
    ]


def ecrire_trace(sortie):
    hasard = random.Random(11)
    points, arrets, noms, demi_tours = [], [], [], []
    t = 0.0
    depuis_arret = 0.0
    precedent = None
    troncons = tournee()
    for k, (nom, ligne) in enumerate(troncons):
        # La rue n'est notée qu'un peu après le virage, comme le fait l'appli.
        noms.append({"s": round(t + (2.0 if k else 0.0), 1), "nom": nom})
        if k and troncons[k - 1][0] == nom:
            x, y = ligne[0]
            lon, lat = vers_geo(x, y)
            demi_tours.append({"s": round(t, 1), "lat": round(lat, 6), "lon": round(lon, 6)})
        longueur = sum(math.dist(ligne[n], ligne[n + 1]) for n in range(len(ligne) - 1))
        fait = 0.0
        for n, (x, y) in enumerate(ligne):
            if n:
                pas = math.dist(ligne[n - 1], (x, y))
                fait += pas
                # On ralentit près des virages, on roule à 30 km/h au milieu.
                vitesse = 3.5 if min(fait, longueur - fait) < 22 else 8.0
                t += pas / vitesse
                depuis_arret += pas
            else:
                vitesse = 3.5
            lon, lat = vers_geo(x, y)
            cap = None
            if precedent is not None and (x, y) != precedent:
                cap = round(math.degrees(math.atan2(x - precedent[0], y - precedent[1])) % 360)
            points.append([round(t, 1), round(lat, 6), round(lon, 6), 5, vitesse, cap])
            precedent = (x, y)
            # Un arrêt de collecte tous les 55 à 85 m, loin des carrefours.
            if depuis_arret > hasard.uniform(55, 85) and 30 < fait < longueur - 30:
                duree = hasard.uniform(6, 12)
                arrets.append({"debutS": round(t, 1), "finS": round(t + duree, 1), "lat": round(lat, 6), "lon": round(lon, 6)})
                t += duree
                points.append([round(t, 1), round(lat, 6), round(lon, 6), 5, 0, None])
                depuis_arret = 0.0
    distance = 0.0
    for a, b in zip(points, points[1:]):
        distance += math.hypot((b[2] - a[2]) * M_LON, (b[1] - a[1]) * M_LAT)
    def marque(part, sorte):
        p = points[int(len(points) * part)]
        return {"s": p[0], "lat": p[1], "lon": p[2], "type": sorte}

    marques = [marque(0.34, "marche-arriere"), marque(0.52, "danger"), {**marque(0.72, "fin-tour"), "numero": 1}]
    # Les bacs : à droite, à gauche, des deux côtés, ou rien (un feu rouge), d'un arrêt à l'autre.
    for i, arret in enumerate(arrets):
        cotes = (["droite"], ["gauche"], ["gauche", "droite"], [], ["droite"])[i % 5]
        avant = [p for p in points if p[0] <= arret["debutS"] and p[5] is not None]
        cap = avant[-1][5] if avant else 90
        for cote in cotes:
            marques.append({"s": round(arret["debutS"] + 2, 1), "lat": arret["lat"], "lon": arret["lon"], "type": "collecte-" + cote, "cap": cap})
    trace = {
        "format": "tournees-trace", "version": 1, "nom": "Tournée d'essai", "debut": "2026-12-31T04:00:00.000Z",
        "dureeS": round(t, 1), "distanceM": round(distance), "conducteur": "collegue",
        "colonnes": ["s", "lat", "lon", "precisionM", "vitesseMs", "cap"],
        "points": points, "arrets": arrets, "demiTours": demi_tours, "rues": noms, "marques": marques,
    }
    with open(sortie, "w", encoding="utf-8") as fichier:
        json.dump(trace, fichier, ensure_ascii=False)
    print(f"Tournée d'essai : {round(distance)} m, {round(t / 60)} min, {len(arrets)} arrêts, {len(points)} points, dans {sortie}")


def ecrire_limites(chemin):
    """Les limitations de la ville d'essai, au format de l'appli : 50 sur les deux grands axes, 30 ailleurs."""
    voies = []
    for nom, grand, ligne in rues():
        voie = [50 if grand else 30]
        x = y = 0
        for mx, my in ligne:
            lon, lat = vers_geo(mx, my)
            px, py = round(lon * 100000), round(lat * 100000)
            voie += [px - x, py - y]
            x, y = px, py
        voies.append(voie)
    with open(chemin, "w", encoding="utf-8") as fichier:
        json.dump({"format": "tournees-limites", "version": 1, "date": "2026-12-31", "zone": [5.71, 45.18, 5.74, 45.20], "voies": voies}, fichier)
    print(f"Limitations d'essai : {len(voies)} voies dans {chemin}")


def ecrire_voies_osm(chemin):
    """Les rues de la ville d'essai comme OpenStreetMap les donnerait : des voies, avec la liste de leurs nœuds
    (deux rues qui se croisent partagent le nœud du carrefour) et leur géométrie. La vraie fabrication du réseau
    (outils/routes.mjs) part de ce fichier, exactement comme elle part d'OpenStreetMap sur GitHub."""
    bout = DEMI - PAS * 0.45
    suivant = [1000]

    def voie(identifiant, nom, points):
        # points : (position le long de la rue, x, y, numéro de nœud imposé ou None), dans l'ordre.
        nodes, geometry = [], []
        for _, x, y, numero in points:
            if numero is None:
                suivant[0] += 1
                numero = suivant[0]
            lon, lat = vers_geo(x, y)
            nodes.append(numero)
            geometry.append({"lat": round(lat, 7), "lon": round(lon, 7)})
        grand = nom in GRANDS
        return {"type": "way", "id": identifiant, "nodes": nodes, "geometry": geometry,
                "tags": {"highway": "primary" if grand else "residential", "name": nom, "maxspeed": "50" if grand else "30"}}

    def avec_carrefours(forme, carrefours):
        # Les points de forme à moins de 4 m d'un carrefour sont retirés : le carrefour les remplace.
        gardes = [p for p in forme if all(abs(p[0] - c[0]) > 4 for c in carrefours)]
        return sorted(gardes + carrefours, key=lambda p: p[0])

    elements = []
    for i, nom in enumerate(NOMS_EO, start=1):
        forme = [(x, x, y, None) for x, y in ligne_eo(i, -bout, bout)]
        carrefours = [(croisement(i, j)[0], croisement(i, j)[0], croisement(i, j)[1], 100000 + i * 100 + j) for j in range(1, N + 1)]
        elements.append(voie(10 + i, nom, avec_carrefours(forme, carrefours)))
    for j, nom in enumerate(NOMS_NS, start=1):
        forme = [(y, x, y, None) for x, y in ligne_ns(j, -bout, bout)]
        carrefours = [(croisement(i, j)[1], croisement(i, j)[0], croisement(i, j)[1], 100000 + i * 100 + j) for i in range(1, N + 1)]
        elements.append(voie(30 + j, nom, avec_carrefours(forme, carrefours)))
    with open(chemin, "w", encoding="utf-8") as fichier:
        json.dump({"zone": [5.71, 45.18, 5.74, 45.20], "elements": elements}, fichier)
    print(f"Rues d'essai façon OpenStreetMap : {len(elements)} voies dans {chemin}")


if __name__ == "__main__":
    ecrire_carte(sys.argv[1])
    # Les limitations vont à côté de la carte, sous le même nom.
    ecrire_limites(sys.argv[1].replace(".pmtiles", ".limites.json"))
    # Et les rues elles-mêmes, façon OpenStreetMap : outils/routes.mjs en fait le réseau d'essai.
    ecrire_voies_osm(sys.argv[1].replace(".pmtiles", ".voies.json"))
    if len(sys.argv) > 2:
        ecrire_trace(sys.argv[2])
