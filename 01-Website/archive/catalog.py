"""旅行和照片资料的读写及前台投影。"""

import json
import math
import re
from datetime import date
from urllib.parse import urlsplit

from .relations import FEATURES, STORY_LINKS, ordered_features, public_story_locations, story_links
from .store import ArchiveError, DEFAULT_BRAND, DEFAULT_IMAGES, MODULES, enabled_modules, save_setting, setting

EXHIBIT_FIELDS = ('english_name','exhibit_position','cover_focus_x','cover_focus_y','exhibit_visible','exhibit_dates')
RECORD_FIELDS = {
    'countries': ('name', 'code', 'description', 'cover_id', 'visited_public', *EXHIBIT_FIELDS),
    'cities': ('name', 'country_id', 'description', 'map_lat', 'map_lon', 'map_public'),
    'trips': ('title', 'country_id', 'start_date', 'end_date', 'description', 'published'),
    'albums': ('title', 'trip_id', 'city_id', 'description', 'cover_id'),
    'stories': ('title', 'body', 'country_id', 'city_id', 'album_id', 'photo_id', 'video_url', 'published'),
    'events': ('title', 'event_date', 'trip_id', 'description', 'published'),
}
PUBLIC_PHOTOS = '''
    SELECT p.*, c.name AS country, t.name AS city
    FROM photos p LEFT JOIN countries c ON p.country_id=c.id LEFT JOIN cities t ON p.city_id=t.id
'''
PAGE_SIZE = 32


def text(data, key, limit, required=False):
    value = data.get(key, '')
    if not isinstance(value, str):
        raise ArchiveError('文字字段格式不正确。')
    value = value.strip()
    if len(value) > limit or required and not value:
        raise ArchiveError(f'请填写必填字段，文字长度上限为 {limit} 字。')
    return value


def day(data, key):
    value = data.get(key)
    if value in ('', None):
        return None
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() == value:
            return value
    except (ValueError, TypeError):
        pass
    raise ArchiveError('日期格式不正确。')


def get_id(value):
    if value in ('', None):
        return None
    if isinstance(value, bool) or not re.fullmatch(r'[1-9][0-9]{0,14}', str(value)):
        raise ArchiveError('记录编号不正确。')
    return int(value)


def exists(db, table, record_id):
    if record_id is not None and not db.execute(f'SELECT 1 FROM {table} WHERE id=?', (record_id,)).fetchone():
        raise ArchiveError('找不到关联记录，请重新选择。', 404)


def active_photo(db, photo_id):
    row = db.execute('SELECT * FROM photos WHERE id=? AND deleted_at IS NULL', (photo_id,)).fetchone()
    if row is None:
        raise ArchiveError('找不到照片。', 404)
    return row


def city_country(db, city_id, country_id):
    if city_id:
        country = db.execute('SELECT country_id FROM cities WHERE id=?', (city_id,)).fetchone()
        if not country or (country_id and country[0] != country_id):
            raise ArchiveError('所选城市与国家不一致。')
        return country[0]
    return country_id


def external_link(value):
    if value:
        try:
            url = urlsplit(value)
        except ValueError as exc:
            raise ArchiveError('请填写有效的视频链接。') from exc
        if url.scheme != 'https' or not url.hostname or url.username or url.password:
            raise ArchiveError('请填写以 https:// 开头的视频链接。')
    return value


def coordinate(value, limit):
    if value in (None, ''):
        return None
    try:
        number = float(value)
    except (ValueError, TypeError):
        raise ArchiveError('请填写十进制经纬度。')
    if isinstance(value, bool) or not math.isfinite(number) or not -limit <= number <= limit:
        raise ArchiveError('经纬度超出范围。')
    return round(number, 4)

def bounded_integer(value, low, high, label):
    if isinstance(value,bool) or not re.fullmatch(r'-?[0-9]{1,6}',str(value)) or not low<=int(value)<=high:
        raise ArchiveError(f'{label}请输入 {low} 至 {high} 之间的整数。')
    return int(value)


def write_stops(db, trip_id, data):
    stops = data.get('stops', [])
    if not isinstance(stops, list) or len(stops) > 100:
        raise ArchiveError('每次旅行最多可选择 100 个城市站点。')
    ids = [get_id(item) for item in stops]
    if any(item is None for item in ids):
        raise ArchiveError('请选择路线站点的城市。')
    for city_id in ids:
        exists(db, 'cities', city_id)
    db.execute('DELETE FROM trip_stops WHERE trip_id=?', (trip_id,))
    db.executemany('INSERT INTO trip_stops VALUES(?,?,?)',
                   [(trip_id, position, city_id) for position, city_id in enumerate(ids)])


