import hashlib
import io
import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path

from PIL import Image

from archive import backup, catalog, imaging
from archive.store import Archive, ArchiveError

PROJECT = Path(__file__).resolve().parents[1]


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory(prefix='bjw-tests-')
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name)
        self.archive = Archive(self.root / 'data')

    def source(self, name, color, fmt, with_exif=False):
        image = Image.new('RGB', (96, 48), color)
        exif = image.getexif()
        if with_exif:
            exif[274] = 6
            exif[36867] = '2024:06:23 08:15:42'
        source = self.root / name
        image.save(source, fmt, exif=exif)
        return source

    def test_import_persistence_and_privacy(self):
        original = self.source('测试原片.jpg', '#ad663b', 'JPEG', True)
        digest = hashlib.sha256(original.read_bytes()).hexdigest()
        result = imaging.import_photo(self.archive, original, original.name)
        self.assertEqual(imaging.import_photo(self.archive, original, 'duplicate.jpeg')['outcome'], 'duplicate')
        self.assertEqual(hashlib.sha256(original.read_bytes()).hexdigest(), digest)
        original.rename(self.root / 'moved.jpg')
        reopened = Archive(self.archive.root)
        with reopened.session() as db:
            record = catalog.admin_photos(db, {}, result['id'])
            self.assertEqual((record['width'], record['height'], record['captured']), (48, 96, '2024-06-23'))
            self.assertEqual(catalog.photo_catalog(db), [])
            self.assertEqual(record['visibility'], 'private')
            catalog.update_photo(db,result['id'],dict(title='已确认日期',captured='2024-06-24',visibility='public'))
        for kind in ('thumb','medium','detail'):
            with Image.open(reopened.media(digest, kind)) as view:
                self.assertEqual(view.size, (48,96))
                self.assertFalse(view.getexif())
        with reopened.session() as db:
            self.assertEqual(catalog.photo_catalog(db)[0]['date'], '2024-06-24')
            catalog.batch(db, {'ids':[result['id']],'action':'delete','confirm':True})
        with reopened.session() as db:
            self.assertEqual(catalog.photo_catalog(db), [])
            catalog.batch(db, {'ids':[result['id']],'action':'restore'})
            self.assertEqual(catalog.admin_photos(db, {}, result['id'])['visibility'], 'private')

    def test_backup_restore_and_export(self):
        src = self.source('青绿.png', '#117b56', 'PNG')
        private = imaging.import_photo(self.archive, src, src.name)
        src = self.source('靛蓝.webp', '#344f93', 'WEBP')
        public = imaging.import_photo(self.archive, src, src.name)
        sample = self.source('样片.jpg', '#d8d0b4', 'JPEG')
        sample = imaging.import_photo(self.archive, sample, sample.name)
        with self.archive.session() as db:
            country = catalog.write_record(db,'countries',None,{'name':'测试国家','code':'XZ'})
            city = catalog.write_record(db,'cities',None,{'name':'测试城市','country_id':country})
            trip = catalog.write_record(db,'trips',None,{'title':'旅程','country_id':country})
            album = catalog.write_record(db,'albums',None,{'title':'相册','trip_id':trip,'city_id':city})
            catalog.update_photo(db,public['id'],dict(title='正片',country_id=country,city_id=city,album_id=album,visibility='public'))
            catalog.batch(db, {'ids':[sample['id']],'action':'public'})
            db.execute('UPDATE photos SET sample=1 WHERE id=?',(sample['id'],))
            private_digest = catalog.admin_photos(db,{},private['id'])['digest']
            sample_digest = catalog.admin_photos(db,{},sample['id'])['digest']
            catalog.write_record(db,'stories',None,{'title':'公开故事','album_id':album,'photo_id':private['id'],'published':True})
            state = catalog.state(db)
            catalog.update_settings(db,dict(brand=state['brand'],images=state['images'],modules=[
              {'key':'stories','enabled':True},{'key':'albums','enabled':True},{'key':'explore','enabled':True}]))
        export = self.root/'public.zip'
        backup.static_export(self.archive,PROJECT,export)
        with zipfile.ZipFile(export) as package:
            names = package.namelist()
            self.assertFalse(any(private_digest in name or sample_digest in name or name.startswith('admin') for name in names))
            self.assertNotIn('archive.sqlite3', names)
            self.assertIn('viewer.js', names)
            self.assertIn('albums/index.html', names)
            self.assertIn('stories/index.html', names)
            self.assertIn('gallery-works.js', names)
            self.assertIn('portraits/index.html', names)
            self.assertEqual(json.loads(package.read('portraits.json')),[])
            exported = json.loads(package.read('media/catalog.json'))
            self.assertEqual(len(exported), 1)
            self.assertNotIn('latitude', exported[0])
            self.assertIsNone(json.loads(package.read('collections.json'))['stories'][0]['photo'])
        saved = self.root/'backup.zip'
        backup.make_backup(self.archive,saved)
        old_generation = self.archive.active
        with self.archive.session() as db:
            catalog.batch(db,{'ids':[public['id']],'action':'delete','confirm':True})
        invalid = self.root/'invalid.zip'
        with zipfile.ZipFile(invalid,'w') as package:
            package.writestr('manifest.json','{}')
            package.writestr('../archive.sqlite3','invalid')
        with self.assertRaises(ArchiveError):
            backup.restore(self.archive,invalid)
        self.assertEqual(self.archive.active,old_generation)
        backup.restore(self.archive,saved)
        self.assertNotEqual(self.archive.active,old_generation)
        self.assertTrue(old_generation.is_dir())
        reopened = Archive(self.archive.root)
        with reopened.session() as db:
            self.assertEqual(catalog.photo_catalog(db)[0]['title'],'正片')
            config = catalog.site_config(db)
            self.assertEqual(config['available'][0],'stories')
            self.assertEqual(config['navigation'][0]['key'],'albums')
            self.assertFalse({'stories','mosaic'} & {item['key'] for item in config['navigation']})

    @unittest.skipUnless(os.environ.get('BJW_TEST_HEIC'), '可选的本机 HEIC 测试素材')
    def test_heic_sample(self):
        source = Path(os.environ['BJW_TEST_HEIC'])
        photo = imaging.import_photo(self.archive,source,source.name)
        with self.archive.session() as db:
            record = catalog.admin_photos(db,{},photo['id'])
            self.assertGreater(record['width'], 1000)
            self.assertGreater(record['height'], 1000)
            self.assertIsNotNone(record['captured'])
            self.assertIsNotNone(record['latitude'])
            self.assertEqual(record['location_suggestion']['country'], '埃及')


if __name__ == '__main__':
    unittest.main()
