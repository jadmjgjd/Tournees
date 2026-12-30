"""Fabrique une petite carte d'essai au format de la vraie carte (schéma Protomaps v4) :
un quadrillage de rues nommées au centre de Grenoble, une rivière, le nom de la ville.
Sert à vérifier l'affichage, les polices et le hors-ligne sans dépendre d'un téléchargement.
Usage : python3 outils/ville-essai.py sortie.pmtiles
"""
import gzip
import math
import sys

import mapbox_vector_tile
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from shapely.geometry import LineString, Point, Polygon, box

OUEST, SUD, EST, NORD = 5.700, 45.170, 5.750, 45.205
CENTRE = (5.7245, 45.1885)
ZOOM_MAX = 15
ETENDUE = 4096
MARGE = 64

NOMS_EO = ["Rue Ampère", "Rue Nicolas Chorier", "Cours Berriat", "Rue d'Alembert", "Rue Abbé Grégoire",
           "Rue Marx Dormoy", "Rue Anatole France", "Rue de Stalingrad", "Rue Général Mangin", "Rue des Alliés"]
NOMS_NS = ["Rue Pierre Semard", "Cours Jean Jaurès", "Rue de Turenne", "Rue Lesdiguières", "Boulevard Gambetta",
           "Rue Thiers", "Rue Lakanal", "Rue Condorcet", "Rue du Drac", "Rue Diderot"]


def mercator(lon, lat):
    x = (lon + 180.0) / 360.0
    y = (1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0
    return x, y


def rues():
    resultat = []
    pas_lat = (NORD - SUD) / (len(NOMS_EO) + 1)
    pas_lon = (EST - OUEST) / (len(NOMS_NS) + 1)
    for i, nom in enumerate(NOMS_EO, start=1):
        lat = SUD + i * pas_lat
        majeure = "Cours" in nom or "Boulevard" in nom
        resultat.append((nom, majeure, [(OUEST + pas_lon / 2, lat), (EST - pas_lon / 2, lat)]))
    for j, nom in enumerate(NOMS_NS, start=1):
        lon = OUEST + j * pas_lon
        majeure = "Cours" in nom or "Boulevard" in nom
        resultat.append((nom, majeure, [(lon, SUD + pas_lat / 2), (lon, NORD - pas_lat / 2)]))
    return resultat


def vers_tuile(points, z, tx, ty):
    n = 2 ** z
    return [((mx * n - tx) * ETENDUE, (my * n - ty) * ETENDUE) for mx, my in (mercator(lon, lat) for lon, lat in points)]


def tuile(z, tx, ty):
    cadre = box(-MARGE, -MARGE, ETENDUE + MARGE, ETENDUE + MARGE)
    couches = []

    couches.append({"name": "earth", "features": [{"geometry": box(0, 0, ETENDUE, ETENDUE), "properties": {"kind": "earth"}}]})

    riviere = Polygon(vers_tuile([(OUEST - 0.02, NORD + 0.002), (EST + 0.02, NORD + 0.006), (EST + 0.02, NORD + 0.008), (OUEST - 0.02, NORD + 0.004)], z, tx, ty)).intersection(cadre)
    if not riviere.is_empty:
        couches.append({"name": "water", "features": [{"geometry": riviere, "properties": {"kind": "water"}}]})

    traits = []
    if z >= 11:
        for nom, majeure, points in rues():
            if not majeure and z < 13:
                continue
            ligne = LineString(vers_tuile(points, z, tx, ty)).intersection(cadre)
            if ligne.is_empty:
                continue
            traits.append({"geometry": ligne, "properties": {
                "kind": "major_road" if majeure else "minor_road",
                "kind_detail": "primary" if majeure else "residential",
                "name": nom, "min_zoom": 11 if majeure else 13}})
    if traits:
        couches.append({"name": "roads", "features": traits})

    ville = Point(vers_tuile([CENTRE], z, tx, ty)[0])
    if cadre.contains(ville) and 0 <= ville.x < ETENDUE and 0 <= ville.y < ETENDUE:
        couches.append({"name": "places", "features": [{"geometry": ville, "properties": {
            "kind": "locality", "kind_detail": "city", "name": "Grenoble", "min_zoom": 5, "population": 158000, "population_rank": 9}}]})

    return gzip.compress(mapbox_vector_tile.encode(couches, default_options={"y_coord_down": True, "extents": ETENDUE}))


def main(sortie):
    tuiles = []
    for z in range(0, ZOOM_MAX + 1):
        n = 2 ** z
        x0, y1 = mercator(OUEST, SUD)
        x1, y0 = mercator(EST, NORD + 0.008)
        for tx in range(int(x0 * n), int(x1 * n) + 1):
            for ty in range(int(y0 * n), int(y1 * n) + 1):
                tuiles.append((zxy_to_tileid(z, tx, ty), z, tx, ty))
    tuiles.sort()
    e7 = lambda v: int(round(v * 1e7))
    with open(sortie, "wb") as fichier:
        ecrivain = Writer(fichier)
        for identifiant, z, tx, ty in tuiles:
            ecrivain.write_tile(identifiant, tuile(z, tx, ty))
        ecrivain.finalize(
            {"tile_type": TileType.MVT, "tile_compression": Compression.GZIP, "min_zoom": 0, "max_zoom": ZOOM_MAX,
             "min_lon_e7": e7(OUEST), "min_lat_e7": e7(SUD), "max_lon_e7": e7(EST), "max_lat_e7": e7(NORD),
             "center_zoom": 14, "center_lon_e7": e7(CENTRE[0]), "center_lat_e7": e7(CENTRE[1])},
            {"name": "Ville d'essai", "attribution": "Carte d'essai fabriquée", "vector_layers": [
                {"id": c, "fields": {}} for c in ("earth", "water", "roads", "places")]},
        )
    print(f"{len(tuiles)} tuiles écrites dans {sortie}")


if __name__ == "__main__":
    main(sys.argv[1])