def record_values(db, table, data):
    fields = RECORD_FIELDS[table]
    values = {}
    links = {'country_id': 'countries', 'city_id': 'cities', 'trip_id': 'trips', 'album_id': 'albums'}
    for field in fields:
        if field in links or field in ('cover_id', 'photo_id'):
            value = get_id(data.get(field))
            if field in links:
                exists(db, links[field], value)
            elif value:
                active_photo(db, value)
        elif field in ('start_date', 'end_date', 'event_date'):
            value = day(data, field)
        elif field in ('published', 'visited_public', 'map_public'):
            value = int(data.get(field) is True)
        elif field=='exhibit_visible':
            value = 1 if field not in data else int(data[field] in (True,1))
        elif field in ('cover_focus_x','cover_focus_y'):
            value = bounded_integer(data.get(field,50),0,100,'封面焦点')
        elif field=='exhibit_position':
            value = bounded_integer(data.get(field,0),-10000,10000,'展示顺序')
        elif field in ('map_lat', 'map_lon'):
            value = coordinate(data.get(field), 90 if field == 'map_lat' else 180)
        elif field == 'code':
            value = text(data, field, 2).upper()
            if value and not re.fullmatch(r'[A-Z]{2}', value):
                raise ArchiveError('国家代码需为两个英文字母。')
        elif field == 'video_url':
            value = external_link(text(data, field, 1000))
        else:
            value = text(data, field, {'body': 50000, 'description': 5000}.get(field, 150), field in ('name', 'title'))
        values[field] = value
    if table in ('cities', 'trips') and values['country_id'] is None:
        raise ArchiveError('请先选择国家。')
    if table == 'events' and not values['event_date']:
        raise ArchiveError('请填写事件日期。')
    if table == 'cities' and (values['map_lat'] is None) != (values['map_lon'] is None):
        raise ArchiveError('请同时填写经度和纬度，或将两项留空。')
    if table == 'cities' and values['map_public'] and values['map_lat'] is None:
        raise ArchiveError('请填写要在地图上公开的坐标。')
    if table == 'stories':
        values['country_id'] = city_country(db, values['city_id'], values['country_id'])
    if table == 'trips' and values['start_date'] and values['end_date'] and values['start_date'] > values['end_date']:
        raise ArchiveError('结束日期须在开始日期之后。')
    if table == 'albums' and values['trip_id'] and values['city_id']:
        country_id = db.execute('SELECT country_id FROM trips WHERE id=?', (values['trip_id'],)).fetchone()[0]
        city_country(db, values['city_id'], country_id)
    return values


def link_ids(data, key, limit):
    values = data.get(key)
    if not isinstance(values, list) or len(values) > limit:
        raise ArchiveError(f'此处最多选择 {limit} 项。')
    result = list(dict.fromkeys(get_id(value) for value in values))
    if None in result:
        raise ArchiveError('请选择有效记录。')
    return result


def save_relations(db, table, record_id, data):
    if table in FEATURES and 'featured' in data:
        list_table = FEATURES[table]
        ids = link_ids(data, 'featured', 24)
        for photo_id in ids:
            active_photo(db, photo_id)
        db.execute(f'DELETE FROM {list_table} WHERE owner_id=?', (record_id,))
        db.executemany(f'INSERT INTO {list_table} VALUES (?,?,?)',
                       [(record_id, value, i) for i, value in enumerate(ids)])
    if table == 'stories':
        for field, (join, target) in STORY_LINKS.items():
            if field not in data:
                continue
            ids = link_ids(data, field, 80)
            for value in ids:
                exists(db, target, value)
            db.execute(f'DELETE FROM {join} WHERE owner_id=?', (record_id,))
            db.executemany(f'INSERT INTO {join} VALUES (?,?)', [(record_id, value) for value in ids])


