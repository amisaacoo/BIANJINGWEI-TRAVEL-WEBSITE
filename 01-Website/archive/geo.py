"""离线读取 Natural Earth 的国家边界及主要城市。"""

import json
import math
from functools import lru_cache
from pathlib import Path

DATA = Path(__file__).with_name('geodata')


@lru_cache(maxsize=1)
def geography():
    with (DATA / 'countries.geojson').open(encoding='utf-8') as stream:
        countries = json.load(stream)['features']
    try:
        with (DATA / 'cities.geojson').open(encoding='utf-8') as stream:
            cities = json.load(stream)['features']
    except (OSError, ValueError, KeyError):
        cities = []
    indexed = []
    for country in countries:
        geometry = country['geometry']
        if not geometry:
            continue
        polygons = geometry['coordinates']
        if geometry['type'] == 'Polygon':
            polygons = [polygons]
        properties = country['properties']
        for rings in polygons:
            xs, ys = zip(*rings[0])
            indexed.append((min(xs), min(ys), max(xs), max(ys), rings, properties))
    return indexed, cities


def inside(x, y, ring):
    result = False
    previous_x, previous_y = ring[-1]
    for current_x, current_y in ring:
        if (current_y > y) != (previous_y > y):
            crossing = (previous_x - current_x) * (y - current_y) / (previous_y - current_y) + current_x
            if x < crossing:
                result = not result
        previous_x, previous_y = current_x, current_y
    return result


def distance(lat, lon, y, x):
    radians = math.radians
    arc = math.sin(radians(y - lat) / 2)**2 + math.cos(radians(lat)) * math.cos(radians(y)) * math.sin(radians(x - lon) / 2)**2
    return 12742 * math.asin(math.sqrt(min(1, arc)))


def suggest(latitude, longitude):
    if latitude is None or longitude is None:
        return None
    try:
        countries, cities = geography()
    except (OSError, ValueError, KeyError):
        return None
    for west, south, east, north, rings, properties in countries:
        if west <= longitude <= east and south <= latitude <= north and inside(longitude, latitude, rings[0]):
            if not any(inside(longitude, latitude, hole) for hole in rings[1:]):
                break
    else:
        return None
    nearest = None
    limit = 35
    for city in cities:
        city_info = city['properties']
        if city_info.get('ADM0_A3') != properties.get('ADM0_A3') or not city['geometry']:
            continue
        x, y = city['geometry']['coordinates']
        km = distance(latitude, longitude, y, x)
        if km < limit:
            limit = km
            nearest = city_info.get('NAME_ZH') or city_info.get('NAME')
    return {'country': properties.get('NAME_ZH') or properties.get('ADMIN'),
            'code': properties.get('ISO_A2_EH') or properties.get('ISO_A2'), 'city': nearest}
