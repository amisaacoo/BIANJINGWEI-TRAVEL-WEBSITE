"""影像马赛克的本地档案、后台生成和公开投影。"""
import io
import json
import logging
import re
import tempfile
import threading
from pathlib import Path

from PIL import Image

from . import imaging
from .catalog import PUBLIC_PHOTOS, active_photo, get_id, image_url, public_photo, text
from .mosaic_match import SHAPES, descriptor, grid_for, match, render, tile_image
from .relations import public_story_locations
from .store import ArchiveError, enabled_modules, save_setting, setting

OPTIONS = {'mode':'balanced','shape':'square','columns':28,'tile_pixels':80,'strength':70,'crop':True,'correct':True,
           'repeat':True,'repeat_limit':0,'country_id':None,'album_id':None,'year':'','theme':'','selected':[]}
MODES = ('fidelity','original','balanced','coverage','selection')
HEADERS = 'id,title,description,position,visibility,sample,revision,target_width,target_height,cover_id,settings'
REFS = '''SELECT mosaic_id,photo_id FROM mosaic_sources
          UNION SELECT id,cover_id FROM mosaics WHERE cover_id IS NOT NULL'''


def whole(value, lower, upper, label):
    if type(value) is not int or not lower<=value<=upper:
        raise ArchiveError(f'{label}请输入 {lower} 至 {upper} 之间的整数。')
    return value


def settings(data):
    if not isinstance(data,dict):
        raise ArchiveError('生成参数格式不正确。')
    options={**OPTIONS,**{key:data[key] for key in OPTIONS if key in data}}
    if options['mode'] not in MODES or not isinstance(options['shape'],str) or options['shape'] not in SHAPES:
        raise ArchiveError('请选择有效的匹配方式及照片比例。')
    for label,key,lo,hi in [('横向密度','columns',4,140),('导出单格像素','tile_pixels',20,160),
                            ('匹配强度','strength',0,100),('单张重复上限','repeat_limit',0,12000)]:
        whole(options[key],lo,hi,label)
    for key in ('correct','crop','repeat'):
        if type(options[key]) is not bool:
            raise ArchiveError('开关参数格式不正确。')
    for key in ('country_id','album_id'):
        options[key]=get_id(options[key])
    options['year']=text(options,'year',4)
    if options['year'] and not re.fullmatch(r'[0-9]{4}',options['year']):
        raise ArchiveError('请使用 4 位年份。')
    options['theme']=text(options,'theme',80)
    selection=options['selected']
    if not isinstance(selection,list) or len(selection)>256:
        raise ArchiveError('手选模式最多选 256 张，或改用筛选范围。')
    options['selected']=list(dict.fromkeys(get_id(item) for item in selection))
    if None in options['selected'] or options['mode']=='selection' and not options['selected']:
        raise ArchiveError('请先选择参与拼接的照片。')
    return options


def mosaic(db, work_id):
    row=db.execute('SELECT '+HEADERS+',result FROM mosaics WHERE id=?',(work_id,)).fetchone()
    if not row:
        raise ArchiveError('找不到这件马赛克作品。',404)
    return row


def allowed_clause():
    return f'''
        m.result IS NOT NULL AND m.visibility='public' AND (? OR m.sample=0)
        AND NOT EXISTS(SELECT 1 FROM ({REFS}) r JOIN photos p ON p.id=r.photo_id
                       WHERE r.mosaic_id=m.id AND (p.deleted_at IS NOT NULL OR p.visibility<>'public' OR (p.sample=1 AND NOT ?)))
    '''


def public_entry(db, work_id, allow_samples):
    enabled=any(x['key']=='mosaic' and x['enabled'] for x in enabled_modules(db))
    if not enabled or not db.execute(f'SELECT 1 FROM mosaics m WHERE id=? AND {allowed_clause()}',
                                    (work_id,allow_samples,allow_samples)).fetchone():
        raise ArchiveError('找不到这件公开作品。',404)
    return mosaic(db,work_id)


def summary(db,row,admin=False):
    result=json.loads(row['result']) if row['result'] else None
    item={key:row[key] for key in ('id','title','description','sample','target_width','target_height')}
    prefix='/admin/mosaic' if admin else '/mosaic'
    item.update(has_result=bool(result), overview=f"{prefix}/{row['id']}/image.jpg" if result else None)
    if result:
        item.update({key:result[key] for key in ('cols','rows','candidate_count','used')})
    if row['cover_id']:
        cover=db.execute('SELECT digest,deleted_at FROM photos WHERE id=?',(row['cover_id'],)).fetchone()
        if cover and not cover['deleted_at']:
            item['cover']=image_url(cover['digest'],'medium',admin)
    if admin:
        item.update(visibility=row['visibility'],position=row['position'],revision=row['revision'],
                    cover_id=row['cover_id'],target=f"{prefix}/{row['id']}/target.webp",
                    options={**OPTIONS,**json.loads(row['settings'])})
    return item