def write_record(db, table, record_id, data):
    fields = RECORD_FIELDS[table]
    if table=='countries' and record_id:
        existing=db.execute('SELECT * FROM countries WHERE id=?',(record_id,)).fetchone()
        if existing:
            data={**{key:existing[key] for key in EXHIBIT_FIELDS},**data}
    values = record_values(db, table, data)
    if table == 'cities' and record_id:
        current = db.execute('SELECT country_id FROM cities WHERE id=?', (record_id,)).fetchone()
        if current and current[0] != values['country_id']:
            raise ArchiveError('已有城市所属国家固定。可以创建新城市，再移动相关照片。')
    if table == 'trips' and record_id:
        current = db.execute('SELECT country_id FROM trips WHERE id=?', (record_id,)).fetchone()
        if current and current[0] != values['country_id']:
            raise ArchiveError('已有旅行记录的国家固定。可以创建新的旅行记录，再移动相册。')
    if record_id:
        exists(db, table, record_id)
        setters = ','.join(f'{field}=?' for field in fields)
        db.execute(f'UPDATE {table} SET {setters} WHERE id=?', (*values.values(), record_id))
        if table == 'trips':
            write_stops(db, record_id, data)
        save_relations(db, table, record_id, data)
        return record_id
    placeholders = ','.join('?' for _ in fields)
    cursor = db.execute(f'INSERT INTO {table}({",".join(fields)}) VALUES({placeholders})', tuple(values.values()))
    if table == 'trips':
        write_stops(db, cursor.lastrowid, data)
    save_relations(db, table, cursor.lastrowid, data)
    return cursor.lastrowid


def records(db):
    data = {table: [dict(row) for row in db.execute(f'SELECT * FROM {table} ORDER BY id DESC')]
            for table in RECORD_FIELDS}
    stops = {}
    for trip_id, city_id in db.execute('SELECT trip_id,city_id FROM trip_stops ORDER BY trip_id,position'):
        stops.setdefault(trip_id, []).append(city_id)
    for trip in data['trips']:
        trip['stops'] = stops.get(trip['id'], [])
    for kind in FEATURES:
        featured = ordered_features(db, kind)
        for entry in data[kind]:
            entry['featured'] = featured[entry['id']]
    related = story_links(db)
    for story in data['stories']:
        story.update(related[story['id']])
    return data


def image_url(digest, size, admin=False):
    prefix = '/admin/media' if admin else '/media/objects'
    return f'{prefix}/{digest}/{size}.webp'


def public_photo(row):
    return dict(id=str(row['id']), title=row['title'], date=row['captured'], country=row['country'] or '',
                city=row['city'] or '', place=row['place'], themes=json.loads(row['themes']), description=row['description'],
                width=row['width'], height=row['height'], album=row['album_id'],
                countryId=row['country_id'], cityId=row['city_id'],
                **{size: image_url(row['digest'], size) for size in ('thumb', 'medium', 'detail')})


def photo_catalog(db, allow_samples=False):
    rows = db.execute(PUBLIC_PHOTOS + '''
        WHERE p.deleted_at IS NULL AND p.visibility='public' AND (p.sample=0 OR ?)
        ORDER BY p.position,p.id
    ''', (allow_samples,))
    return [public_photo(row) for row in rows]


def picture_admin(row):
    data = dict(row)
    for key in ('themes', 'location_suggestion'):
        data[key] = json.loads(data[key]) if data[key] else None
    for size in ('thumb', 'medium', 'detail'):
        data[size] = image_url(row['digest'], size, admin=True)
    return data


def admin_photos(db, params, one=None):
    if one:
        return picture_admin(active_photo(db, one))
    query = text(params, 'q', 150)
    page = get_id(params.get('page')) or 1
    visibility = params.get('visibility', '')
    trash = visibility == 'trash'
    if visibility not in ('', 'private', 'public', 'trash'):
        raise ArchiveError('筛选状态不正确。')
    condition = ['p.deleted_at IS NOT NULL' if trash else 'p.deleted_at IS NULL']
    variables = []
    if visibility and not trash:
        condition.append('p.visibility=?')
        variables.append(visibility)
    if query:
        condition.append("instr(lower(p.title || ' ' || p.source_name || ' ' || p.description || ' ' || p.themes), lower(?)) > 0")
        variables.append(query)
    for field in ('country_id', 'city_id', 'album_id'):
        value = get_id(params.get(field))
        if value:
            condition.append(f'p.{field}=?')
            variables.append(value)
    where = ' WHERE ' + ' AND '.join(condition)
    count = db.execute('SELECT count(*) FROM photos p' + where, variables).fetchone()[0]
    rows = db.execute(PUBLIC_PHOTOS + where + ' ORDER BY p.position,p.id LIMIT ? OFFSET ?',
                      (*variables, PAGE_SIZE, (page - 1) * PAGE_SIZE))
    return {'items': [picture_admin(row) for row in rows], 'count': count, 'size': PAGE_SIZE}


