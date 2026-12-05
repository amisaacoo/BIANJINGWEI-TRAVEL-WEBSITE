"""Country photo sequencing, separate from library ordering and map selections."""
from .catalog import get_id, image_url
from .store import ArchiveError, enabled_modules

MODES = ('archive', 'oldest', 'recent', 'manual')


def read_settings(db, country_id=None):
    where = ' WHERE country_id=?' if country_id is not None else ''
    args = (country_id,) if country_id is not None else ()
    saved = {row['country_id']: {'mode': row['mode'], 'revision': row['revision'],
                                'order': [], 'featured': []}
             for row in db.execute('SELECT country_id,mode,revision FROM country_galleries' + where, args)}
    for row in db.execute('''SELECT country_id,photo_id,position,featured FROM country_gallery_photos'''
                          + where + ' ORDER BY country_id,position,photo_id', args):
        gallery = saved[row['country_id']]
        photo_id = str(row['photo_id'])
        if row['position'] is not None:
            gallery['order'].append(photo_id)
        if row['featured']:
            gallery['featured'].append(photo_id)
    return saved


def editable(db, country_id, allow_samples):
    country = db.execute('SELECT name,exhibit_visible FROM countries WHERE id=?', (country_id,)).fetchone()
    if country is None:
        raise ArchiveError('找不到这个国家。', 404)
    rows = db.execute('''
        SELECT p.id,p.digest,p.title,p.captured,p.width,p.height,p.visibility,p.sample,c.name AS city
        FROM photos p LEFT JOIN cities c ON c.id=p.city_id
        WHERE p.country_id=? AND p.deleted_at IS NULL
        ORDER BY p.position,p.id
    ''', (country_id,))
    photos = [
        {'id':str(row['id']), 'title':row['title'], 'date':row['captured'], 'city':row['city'] or '',
         'thumb':image_url(row['digest'],'thumb',True), 'width':row['width'], 'height':row['height'],
         'public':row['visibility']=='public' and (allow_samples or not row['sample']),
         'sample': bool(row['sample'])}
        for row in rows
    ]
    valid = {photo['id'] for photo in photos}
    gallery = read_settings(db,country_id).get(country_id)
    if gallery is None:
        default_features = [str(pk) for pk, in db.execute('''
            SELECT photo_id FROM country_featured WHERE owner_id=? ORDER BY position
        ''', (country_id,))]
        gallery = {'mode':'archive','revision':0,'order':[],'featured':default_features}
    for key in ('order','featured'):
        gallery[key] = [photo_id for photo_id in gallery[key] if photo_id in valid]
    visible = country['exhibit_visible'] and any(item['key']=='destinations' and item['enabled']
                                                 for item in enabled_modules(db))
    return {**gallery, 'photos':photos, 'name':country['name'], 'visible':bool(visible)}


def photo_ids(payload, key):
    values = payload.get(key)
    if not isinstance(values,list):
        raise ArchiveError('请提交正确的照片列表。')
    result = [get_id(value) for value in values]
    if None in result or len(set(result)) != len(result):
        raise ArchiveError('照片列表格式不正确或有重复。')
    return result


def save(db, country_id, payload):
    mode = payload.get('mode')
    revision = payload.get('revision')
    if mode not in MODES or type(revision) is not int or not 0 <= revision < 2**63-1:
        raise ArchiveError('请重新打开长廊编排并选择有效的排序方式。')
    order = photo_ids(payload,'order')
    featured = set(photo_ids(payload,'featured'))
    positions = {photo_id:index for index,photo_id in enumerate(order)}
    assigned = positions.keys() | featured
    if not db.execute('SELECT 1 FROM countries WHERE id=?',(country_id,)).fetchone():
        raise ArchiveError('找不到这个国家。',404)
    valid = {pk for pk, in db.execute('SELECT id FROM photos WHERE country_id=? AND deleted_at IS NULL',(country_id,))}
    if not assigned <= valid:
        raise ArchiveError('有照片已换到其他国家或移入回收站，请重新打开编排。',409)
    if revision == 0:
        changed = db.execute('''INSERT INTO country_galleries VALUES (?,?,1)
                              ON CONFLICT(country_id) DO NOTHING''',(country_id,mode))
    else:
        changed = db.execute('''UPDATE country_galleries SET mode=?,revision=revision+1
                              WHERE country_id=? AND revision=?''',(mode,country_id,revision))
    if not changed.rowcount:
        raise ArchiveError('这份编排已在别处更新，请重新打开后再编辑。',409)
    db.execute('DELETE FROM country_gallery_photos WHERE country_id=?',(country_id,))
    db.executemany('INSERT INTO country_gallery_photos VALUES (?,?,?,?)',[
        (country_id,photo_id,positions.get(photo_id),int(photo_id in featured)) for photo_id in sorted(assigned)
    ])
    return {'revision':revision+1}
