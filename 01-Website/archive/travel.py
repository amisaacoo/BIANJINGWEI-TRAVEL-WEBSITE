"""Travel views projected from the same local catalog, with explicit public fields."""
from collections import defaultdict
from functools import lru_cache

from . import galleries, mosaics
from .catalog import active_photo, external_link, get_id, text
from .geo import geography
from .relations import ordered_features, public_story_locations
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
    english = {}
    for *_, props in geography()[0]:
        code = props.get('ISO_A2_EH') or props.get('ISO_A2')
        if code and props.get('ADM0_A3'):
            codes[code] = props['ADM0_A3']
            if props.get('ADMIN'):
                english[code] = props['ADMIN']
            for name in (props.get('NAME_ZH'), props.get('ADMIN')):
                if name and len(code) == 2 and code.isalpha():
                    names[name.casefold()] = code
    return points, aliases, codes, names, english


def public_point(city):
    if city['map_public'] and city['map_lat'] is not None and city['map_lon'] is not None:
        return [city['map_lon'], city['map_lat']]
    try:
        points, aliases, codes, _, _ = known_cities()
    except (OSError, ValueError, KeyError):
        return None
    name = aliases.get((city['code'], city['name']), city['name'])
    # Giza is distinct from Cairo. Use its public city centre when absent from the offline table.
    if city['code'] == 'EG' and name.casefold() == 'giza':
        return points.get(('EGY', 'giza'), [31.21, 30.01])
    return points.get((codes.get(city['code']), name.casefold()))