def apply_suggestion(db, photo):
    if not photo['location_suggestion']:
        raise ArchiveError('这张照片没有可确认的地点建议。')
    suggested = json.loads(photo['location_suggestion'])
    name = suggested.get('country')
    code = suggested.get('code') or ''
    code = code if re.fullmatch(r'[A-Z]{2}', code) else ''
    db.execute('INSERT OR IGNORE INTO countries(name,code) VALUES(?,?)', (name, code))
    country_id = db.execute('SELECT id FROM countries WHERE name=? OR (code=? AND code <> "") ORDER BY code=? DESC LIMIT 1',
                            (name, code, code)).fetchone()[0]
    city_id = None
    if suggested.get('city'):
        name = suggested['city']
        db.execute('INSERT OR IGNORE INTO cities(name,country_id) VALUES(?,?)', (name, country_id))
        city_id = db.execute('SELECT id FROM cities WHERE name=? AND country_id=?', (name, country_id)).fetchone()[0]
    return country_id, city_id


def update_photo(db, photo_id, data):
    photo = active_photo(db, photo_id)
    country_id = get_id(data.get('country_id'))
    city_id = get_id(data.get('city_id'))
    album_id = get_id(data.get('album_id'))
    if data.get('accept_location') is True:
        country_id, city_id = apply_suggestion(db, photo)
    else:
        exists(db, 'countries', country_id)
        country_id = city_country(db, city_id, country_id)
    exists(db, 'albums', album_id)
    tags = text(data, 'themes', 400)
    themes = list(dict.fromkeys(tag.strip() for tag in re.split(r'[,，]', tags) if tag.strip()))
    visibility = data.get('visibility')
    if visibility not in ('public', 'private'):
        raise ArchiveError('请选择公开或私密。')
    db.execute('''
        UPDATE photos SET title=?,description=?,captured=?,country_id=?,city_id=?,album_id=?,
        place=?,themes=?,visibility=? WHERE id=?
    ''', (text(data, 'title', 150, True), text(data, 'description', 5000), day(data, 'captured'), country_id, city_id,
          album_id, text(data, 'place', 150), json.dumps(themes, ensure_ascii=False), visibility, photo_id))
    return picture_admin(active_photo(db, photo_id))


def batch(db, data):
    ids = data.get('ids')
    if not isinstance(ids, list) or not 1 <= len(ids) <= 500:
        raise ArchiveError('请选中 1 至 500 张照片。')
    ids = list(dict.fromkeys(get_id(item) for item in ids))
    placeholders = ','.join('?' for _ in ids)
    action = data.get('action')
    if action in ('private', 'public'):
        db.execute(f'UPDATE photos SET visibility=? WHERE id IN ({placeholders}) AND deleted_at IS NULL', (action, *ids))
    elif action == 'album':
        album_id = get_id(data.get('album_id'))
        exists(db, 'albums', album_id)
        db.execute(f'UPDATE photos SET album_id=? WHERE id IN ({placeholders}) AND deleted_at IS NULL', (album_id, *ids))
    elif action == 'delete' and data.get('confirm') is True:
        db.execute(f'UPDATE photos SET deleted_at=datetime("now"),visibility="private" WHERE id IN ({placeholders})', ids)
        for table in ('albums', 'countries'):
            db.execute(f'UPDATE {table} SET cover_id=NULL WHERE cover_id IN ({placeholders})', ids)
    elif action == 'restore':
        db.execute(f'UPDATE photos SET deleted_at=NULL,visibility="private" WHERE id IN ({placeholders})', ids)
    elif action in ('up', 'down') and len(ids) == 1:
        photo = active_photo(db, ids[0])
        op, order = ('<', 'DESC') if action == 'up' else ('>', 'ASC')
        neighbor = db.execute(f'SELECT id,position FROM photos WHERE deleted_at IS NULL AND position{op}? ORDER BY position {order} LIMIT 1',
                              (photo['position'],)).fetchone()
        if neighbor:
            db.executemany('UPDATE photos SET position=? WHERE id=?',
                           [(neighbor['position'], photo['id']), (photo['position'], neighbor['id'])])
    else:
        raise ArchiveError('请选择有效操作。')


