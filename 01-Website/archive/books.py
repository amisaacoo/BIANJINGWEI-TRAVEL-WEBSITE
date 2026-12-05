"""旅行画册使用照片 ID 和旅行档案关系。公开投影集中处理可见性。"""
from collections import defaultdict

from .catalog import exists, get_id, image_url, link_ids, text
from .store import ArchiveError, enabled_modules, save_setting, setting

LAYOUTS = {'photo': 1, 'spread': 1, 'essay': 1, 'duo': 2, 'collage': 4,
           'minimal': 1, 'chapter': 0, 'route': 0, 'story': 0, 'notes': 0}
RELATIONS = {'countries': 'book_countries', 'cities': 'book_cities',
             'trips': 'book_trips', 'stories': 'book_stories'}
MAX_PAGES = 120
BOOK_FIELDS = ('title', 'english', 'subtitle', 'introduction', 'travel_date', 'theme')
TEXT_LIMITS = (100, 100, 150, 1200, 100, 120)
REFERENCES = '''
    SELECT id AS book_id, cover_id AS photo_id FROM photobooks WHERE cover_id IS NOT NULL
    UNION SELECT id,back_id FROM photobooks WHERE back_id IS NOT NULL
    UNION SELECT book_id,photo_id FROM book_photos
'''


def linked_books(db, photo_ids):
    if not photo_ids:
        return []
    ids = list(dict.fromkeys(get_id(value) for value in photo_ids))
    if len(ids) > 500 or not all(ids):
        raise ArchiveError('请选择 1 至 500 张照片。')
    marks = ','.join('?' for _ in ids)
    return [dict(row) for row in db.execute(f'''
        SELECT DISTINCT b.id,b.title FROM photobooks b JOIN ({REFERENCES}) r ON r.book_id=b.id
        WHERE r.photo_id IN ({marks}) ORDER BY b.position,b.id
    ''', ids)]


def blocked_books(db, allow_samples):
    return {row[0] for row in db.execute(f'''
        SELECT DISTINCT r.book_id FROM ({REFERENCES}) r JOIN photos p ON p.id=r.photo_id
        WHERE p.deleted_at IS NOT NULL OR p.visibility<>'public' OR (p.sample=1 AND NOT ?)
    ''', (allow_samples,))}


def integer(value, low, high):
    if type(value) is not int or not low <= value <= high:
        raise ArchiveError('画册排序或照片位置数值超出范围。')
    return value


def media_rows(db, ids):
    return {row['id']: row for row in db.execute(
        f"SELECT id,digest,title,width,height,visibility,sample,deleted_at,captured AS date FROM photos "
        f"WHERE id IN ({','.join('?' for _ in ids)})", tuple(ids))} if ids else {}


def media(row, admin=False):
    if row is None or row['deleted_at']:
        return None
    return {**{key: row[key] for key in ('id','title','width','height','date')},
            **{size: image_url(row['digest'], size, admin) for size in ('thumb','medium','detail')}}


def book_links(db, book_id=None):
    links = defaultdict(lambda: {key: [] for key in RELATIONS})
    for key, table in RELATIONS.items():
        query = f'SELECT book_id,target_id FROM {table}'
        rows = db.execute(query + ' WHERE book_id=? ORDER BY target_id', (book_id,)) if book_id else db.execute(query + ' ORDER BY target_id')
        for owner, target in rows:
            links[owner][key].append(target)
    return links


def pages_of(db, book_id):
    slots = defaultdict(list)
    for row in db.execute('SELECT * FROM book_photos WHERE book_id=? ORDER BY page_position,slot', (book_id,)):
        slots[row['page_position']].append({key: row[key] for key in ('photo_id','fit','x','y','size')})
    return [{**{key: row[key] for key in ('layout','title','body','trip_id')},
             'photos': slots[row['position']]} for row in db.execute(
                 'SELECT * FROM book_pages WHERE book_id=? ORDER BY position', (book_id,))]


def editable(db, book_id, allow_samples):
    row = db.execute('SELECT * FROM photobooks WHERE id=?', (book_id,)).fetchone()
    if row is None:
        raise ArchiveError('找不到这本画册。', 404)
    pages = pages_of(db, book_id)
    ids = {item['photo_id'] for page in pages for item in page['photos']} | {row['cover_id'], row['back_id']}
    assets = media_rows(db, ids - {None})
    return {**dict(row), 'pages': pages, 'links': book_links(db, book_id)[book_id],
            'blocked': book_id in blocked_books(db, allow_samples),
            'media': {key: media(photo, True) for key, photo in assets.items()}}