def list_works(db,allow_samples,*,admin=False):
    columns=','.join('m.'+key for key in HEADERS.split(','))
    if admin:
        rows=db.execute(f'SELECT {columns},m.result FROM mosaics m ORDER BY m.position,m.id')
    elif any(x['key']=='mosaic' and x['enabled'] for x in enabled_modules(db)):
        rows=db.execute(f'SELECT {columns},m.result FROM mosaics m WHERE {allowed_clause()} ORDER BY m.position,m.id',
                        (allow_samples,allow_samples))
    else:
        return []
    return [summary(db,row,admin) for row in rows]


def country_exhibits(db, allow_samples):
    """The first eligible saved work for each country in the existing display order."""
    rows = db.execute(f"""
        SELECT m.id,m.title,m.description,m.sample,m.revision,m.target_width,m.target_height,
               json_extract(m.settings,'$.country_id') AS chosen_country,
               (SELECT CASE WHEN count(DISTINCT p.country_id)=1 AND count(p.country_id)=count(*)
                            THEN min(p.country_id) END
                FROM mosaic_sources s JOIN photos p ON p.id=s.photo_id WHERE s.mosaic_id=m.id) AS source_country
        FROM mosaics m WHERE m.overview IS NOT NULL AND {allowed_clause()}
        ORDER BY m.position,m.id
    """, (allow_samples,allow_samples))
    entries = {}
    for row in rows:
        country = row['chosen_country'] or row['source_country']
        if country and country not in entries:
            entries[country] = {key:row[key] for key in ('id','title','description','sample','revision')} | {
                'width':row['target_width'], 'height':row['target_height'],
                'overview':f"/mosaic/{row['id']}/image.jpg"}
    return entries


def detail(db,row,admin=False):
    item=summary(db,row,admin)
    if not row['result']:
        return item
    result=json.loads(row['result'])
    options=json.loads(row['settings'])
    lookup={}
    for photo in db.execute(PUBLIC_PHOTOS+' JOIN mosaic_sources ms ON ms.photo_id=p.id WHERE ms.mosaic_id=? ORDER BY ms.slot',(row['id'],)):
        packed=public_photo(photo)
        if admin:
            packed.update({size:image_url(photo['digest'],size,True) for size in ('thumb','medium','detail')})
            if photo['deleted_at']:
                packed.update(thumb=None,medium=None,detail=None)
        lookup[photo['id']]=packed
    by_id=[lookup.get(pk) for pk, in db.execute('SELECT photo_id FROM mosaic_sources WHERE mosaic_id=? ORDER BY slot',(row['id'],))]
    nav={entry['key'] for entry in enabled_modules(db) if entry['enabled']}
    stories={}
    if 'stories' in nav:
        countries={photo['countryId'] for photo in by_id if photo}
        for story in public_story_locations(db):
            for key in story['country_ids']:
                if key in countries:
                    stories.setdefault(key,[]).append({'id':story['id'],'title':story['title']})
    item.update(grid=result,photos=by_id,crop=options['crop'],stories=stories if not admin else {},
                destinations='destinations' in nav)
    return item


def asset(db,work_id,column):
    value=db.execute(f'SELECT {column} FROM mosaics WHERE id=?',(work_id,)).fetchone()
    if not value or value[0] is None:
        raise ArchiveError('该图片尚未生成。',404)
    return value[0]


def create_target(db,data,width,height,work_id=None,revision=None,sample=False):
    if work_id:
        updated=db.execute('''
            UPDATE mosaics SET target=?,target_width=?,target_height=?,overview=NULL,result=NULL,
                visibility='draft',revision=revision+1 WHERE id=? AND revision=?
        ''',(data,width,height,work_id,revision))
        if not updated.rowcount:
            raise ArchiveError('作品已更新，请重新打开后再替换目标图。',409)
        db.execute('DELETE FROM mosaic_sources WHERE mosaic_id=?',(work_id,))
        return work_id
    return db.execute('''
        INSERT INTO mosaics(title,target,target_width,target_height,sample)
        VALUES('未命名马赛克',?,?,?,?)
    ''',(data,width,height,int(sample))).lastrowid


def normalize_target(source,filename):
    with tempfile.TemporaryDirectory(prefix='bjw-mosaic-target-') as directory:
        folder=Path(directory)
        imaging.prepare(source,filename,{'thumb':32,'medium':48,'detail':2048,'quality':94},folder)
        image=folder/'detail.webp'
        with Image.open(image) as frame:
            width,height=frame.size
        return image.read_bytes(),width,height


