"""Ordered photo selections and travel content relationships."""
from collections import defaultdict

FEATURES = {'countries': 'country_featured', 'cities': 'city_featured'}
STORY_LINKS = {'country_ids': ('story_countries', 'countries'), 'city_ids': ('story_cities', 'cities'),
               'trip_ids': ('story_trips', 'trips')}


def ordered_features(db, record_type):
    by_owner = defaultdict(list)
    table = FEATURES[record_type]
    for owner, photo in db.execute(f'SELECT owner_id,photo_id FROM {table} ORDER BY owner_id,position'):
        by_owner[owner].append(photo)
    return by_owner


def story_links(db):
    result = defaultdict(dict)
    for key, (table, _) in STORY_LINKS.items():
        for owner, value in db.execute(f'SELECT owner_id,target_id FROM {table} ORDER BY target_id'):
            result[owner].setdefault(key, []).append(value)
    return result


def public_story_locations(db, *, trips=None):
    """Return published stories with country and city links. Private trip rows stay private."""
    trips = (dict(db.execute('SELECT id,country_id FROM trips WHERE published=1')) if trips is None else trips)
    cities = dict(db.execute('SELECT id,country_id FROM cities'))
    links = story_links(db)
    rows = []
    for row in db.execute('SELECT id,title,country_id,city_id FROM stories WHERE published=1 ORDER BY id DESC'):
        own = links[row['id']]
        cids = set(own.get('city_ids', []))
        kids = set(own.get('country_ids', []))
        tids = sorted(value for value in own.get('trip_ids', []) if value in trips)
        if row['city_id']:
            cids.add(row['city_id'])
        if row['country_id']:
            kids.add(row['country_id'])
        kids.update(cities[city] for city in cids if city in cities)
        kids.update(trips[trip] for trip in tids)
        rows.append(dict(id=row['id'],title=row['title'],country_ids=sorted(kids),city_ids=sorted(cids),trip_ids=tids))
    return rows
