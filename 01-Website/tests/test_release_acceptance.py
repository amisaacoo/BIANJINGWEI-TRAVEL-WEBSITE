"""End-to-end data projection, export and recovery of a shared photo."""
import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

from archive import backup, books, catalog, galleries, imaging, mosaics, portraits, travel
from archive.store import Archive, SIZES

PROJECT = Path(__file__).resolve().parents[1]
PRIVATE_TITLE = '验收保密标识_48d639ae'
SAMPLE_TITLE = '验收样片标识_0b433bfd'
RAW_COORD = 32.24681357


def seed_archive(archive):
    """Create original verification data in an isolated archive."""
    with archive.session() as db:
        country = catalog.write_record(db,'countries',None,{'name':'埃及','code':'EG','visited_public':True})
        city = catalog.write_record(db,'cities',None,{'name':'测试位置','country_id':country,
            'map_lat':RAW_COORD,'map_lon':21.83164720,'map_public':False})
        album = catalog.write_record(db,'albums',None,{'title':'联动验收相册','city_id':city})
    photos = []
    with tempfile.TemporaryDirectory() as scratch:
        for index,(title, color) in enumerate([('联动验收影像',(66,117,170)),('公开遮色参照',(201,142,76)),
                                               (PRIVATE_TITLE,(172,48,66)),(SAMPLE_TITLE,(114,173,95))]):
            source = Path(scratch)/f'{title}.png'
            image = Image.new('RGB',(128,96),color)
            draw = ImageDraw.Draw(image)
            draw.rectangle((28+index,18,88,68),fill=tuple(channel//2 for channel in color))
            image.save(source)
            pk = int(imaging.import_photo(archive,source,source.name)['id'])
            with archive.session() as db:
                catalog.update_photo(db,pk,{'title':title,'country_id':country,'city_id':city,'album_id':album,
                                           'visibility':'private' if index==2 else 'public','captured':'2026-04-12'})
                db.execute('UPDATE photos SET latitude=?,longitude=12,sample=? WHERE id=?',
                           (RAW_COORD,int(index==3),pk))
            photos.append(pk)
        target = Path(scratch)/'target.webp'
        Image.new('RGB',(128,96),(77,98,125)).save(target)
        with archive.session() as db:
            mosaic = mosaics.create_target(db,target.read_bytes(),128,96)
    shared, second, private, sample = photos
    mosaics.generate(archive,mosaic,mosaics.settings({'mode':'coverage','columns':6,'country_id':country,
                                                    'selected':[shared,second]}),1,lambda *_:None)
    with archive.session() as db:
        row=mosaics.mosaic(db,mosaic)
        mosaics.save(db,row,{'revision':row['revision'],'visibility':'public','title':'联动验收马赛克'},False)
        story=catalog.write_record(db,'stories',None,{'title':'联动验收手记','body':'同一张照片用于不同展厅。',
                           'country_id':country,'photo_id':shared,'album_id':album,'published':True})
        catalog.write_record(db,'stories',None,{'title':PRIVATE_TITLE,'body':PRIVATE_TITLE,'photo_id':private})
        book=books.write(db,None,{'title':'联动验收画册','visibility':'public','cover_id':shared,
                         'pages':[{'layout':'photo','photos':[{'photo_id':shared}]}],
                         'links':{'countries':[country],'stories':[story]}},False)
        film=portraits.save(db,None,{'title':'联动验收胶卷','theme':'验收','position':0,
                       'visibility':'public','cover_id':shared,'frames':[
                          {'id':shared,'featured':True,'caption':'这张照片来自同一照片库。'},
                          {'id':private,'featured':False,'caption':PRIVATE_TITLE},
                          {'id':sample,'featured':False,'caption':SAMPLE_TITLE},
                       ]},True)['id']
        galleries.save(db,country,{'mode':'manual','revision':0,'order':[private,shared,second,sample],
                                    'featured':[shared,private]})
        digests=dict(db.execute('SELECT id,digest FROM photos'))
    return dict(country=country,shared=shared,second=second,private=private,sample=sample,
                film=film,book=book,mosaic=mosaic,digests=digests)


class ReleaseAcceptance(unittest.TestCase):
    def test_shared_photo_restore_and_public_export(self):
        with tempfile.TemporaryDirectory() as scratch:
            root=Path(scratch)
            archive=Archive(root/'qa',allow_samples=True)
            ids=seed_archive(archive)
            exported=root/'public.zip'
            backup.static_export(archive,PROJECT,exported)
            with zipfile.ZipFile(exported) as bundle:
                decode=lambda path:json.loads(bundle.read(path))
                country=decode('travel.json')['countries'][0]
                self.assertEqual(country['id'],ids['country'])
                self.assertEqual(country['galleryOrder']['ids'],[str(ids['shared']),str(ids['second'])])
                self.assertEqual(country['galleryHighlights'],[str(ids['shared'])])
                self.assertEqual(country['mosaic']['id'],ids['mosaic'])
                public=decode('media/catalog.json')
                self.assertEqual({item['id'] for item in public},{str(ids['shared']),str(ids['second'])})
                media=public[0]
                self.assertEqual(decode('collections.json')['stories'][0]['photo'],media['medium'])
                self.assertEqual(decode(f"portraits/{ids['film']}.json")['photos'][0]['detail'],media['detail'])
                self.assertEqual(decode(f"photobooks/{ids['book']}.json")['media'][str(ids['shared'])]['detail'],media['detail'])
                self.assertIn(media['detail'],[photo['detail'] for photo in decode(f"mosaic/{ids['mosaic']}.json")['photos']])
                photos_in_zip = [name for name in bundle.namelist() if name.startswith('media/objects/')]
                self.assertEqual(len(photos_in_zip),2*len(SIZES))
                body=b'\n'.join(bundle.read(path) for path in bundle.namelist() if path.endswith('.json'))
                for marker in (PRIVATE_TITLE,SAMPLE_TITLE,str(RAW_COORD)):
                    self.assertNotIn(marker.encode(),body)
                for pk in (ids['private'],ids['sample']):
                    self.assertFalse(any(ids['digests'][pk] in path for path in bundle.namelist()))
                self.assertFalse(any(path.startswith('admin/') or path.endswith(('.sqlite3','target.webp'))
                                     for path in bundle.namelist()))
            saved=root/'archive.zip'
            backup.make_backup(archive,saved)
            restored=Archive(root/'restore',allow_samples=True)
            backup.restore(restored,saved)
            with restored.session() as db:
                self.assertEqual(galleries.editable(db,ids['country'],True)['order'][0],str(ids['private']))
                self.assertEqual(len(portraits.editable(db,ids['film'],True)['frames']),3)
                catalog.batch(db,{'ids':[ids['shared']],'action':'private'})
                self.assertFalse(books.public_index(db,False))
                self.assertFalse(mosaics.list_works(db,False))
                self.assertFalse(portraits.public_series(db,False))
                record=travel.snapshot(db,catalog.photo_catalog(db))['countries'][0]
                self.assertNotIn(str(ids['shared']),record['galleryOrder']['ids'])
            for variant in SIZES:
                file=restored.media(ids['digests'][ids['shared']],variant)
                original=archive.media(ids['digests'][ids['shared']],variant)
                self.assertEqual(hashlib.sha256(file.read_bytes()).digest(),hashlib.sha256(original.read_bytes()).digest())