def save(db,row,data,allow_samples):
    rev=whole(data.get('revision'),1,2**31-1,'版本号')
    if rev!=row['revision']:
        raise ArchiveError('作品已更新，请重新打开后再保存。',409)
    if data.get('delete') is True:
        if data.get('confirm') is not True:
            raise ArchiveError('请先确认删除。')
        db.execute('DELETE FROM mosaics WHERE id=?',(row['id'],))
        return {'ok':True}
    status=data.get('visibility')
    if status not in ('public','draft','private'):
        raise ArchiveError('请选择作品公开状态。')
    cover=get_id(data.get('cover_id'))
    if cover:
        active_photo(db,cover)
    title=text(data,'title',110,True)
    description=text(data,'description',2400)
    position=whole(data.get('position',0),-10000,10000,'排序')
    db.execute('''
        UPDATE mosaics SET title=?,description=?,position=?,visibility=?,cover_id=?,revision=revision+1 WHERE id=?
    ''',(title,description,position,status,cover,row['id']))
    if status=='public' and not db.execute(f'SELECT 1 FROM mosaics m WHERE id=? AND {allowed_clause()}',
                                          (row['id'],allow_samples,allow_samples)).fetchone():
        raise ArchiveError('请先生成作品，并确认参与拼接的照片和封面可公开。')
    return detail(db,mosaic(db,row['id']),True)


def linked_works(db,ids):
    if not ids:
        return []
    ids=list(dict.fromkeys(get_id(pk) for pk in ids))
    if not all(ids) or len(ids)>500:
        raise ArchiveError('请选择 1 至 500 张照片。')
    query=f'''SELECT DISTINCT m.id,m.title FROM mosaics m JOIN ({REFS}) r ON m.id=r.mosaic_id
              WHERE r.photo_id IN ({','.join('?' for _ in ids)}) ORDER BY m.position,m.id'''
    return [dict(row) for row in db.execute(query,ids)]


def source_rows(db,options):
    condition=['p.deleted_at IS NULL']
    bound=[]
    for key,sql in [('country_id','p.country_id=?'),('album_id','p.album_id=?'),('year','substr(p.captured,1,4)=?'),
                    ('theme','EXISTS(SELECT 1 FROM json_each(p.themes) WHERE value=?)')]:
        if options[key]:
            condition.append(sql)
            bound.append(options[key])
    if options['selected']:
        condition.append(f"p.id IN ({','.join('?' for _ in options['selected'])})")
        bound.extend(options['selected'])
    return db.execute('SELECT p.id,p.digest FROM photos p WHERE '+' AND '.join(condition)+' ORDER BY p.position,p.id',bound).fetchall()


def generate(archive,work_id,options,revision,progress,partial=None):
    with archive.session() as db:
        work=mosaic(db,work_id)
        if work['revision']!=revision:
            raise ArchiveError('作品已修改，请重新打开。',409)
        generation=archive.active
        target=asset(db,work_id,'target')
        sources=source_rows(db,options)
        if len(sources)>30000:
            raise ArchiveError('本次最多分析 30,000 张照片，请缩小生成范围。')
        variant=f"1/{options['shape']}/{int(options['crop'])}"
        cache=dict(db.execute('SELECT photo_id,features FROM mosaic_features WHERE variant=?',(variant,)))
    with Image.open(io.BytesIO(target)) as original:
        image=original.convert('RGB')
    grid_for(*image.size,options)
    dims=tuple(value*12 for value in SHAPES[options['shape']])
    candidates=[]
    new=[]
    paths={}
    for index,row in enumerate(sources):
        pk=row['id']
        path=generation/'objects'/row['digest']/'thumb.webp'
        try:
            if pk in cache:
                feature=json.loads(cache[pk])
            else:
                with Image.open(path) as photo:
                    feature,_=descriptor(tile_image(photo,dims,options['crop']))
                new.append((pk,variant,json.dumps(feature,separators=(',',':'))))
        except OSError:
            continue
        candidates.append((pk,feature))
        paths[pk]=path
        if index%24==0:
            progress('分析旅行照片',.04+.45*(index+1)/len(sources),index+1,len(sources))
    progress('匹配目标分块',.50,0,0)
    ids,result=match(image,candidates,options,lambda value:progress('匹配目标分块',.50+value*.32,0,0))
    preview=render(result,[paths[pk] for pk in ids],options,cap=1850,tile_pixels=96,
                   update=lambda value:progress('渲染作品预览',.82+value*.16,0,0),partial=partial)
    with archive.session() as db:
        if archive.active!=generation or mosaic(db,work_id)['revision']!=revision:
            raise ArchiveError('生成期间档案已有变化，旧作品仍在。请重新生成。')
        current={row['id'] for row in source_rows(db,options)}
        if not set(ids).issubset(current):
            raise ArchiveError('部分照片在生成期间已修改或移入回收站，请重新生成。')
        db.executemany('INSERT OR REPLACE INTO mosaic_features VALUES(?,?,?)',
                       [item for item in new if item[0] in current])
        db.execute('DELETE FROM mosaic_sources WHERE mosaic_id=?',(work_id,))
        db.executemany('INSERT INTO mosaic_sources VALUES(?,?,?)',[(work_id,index,pk) for index,pk in enumerate(ids)])
        # Keeping an existing public result visible while matching is safe. The replacement is published
        # only when all its referenced photographs are eligible.
        db.execute('UPDATE mosaics SET settings=?,result=?,overview=?,revision=revision+1 WHERE id=?',
                   (json.dumps(options),json.dumps(result,separators=(',',':')),preview,work_id))
        if work['visibility']=='public' and not db.execute(f'SELECT 1 FROM mosaics m WHERE id=? AND {allowed_clause()}',
                                  (work_id,archive.allow_samples,archive.allow_samples)).fetchone():
            db.execute("UPDATE mosaics SET visibility='draft' WHERE id=?",(work_id,))