def snapshot(db, photos, photobooks=(), *, allow_samples=False):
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
        SELECT t.id,t.title,t.country_id,t.start_date,t.end_date,t.description FROM trips t
        JOIN countries c ON c.id=t.country_id WHERE t.published=1 AND c.exhibit_visible=1
        ORDER BY t.start_date DESC,t.id DESC
    ''')]
    stops = defaultdict(list)
    for link in db.execute('''
        SELECT s.trip_id,s.city_id FROM trip_stops s JOIN trips t ON t.id=s.trip_id
        WHERE t.published=1 ORDER BY s.trip_id,s.position
    '''):
        stops[link['trip_id']].append(link['city_id'])
    stop_ids = {city_id for values in stops.values() for city_id in values}
    countries = [dict(row) for row in db.execute('''
        SELECT * FROM countries WHERE exhibit_visible=1 ORDER BY exhibit_position,id
    ''')]
    try:
        _, _, _, names, english = known_cities()
    except (OSError, ValueError, KeyError):
        names = {}
        english = {}
    for country in countries:
        country['code'] = country['code'] or names.get(country['name'].casefold(), '')
    codes = {country['id']: country['code'] for country in countries}
    cities = [dict(row) for row in db.execute('''
        SELECT * FROM cities ORDER BY name COLLATE NOCASE
    ''') if row['country_id'] in codes and (row['id'] in photos_by_city or row['id'] in stop_ids)]
    shown_cities = {row['id'] for row in cities}
    for city in cities:
        city['code'] = codes.get(city['country_id'], '')
    city_features = ordered_features(db,'cities')
    country_features = ordered_features(db,'countries')
    country_galleries = galleries.read_settings(db)
    modules = {item['key'] for item in enabled_modules(db) if item['enabled']}
    public_stories = public_story_locations(db) if 'stories' in modules else []
    stories_by_country = defaultdict(list)
    for story in public_stories:
        for country in story['country_ids']:
            stories_by_country[country].append({'id':story['id'],'title':story['title']})
    country_mosaics = mosaics.country_exhibits(db, allow_samples) if 'mosaic' in modules else {}
    books_by_country = defaultdict(list)
    books_by_story = defaultdict(list)
    city_countries = {row['id']:row['country_id'] for row in cities}
    trip_countries = {row['id']:row['country_id'] for row in trips}
    story_countries = {row['id']: row['country_ids'] for row in public_stories}
    for book in photobooks:
        links = book['links']
        item = {'id':book['id'],'title':book['title']}
        book_countries = set(links['countries']) | {city_countries.get(pk) for pk in links['cities']} | {
            trip_countries.get(pk) for pk in links['trips']}
        linked_stories = story_countries.keys() & set(links['stories'])
        book_countries.update(pk for story_id in linked_stories for pk in story_countries[story_id])
        for pk in book_countries - {None}:
            books_by_country[pk].append(item)
        for pk in linked_stories:
            books_by_story[pk].append(item)
    def highlights(explicit, fallback, cover=None):
        chosen = {photo['id']: photo for photo in (by_id.get(pk) for pk in explicit) if photo}
        for photo in ([cover] if cover else []) + fallback[:8]:
            chosen.setdefault(photo['id'],photo)
        return list(chosen.values())[:8]
    public_cities = [dict(id=city['id'], name=city['name'], countryId=city['country_id'],
                          description=city['description'], point=public_point(city),
                          featured=highlights(city_features[city['id']],photos_by_city[city['id']]))
                     for city in cities]
    trip_country_ids = {row['country_id'] for row in trips} | {city['country_id'] for city in cities}
    trip_ids = {row['id'] for row in trips}
    entries = []
    album_rows = db.execute('SELECT id,title,description,trip_id,city_id,cover_id FROM albums ORDER BY id DESC').fetchall()
    for row in countries:
        pk = row['id']
        images = photos_by_country[pk]
        ids = {photo['id'] for photo in images}
        gallery = country_galleries.get(pk)
        focus = gallery['featured'] if gallery else [str(value) for value in country_features[pk]]
        order = gallery['order'] if gallery and gallery['mode']=='manual' else []
        chosen_cover = by_id.get(row['cover_id'])
        if not (images or chosen_cover or pk in trip_country_ids or row['visited_public']):
            continue
        cover = chosen_cover or (images[0] if images else None)
        dates = sorted({photo['date'] for photo in images if photo['date']})
        local_trips = [trip for trip in trips if trip['country_id'] == pk]
        related_albums = []
        for album in album_rows:
            if pk in album_countries[album['id']]:
                related_albums.append({'id': album['id'], 'title': album['title'],
                                       'tripId': album['trip_id'] if album['trip_id'] in trip_ids else None})
        dates = sorted({*dates,*(day for trip in local_trips for day in (trip['start_date'],trip['end_date']) if day)})
        entries.append({'id': pk, 'code': row['code'], 'name': row['name'], 'description': row['description'],
                        'englishName':row['english_name'] or english.get(row['code'],''),
                        'exhibitDates':row['exhibit_dates'],
                        'coverFocus':[row['cover_focus_x'],row['cover_focus_y']] if chosen_cover else [50,50],
                        'exhibitCover':{key:cover[key] for key in ('thumb','medium','width','height')} if cover else None,
                        'cover': cover['medium'] if cover else None, 'count': len(images), 'dates': dates,
                        'featured': highlights(country_features[pk],images,cover),
                        'galleryHighlights':[photo_id for photo_id in focus if photo_id in ids],
                        'galleryOrder':{'mode':gallery['mode'] if gallery else 'archive',
                                        'ids':[photo_id for photo_id in order if photo_id in ids],
                                        'revision':gallery['revision'] if gallery else 0},
                        'stories': stories_by_country[pk],
                        'photobooks': books_by_country[pk],
                        'mosaic': country_mosaics.get(pk),
                        'trips': [trip['id'] for trip in local_trips], 'albums': related_albums})
    about = dict(about_settings(db))
    portrait = by_id.get(about.pop('portrait_id', None))
    about['portrait'] = portrait['medium'] if portrait else None
    return {'countries': entries, 'cities': public_cities,
            'trips': [{**trip, 'stops': [pk for pk in stops[trip['id']] if pk in shown_cities]} for trip in trips],
            'storyPhotobooks': dict(books_by_story),
            'about': about if 'about' in modules else {},
            'stats': {'countries': len(entries), 'cities': len(public_cities), 'trips': len(trips), 'photos': len(photos)}}