def normalized_pages(db, items):
    if not isinstance(items, list) or len(items) > MAX_PAGES:
        raise ArchiveError(f'每本画册最多支持 {MAX_PAGES} 个版面。')
    pages = []
    for page in items:
        if not isinstance(page,dict):
            raise ArchiveError('页面版式资料不正确。')
        layout = page.get('layout')
        if not isinstance(layout,str) or layout not in LAYOUTS:
            raise ArchiveError('请选择有效的页面版式。')
        photos = page.get('photos', [])
        if not isinstance(photos, list) or len(photos) > LAYOUTS[layout]:
            raise ArchiveError('页面照片数超过该版式容量。')
        trip = get_id(page.get('trip_id')) if layout == 'route' else None
        exists(db, 'trips', trip)
        slots = []
        for item in photos:
            if not isinstance(item,dict):
                raise ArchiveError('请检查页面选片和裁切设置。')
            photo_id = get_id(item.get('photo_id'))
            fit = item.get('fit', 'contain')
            if photo_id is None or fit not in ('cover','contain'):
                raise ArchiveError('请检查页面选片和裁切设置。')
            slots.append((photo_id, fit, integer(item.get('x',50),0,100),
                          integer(item.get('y',50),0,100), integer(item.get('size',100),50,100)))
        pages.append((layout, text(page,'title',130), text(page,'body',950), trip, slots))
    return pages


def write(db, book_id, data, allow_samples, *, sample=False):
    values = [text(data,key,limit,required=key=='title') for key,limit in zip(BOOK_FIELDS,TEXT_LIMITS)]
    position = integer(data.get('position',0),-10000,10000)
    status = data.get('visibility','draft')
    if status not in ('draft','private','public'):
        raise ArchiveError('请选择草稿、私密或公开。')
    cover, back = (get_id(data.get(key)) for key in ('cover_id','back_id'))
    pages = normalized_pages(db, data.get('pages',[]))
    links = data.get('links',{})
    if not isinstance(links,dict):
        raise ArchiveError('旅行关联资料不正确。')
    references = {}
    for key in RELATIONS:
        references[key] = link_ids(links, key, 30) if key in links else []
        for target in references[key]:
            exists(db,key,target)
    ids = {item[0] for *_, slots in pages for item in slots} | ({cover,back} - {None})
    photos = media_rows(db, ids)
    if photos.keys() != ids:
        raise ArchiveError('有照片已不存在，请重新选择。')
    if status == 'public':
        if not pages:
            raise ArchiveError('先添加至少一个版面，再公开画册。')
        if any(row['deleted_at'] or row['visibility']!='public' or (row['sample'] and not allow_samples)
               for row in photos.values()):
            raise ArchiveError('画册含有私密、回收站或仅开发预览可用的照片。请替换照片或保存为草稿。')
    values += [position,status,cover,back]
    if book_id:
        revision = integer(data.get('revision'),1,2**31-1)
        result = db.execute('''
            UPDATE photobooks SET title=?,english=?,subtitle=?,introduction=?,travel_date=?,theme=?,
            position=?,visibility=?,cover_id=?,back_id=?,revision=revision+1 WHERE id=? AND revision=?
        ''', (*values,book_id,revision))
        if not result.rowcount:
            raise ArchiveError('画册已在另一个窗口更新，请重新打开后再编辑。',409)
        db.execute('DELETE FROM book_pages WHERE book_id=?',(book_id,))
    else:
        book_id = db.execute('''
            INSERT INTO photobooks(title,english,subtitle,introduction,travel_date,theme,position,visibility,cover_id,back_id,sample)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ''', (*values,int(sample))).lastrowid
    for order,(layout,title,body,trip,slots) in enumerate(pages):
        db.execute('INSERT INTO book_pages VALUES(?,?,?,?,?,?)',(book_id,order,layout,title,body,trip))
        db.executemany('INSERT INTO book_photos VALUES(?,?,?,?,?,?,?,?)',
                       [(book_id,order,slot,*photo) for slot,photo in enumerate(slots)])
    for key,table in RELATIONS.items():
        db.execute(f'DELETE FROM {table} WHERE book_id=?',(book_id,))
        db.executemany(f'INSERT INTO {table} VALUES(?,?)', [(book_id,pk) for pk in references[key]])
    return book_id


