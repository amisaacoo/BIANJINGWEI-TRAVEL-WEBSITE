"""Portrait film series reference existing photos and project only eligible frames."""
from collections import defaultdict

from .catalog import get_id, image_url, public_photo, text
from .store import ArchiveError, enabled_modules

MAX_FRAMES = 500
HEADER = ('id','title','theme','description')


def enabled(db):
    return any(item['enabled'] for item in enabled_modules(db) if item['key']=='portraits')


def series_row(db, pk):
    row = db.execute('SELECT * FROM portrait_series WHERE id=?',(pk,)).fetchone()
    if row is None:
        raise ArchiveError('找不到这卷胶卷。',404)
    return row


def public_series(db, allow_samples, pk=None):
    if not enabled(db):
        return None if pk is not None else []
    where = ' AND s.id=?' if pk is not None else ''
    args = (pk,) if pk is not None else ()
    headers = db.execute("SELECT s.* FROM portrait_series s WHERE s.visibility='public'"+where+
                         ' ORDER BY s.position,s.id',args).fetchall()
    if not headers:
        return None if pk is not None else []
    frames = defaultdict(list)
    fields = 'p.id,p.digest' if pk is None else 'p.*,c.name AS country,t.name AS city,f.caption AS film_caption,f.featured AS film_featured'
    for row in db.execute(f'''
        SELECT f.series_id,{fields} FROM portrait_frames f JOIN photos p ON f.photo_id=p.id
        JOIN portrait_series s ON s.id=f.series_id
        LEFT JOIN countries c ON p.country_id=c.id LEFT JOIN cities t ON p.city_id=t.id
        WHERE s.visibility='public' AND p.deleted_at IS NULL AND p.visibility='public'
              AND (p.sample=0 OR ?){where}
        ORDER BY f.series_id,f.position
    ''',(allow_samples,*args)):
        if pk is None:
            photo = {'id':str(row['id']),'medium':image_url(row['digest'],'medium')}
        else:
            photo = public_photo(row)
            if row['film_caption']:
                photo['description'] = row['film_caption']
            photo['featured'] = bool(row['film_featured'])
        frames[row['series_id']].append(photo)
    result = []
    for row in headers:
        photos = frames[row['id']]
        if not photos:
            continue
        cover = next((item for item in photos if item['id']==str(row['cover_id'])),photos[0])
        entry = {key:row[key] for key in HEADER} | {'count':len(photos),'cover':cover['medium']}
        if pk is not None:
            entry['photos'] = photos
        result.append(entry)
    return (result[0] if result else None) if pk is not None else result


def editable(db, pk, allow_samples):
    row = series_row(db,pk)
    frames = []
    for photo in db.execute('''
        SELECT f.*,p.title,p.digest,p.visibility,p.sample,p.deleted_at
        FROM portrait_frames f JOIN photos p ON p.id=f.photo_id
        WHERE f.series_id=? ORDER BY f.position
    ''',(pk,)):
        frames.append({'id':photo['photo_id'],'title':photo['title'],'caption':photo['caption'],
                       'featured':bool(photo['featured']), 'deleted':photo['deleted_at'] is not None,
                       'public': photo['visibility']=='public' and not photo['deleted_at'] and (allow_samples or not photo['sample']),
                       'thumb':image_url(photo['digest'],'thumb',True) if not photo['deleted_at'] else None})
    return dict(row) | {'frames':frames}


def admin_index(db):
    return [dict(row) for row in db.execute('''
        SELECT s.*, (SELECT count(*) FROM portrait_frames f WHERE f.series_id=s.id) AS count
        FROM portrait_series s ORDER BY s.position,s.id
    ''')]


def save(db, pk, data, allow_samples):
    title = text(data,'title',150,True)
    theme = text(data,'theme',80)
    description = text(data,'description',3000)
    position, visibility, revision = data.get('position'), data.get('visibility'), data.get('revision')
    if type(position) is not int or not -10000<=position<=10000 or visibility not in ('public','private'):
        raise ArchiveError('请输入有效的顺序，并选择公开或私密。')
    cover_id = get_id(data.get('cover_id'))
    entries = data.get('frames')
    if not isinstance(entries,list) or len(entries)>MAX_FRAMES:
        raise ArchiveError(f'一卷最多收录 {MAX_FRAMES} 张照片。')
    selected = {}
    for entry in entries:
        photo_id = get_id(entry.get('id')) if isinstance(entry,dict) else None
        if not photo_id or photo_id in selected or type(entry.get('featured')) is not bool:
            raise ArchiveError('胶卷选片有无效或重复记录。')
        selected[photo_id] = (int(entry['featured']),text(entry,'caption',1000))
    if cover_id and cover_id not in selected:
        raise ArchiveError('请从当前胶卷照片中选择封面。')
    visible = False
    old_ids = {row[0] for row in db.execute('SELECT photo_id FROM portrait_frames WHERE series_id=?',(pk,))} if pk else set()
    if selected:
        placeholders = ','.join('?' for _ in selected)
        rows = db.execute(f'SELECT id,visibility,sample,deleted_at FROM photos WHERE id IN ({placeholders})',tuple(selected)).fetchall()
        if len(rows) != len(selected) or any(row['deleted_at'] and row['id'] not in old_ids for row in rows):
            raise ArchiveError('有照片已不可用，请重新选片。',409)
        visible = any(row['visibility']=='public' and not row['deleted_at'] and (allow_samples or not row['sample']) for row in rows)
    if visibility=='public' and not visible:
        raise ArchiveError('请至少选择一张可在前台显示的公开照片。')
    values = title,theme,description,cover_id,position,visibility
    if pk:
        if type(revision) is not int or not db.execute('''
            UPDATE portrait_series SET title=?,theme=?,description=?,cover_id=?,position=?,visibility=?,revision=revision+1
            WHERE id=? AND revision=?
        ''',(*values,pk,revision)).rowcount:
            raise ArchiveError('这卷胶卷已在别处修改，请重新打开。',409)
        db.execute('DELETE FROM portrait_frames WHERE series_id=?',(pk,))
    else:
        pk = db.execute('''INSERT INTO portrait_series(title,theme,description,cover_id,position,visibility)
                           VALUES (?,?,?,?,?,?)''',values).lastrowid
    db.executemany('INSERT INTO portrait_frames VALUES (?,?,?,?,?)',
                   [(pk,photo_id,index,*details) for index,(photo_id,details) in enumerate(selected.items())])
    return editable(db,pk,allow_samples)


def remove(db, pk, data):
    if data.get('confirm') is not True:
        raise ArchiveError('请先确认删除。')
    revision = data.get('revision')
    if type(revision) is not int or not db.execute('DELETE FROM portrait_series WHERE id=? AND revision=?',(pk,revision)).rowcount:
        raise ArchiveError('这卷胶卷已在别处修改，请重新打开。',409)


def linked_series(db, values):
    ids = list(dict.fromkeys(get_id(value) for value in values if value))
    if not ids:
        return []
    slots = ','.join('?' for _ in ids)
    return [dict(row) for row in db.execute(f'''
        SELECT DISTINCT s.id,s.title FROM portrait_series s
        JOIN portrait_frames f ON f.series_id=s.id WHERE f.photo_id IN ({slots}) ORDER BY s.id
    ''',ids)]
