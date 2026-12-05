"""Travel views projected from the same local catalog, with explicit public fields."""
from collections import defaultdict
from functools import lru_cache

from .catalog import active_photo, external_link, get_id, text
from .geo import geography
from .store import ArchiveError, DEFAULT_ABOUT, enabled_modules, save_setting, setting


def about_settings(db):
    return setting(db, 'about', DEFAULT_ABOUT)


def update_about(db, data):
    portrait = get_id(data.get('portrait_id'))
    if portrait:
        active_photo(db, portrait)
    result = {key: text(data, key, 12000) for key in ('intro', 'travel', 'creation')}
    result['portrait_id'] = portrait
    for field in ('social', 'works'):
        links = []
        for line in text(data, field, 8000).splitlines():
            if not line.strip():
                continue
            name, separator, url = line.partition('|')
            if not separator or not name.strip() or not url.strip() or len(name.strip()) > 150:
                raise ArchiveError('请按「名称 | https://链接」填写，每行一条。')
            links.append({'label': name.strip(), 'url': external_link(url.strip())})
        if len(links) > 30:
            raise ArchiveError('每组最多添加 30 条链接。')
        result[field] = links
    save_setting(db, 'about', result)
    return result


@lru_cache(maxsize=1)
def known_cities():
    _, cities = geography()
    points = {}
    aliases = {('EG','卢克索'): 'Luxor', ('EG','吉萨'): 'Giza', ('EG','开罗'): 'Cairo'}
    for city in cities:
        props = city['properties']
        if not city['geometry'] or not props.get('ADM0_A3'):
            continue
        for name in (props.get('NAME'), props.get('NAME_ZH')):
            if name:
                points[props['ADM0_A3'], name.casefold()] = city['geometry']['coordinates']
    codes = {}
    names = {}
    for *_, props in geography()[0]:
        code = props.get('ISO_A2_EH') or props.get('ISO_A2')
        if code and props.get('ADM0_A3'):
            codes[code] = props['ADM0_A3']
            for name in (props.get('NAME_ZH'), props.get('ADMIN')):
                if name and len(code) == 2 and code.isalpha():
                    names[name.casefold()] = code
    return points, aliases, codes, names


def public_point(city):
    if city['map_lat'] is not None and city['map_lon'] is not None:
        return [city['map_lon'], city['map_lat']]
    try:
        points, aliases, codes, _ = known_cities()
    except (OSError, ValueError, KeyError):
        return None
    name = aliases.get((city['code'], city['name']), city['name'])
    # Giza is distinct from Cairo. Use its public city centre when absent from the offline table.
    if city['code'] == 'EG' and name.casefold() == 'giza':
        return points.get(('EGY', 'giza'), [31.21, 30.01])
    return points.get((codes.get(city['code']), name.casefold()))


def snapshot(db, photos):
    photos_by_country = defaultdict(list)
    photos_by_city = defaultdict(list)
    album_countries = defaultdict(set)
    by_id = {int(photo['id']): photo for photo in photos}
    for photo in photos:
        photos_by_country[photo['countryId']].append(photo)
        photos_by_city[photo['cityId']].append(photo)
        if photo['album'] and photo['countryId']:
            album_countries[photo['album']].add(photo['countryId'])
    trips = [dict(row) for row in db.execute('''
        SELECT id,title,country_id,start_date,end_date,description FROM trips
        WHERE published=1 ORDER BY start_date DESC,id DESC
    ''')]
    stops = defaultdict(list)
    for link in db.execute('''
        SELECT s.trip_id,s.city_id FROM trip_stops s JOIN trips t ON t.id=s.trip_id
        WHERE t.published=1 ORDER BY s.trip_id,s.position
    '''):
        stops[link['trip_id']].append(link['city_id'])
    stop_ids = {city_id for values in stops.values() for city_id in values}
    countries = [dict(row) for row in db.execute('SELECT * FROM countries ORDER BY name COLLATE NOCASE')]
    try:
        _, _, _, names = known_cities()
    except (OSError, ValueError, KeyError):
        names = {}
    for country in countries:
        country['code'] = country['code'] or names.get(country['name'].casefold(), '')
    codes = {country['id']: country['code'] for country in countries}
    cities = [dict(row) for row in db.execute('''
        SELECT * FROM cities ORDER BY name COLLATE NOCASE
    ''') if row['id'] in photos_by_city or row['id'] in stop_ids]
    for city in cities:
        city['code'] = codes.get(city['country_id'], '')
    public_cities = [dict(id=city['id'], name=city['name'], countryId=city['country_id'], point=public_point(city)) for city in cities]
    trip_country_ids = {row['country_id'] for row in trips} | {city['country_id'] for city in cities}
    trip_ids = {row['id'] for row in trips}
    entries = []
    album_rows = db.execute('SELECT id,title,description,trip_id,city_id,cover_id FROM albums ORDER BY id DESC').fetchall()
    for row in countries:
        pk = row['id']
        images = photos_by_country[pk]
        if not (images or pk in trip_country_ids or row['visited_public']):
            continue
        cover = by_id.get(row['cover_id']) or (images[0] if images else None)
        dates = sorted({photo['date'] for photo in images if photo['date']})
        local_trips = [trip for trip in trips if trip['country_id'] == pk]
        related_albums = []
        for album in album_rows:
            if pk in album_countries[album['id']]:
                related_albums.append({'id': album['id'], 'title': album['title'],
                                       'tripId': album['trip_id'] if album['trip_id'] in trip_ids else None})
        entries.append({'id': pk, 'code': row['code'], 'name': row['name'], 'description': row['description'],
                        'cover': cover['medium'] if cover else None, 'count': len(images), 'dates': dates,
                        'trips': [trip['id'] for trip in local_trips], 'albums': related_albums})
    events = [{'id': row['id'], 'title': row['title'], 'date': row['event_date'], 'description': row['description'],
               'tripId': row['trip_id'] if row['trip_id'] in trip_ids else None}
              for row in db.execute('SELECT * FROM events WHERE published=1 ORDER BY event_date DESC,id DESC')]
    about = dict(about_settings(db))
    portrait = by_id.get(about.pop('portrait_id', None))
    about['portrait'] = portrait['medium'] if portrait else None
    public_modules = {item['key'] for item in enabled_modules(db) if item['enabled']}
    return {'countries': entries, 'cities': public_cities,
            'trips': [{**trip, 'stops': stops[trip['id']]} for trip in trips],
            'events': events if 'timeline' in public_modules else [],
            'about': about if 'about' in public_modules else {},
            'stats': {'countries': len(entries), 'cities': len(public_cities), 'trips': len(trips), 'photos': len(photos)}}