def state(db):
    stats = db.execute('''
       SELECT count(*) AS photos, COALESCE(sum(storage_bytes),0) AS bytes,
       COALESCE(sum(CASE WHEN visibility='public' THEN 1 ELSE 0 END),0) AS public
       FROM photos WHERE deleted_at IS NULL
    ''').fetchone()
    result = {'stats': dict(stats), 'brand': setting(db, 'brand', DEFAULT_BRAND), 'images': setting(db, 'images', DEFAULT_IMAGES),
              'modules': enabled_modules(db)}
    for table in ('countries', 'cities', 'trips', 'albums', 'stories', 'events'):
        result['stats'][table] = db.execute(f'SELECT count(*) FROM {table}').fetchone()[0]
    result['stats']['trash'] = db.execute('SELECT count(*) FROM photos WHERE deleted_at IS NOT NULL').fetchone()[0]
    return result


def update_settings(db, data):
    brand = data.get('brand')
    images = data.get('images')
    modules = data.get('modules')
    if not isinstance(brand, dict) or not isinstance(images, dict) or not isinstance(modules, list):
        raise ArchiveError('设置格式不正确。')
    validated_brand = {key: text(brand, key, 280 if key == 'description' else 35, key != 'description') for key in DEFAULT_BRAND}
    validated_images = {}
    limits = {'thumb': (240, 1000), 'medium': (720, 2500), 'detail': (1400, 6000), 'quality': (65, 100)}
    for key, (low, high) in limits.items():
        value = get_id(images.get(key))
        if value is None or not low <= value <= high:
            raise ArchiveError('请输入规格范围内的图片尺寸及质量。')
        validated_images[key] = value
    if not validated_images['thumb'] <= validated_images['medium'] <= validated_images['detail']:
        raise ArchiveError('缩略图、标准图和高清图的尺寸应依次增加。')
    if not all(isinstance(item, dict) and isinstance(item.get('key'), str) for item in modules):
        raise ArchiveError('模块配置不正确。')
    keys = [item['key'] for item in modules]
    if len(keys) != len(set(keys)) or set(keys) - set(MODULES) or 'explore' not in keys:
        raise ArchiveError('模块配置不完整。')
    save_setting(db, 'brand', validated_brand)
    save_setting(db, 'images', validated_images)
    configuration = [{'key': item['key'], 'enabled': item['key'] == 'explore' or item.get('enabled') is True} for item in modules]
    configuration.extend(item for item in enabled_modules(db) if item['key'] not in keys)
    save_setting(db, 'modules', configuration)


def site_config(db):
    available = [item['key'] for item in enabled_modules(db) if item['enabled']]
    entries = [
        {'key': key, 'label': MODULES[key][0], 'href': MODULES[key][1]}
        for key in available if key not in ('stories', 'mosaic')
    ]
    return {'brand': setting(db, 'brand', DEFAULT_BRAND), 'navigation': entries, 'available': available}


def collections(db, public):
    images = {int(photo['id']): photo for photo in public}
    by_album = {}
    for photo in public:
        by_album.setdefault(photo['album'], []).append(photo['id'])
    albums = []
    for row in db.execute('SELECT id,title,description,cover_id FROM albums ORDER BY id DESC'):
        photos = by_album.get(row['id'], [])
        if photos:
            cover = images.get(row['cover_id']) or images[int(photos[0])]
            albums.append(dict(id=row['id'], title=row['title'], description=row['description'], cover=cover['thumb'], photos=photos))
    stories = []
    related = {item['id']: item for item in public_story_locations(db)}
    story_rows = db.execute('''
        SELECT s.*,c.name AS country,t.name AS city FROM stories s
        LEFT JOIN countries c ON s.country_id=c.id LEFT JOIN cities t ON s.city_id=t.id
        WHERE s.published=1 ORDER BY s.id DESC
    ''')
    for row in story_rows:
        photo = images.get(row['photo_id'])
        stories.append({key: row[key] for key in ('id','title','body','country','city','country_id','album_id','video_url')}
                       | related[row['id']] | {'photo': photo['medium'] if photo else None})
    return {'albums': albums, 'stories': stories}