def export_image(archive,work_id):
    with archive.session() as db:
        work=mosaic(db,work_id)
        if not work['result']:
            raise ArchiveError('请先生成一份作品再导出。',404)
        result=json.loads(work['result'])
        options=json.loads(work['settings'])
        paths=[archive.media(row[0],'thumb') for row in db.execute('''
            SELECT p.digest FROM mosaic_sources s JOIN photos p ON p.id=s.photo_id
            WHERE s.mosaic_id=? ORDER BY s.slot
        ''',(work_id,))]
    return render(result,paths,options,cap=4600,tile_pixels=options['tile_pixels'])


class Jobs:
    def __init__(self,archive):
        self.archive=archive
        self.lock=threading.RLock()
        self.current=None
        self.results={}
        self.proof=None

    def describe(self,work_id):
        with self.lock:
            return {**self.results.get(work_id,{'state':'idle'}),
                    'preview':self.current==work_id and self.proof is not None}

    def partial_image(self,work_id):
        with self.lock:
            if self.current!=work_id or self.proof is None:
                raise ArchiveError('阶段预览已结束。',404)
            return self.proof

    def check(self,work_id):
        with self.lock:
            if self.current==work_id:
                raise ArchiveError('正在生成这件作品，请等本次计算完成。',409)

    def start(self,work_id,options,revision):
        with self.lock:
            if self.current is not None:
                raise ArchiveError('已有一件马赛克正在生成，等它完成后可开始下一件。',409)
            self.current=work_id
            self.proof=None
            self.results[work_id]={'state':'working','stage':'准备照片','value':0}
            threading.Thread(target=self.run,args=(work_id,options,revision),daemon=True).start()
            return self.results[work_id]

    def run(self,work_id,options,revision):
        def progress(stage,value,count,total):
            with self.lock:
                self.results[work_id]={'state':'working','stage':stage,'value':value,'count':count,'total':total}
        def partial(image):
            with self.lock:
                self.proof=image
        try:
            generate(self.archive,work_id,options,revision,progress,partial)
            report={'state':'done','stage':'已生成','value':1}
        except ArchiveError as error:
            report={'state':'error','message':str(error)}
        except Exception:
            logging.exception('马赛克生成失败')
            report={'state':'error','message':'生成过程中发生错误，原有作品仍在。'}
        with self.lock:
            self.results[work_id]=report
            self.current=None
            self.proof=None
            if len(self.results)>64:
                self.results.pop(next(iter(self.results)))


def seed_sample(archive):
    with archive.session() as db:
        if setting(db,'mosaic_example_added',False) or db.execute('SELECT 1 FROM mosaics WHERE sample=1').fetchone():
            return
        source=db.execute('''
            SELECT p.digest FROM photos p JOIN cities c ON c.id=p.city_id
            WHERE p.sample=1 AND p.deleted_at IS NULL AND p.visibility='public' AND c.name='卢克索'
            ORDER BY p.position LIMIT 1
        ''').fetchone()
        if not source:
            return
        path=archive.media(source['digest'],'medium')
        result=path.read_bytes()
        with Image.open(io.BytesIO(result)) as image:
            width,height=image.size
        pk=create_target(db,result,width,height,sample=True)
        db.execute("UPDATE mosaics SET title='微光拼图',description='使用本机预览照片匹配一张旅行影像。放大后可以逐格打开构成作品的照片。' WHERE id=?",(pk,))
        save_setting(db,'mosaic_example_added',True)
    try:
        generate(archive,pk,{**OPTIONS,'columns':21,'mode':'fidelity','strength':90},1,lambda *_:None)
        with archive.session() as db:
            db.execute("UPDATE mosaics SET visibility='public' WHERE id=?",(pk,))
    except (ArchiveError,OSError):
        # Sample availability must never prevent a preview or an archive from opening.
        return