def list_books(db, allow_samples, *, admin=False):
    blocked = blocked_books(db, allow_samples)
    rows = db.execute('''
        SELECT b.*,
            (SELECT coalesce(sum(CASE WHEN layout='spread' THEN 2 ELSE 1 END),0)
             FROM book_pages WHERE book_id=b.id) AS page_count
        FROM photobooks b ORDER BY position,id
    ''').fetchall()
    included = [row for row in rows if admin or
                row['visibility']=='public' and (allow_samples or not row['sample']) and row['id'] not in blocked]
    covers = media_rows(db, {row['cover_id'] for row in included} - {None})
    links = book_links(db)
    entries = []
    for row in included:
        item = {key: row[key] for key in ('id','sample','page_count',*BOOK_FIELDS)}
        item['cover'] = media(covers.get(row['cover_id']), admin)
        item['links'] = links[row['id']]
        if admin:
            item.update(visibility=row['visibility'], blocked=row['id'] in blocked)
        entries.append(item)
    return entries


def public_index(db, allow_samples):
    if not any(x['key']=='photobooks' and x['enabled'] for x in enabled_modules(db)):
        return []
    return list_books(db, allow_samples)


def sanitize_entry(entry, travel, stories):
    allowed = {key: {record['id'] for record in travel[key]} for key in ('countries','cities','trips')}
    allowed['stories'] = {record['id'] for record in stories}
    links = {key: [pk for pk in ids if pk in allowed[key]] for key,ids in entry['links'].items()}
    return {**entry, 'links': links,
            'places': [item['name'] for key in ('countries','cities') for item in travel[key]
                       if item['id'] in links[key]]}


def public_detail(db, entry, travel):
    row = db.execute('SELECT cover_id,back_id FROM photobooks WHERE id=?',(entry['id'],)).fetchone()
    pages = pages_of(db,entry['id'])
    ids = {item['photo_id'] for page in pages for item in page['photos']} | {row['cover_id'],row['back_id']}
    assets = media_rows(db,ids-{None})
    public_trips = {trip['id']:trip for trip in travel['trips']}
    cities = {city['id']:city for city in travel['cities']}
    for page in pages:
        trip = public_trips.get(page.pop('trip_id'))
        if trip:
            page['route'] = [{key: cities[pk][key] for key in ('name','point')} for pk in trip['stops']
                             if pk in cities and cities[pk]['point']]
    return {**entry, 'pages':pages,'cover_id':row['cover_id'],'back_id':row['back_id'],
            'media':{pk:media(photo) for pk,photo in assets.items()}}


def seed_sample(db):
    if setting(db,'photobook_example_added',False):
        return
    rows = db.execute('''
        SELECT p.id,p.title,p.width,p.height,p.captured,c.id AS country_id,c.name
        FROM photos p JOIN countries c ON c.id=p.country_id
        WHERE p.sample=1 AND p.visibility='public' AND p.deleted_at IS NULL AND c.code='EG' ORDER BY p.position,p.id
    ''').fetchall()
    if len(rows) < 3:
        return
    images = [{'photo_id': row['id']} for row in rows]
    dates = sorted({row['captured'] for row in rows if row['captured']})
    write(db,None,{
        'title':'沙色与微光','english':'SAND & FIRST LIGHT','subtitle':'埃及影像 · 版式示例',
        'introduction':'使用预览照片编辑的样册。从热气球、沙地和石像之间，试读不同的摄影排版。',
        'travel_date':' — '.join([dates[0],dates[-1]]) if len(dates)>1 else (dates[0] if dates else ''),
        'theme':'埃及影像','visibility':'public','cover_id':rows[0]['id'],'back_id':rows[-1]['id'],
        'links':{'countries':[rows[0]['country_id']]},
        'pages':[
            {'layout':'chapter','title':'沙色与微光','body':'SAND & FIRST LIGHT\n埃及影像'},
            {'layout':'photo','photos':images[:1]},
            {'layout':'spread','photos':[{**images[-1],'fit':'contain'}]},
            {'layout':'essay','title':'沙地上的光','body':'从沙色地面到蓝色天空，留一页给照片，也留一页给阅读的节奏。','photos':images[1:2]},
            {'layout':'duo','photos':images[1:3]},
            {'layout':'notes','title':'摄影手记','body':'这本示例展示照片、文字和留白的组合。可以在画册后台复制并改成自己的书。'},
        ]
    },True,sample=True)
    save_setting(db,'photobook_example_added',True)
