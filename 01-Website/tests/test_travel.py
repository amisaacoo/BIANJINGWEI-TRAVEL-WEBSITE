import json
import tempfile
import sqlite3
from contextlib import closing
import unittest
import zipfile
from pathlib import Path

from archive import backup, catalog, travel
from archive.store import Archive, connect, migrate


class TravelTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.temp = Path(scratch.name)
        self.archive = Archive(self.temp / 'new')

    def test_public_routes_events_and_profile(self):
        with self.archive.session() as db:
            country = catalog.write_record(db, 'countries', None, {'name':'示例国','code':'JP'})
            city1 = catalog.write_record(db,'cities',None,
                {'name':'示例城市','country_id':country,'map_lat':35.5,'map_lon':138.2})
            city2 = catalog.write_record(db,'cities',None,
                {'name':'另一站','country_id':country,'map_lat':35.7,'map_lon':139.5})
            catalog.write_record(db,'trips',None,
                {'title':'私密路线','country_id':country,'stops':[city1]})
            self.assertEqual(travel.snapshot(db, [])['stats']['countries'], 0)
            trip = catalog.write_record(db,'trips',None,
                {'title':'公开路线','country_id':country,'stops':[city2,city1],'published':True})
            catalog.write_record(db,'events',None,
                {'title':'公开事件','event_date':'2025-10-02','published':True,'trip_id':trip})
            catalog.write_record(db,'events',None,{'title':'私人事件','event_date':'2025-10-03'})
            travel.update_about(db,{'intro':'旅行介绍','social':'主页 | https://example.org/'})
            view = travel.snapshot(db, [])
            self.assertEqual(view['trips'][0]['stops'], [city2,city1])
            self.assertEqual(view['stats'], {'countries':1,'cities':2,'trips':1,'photos':0})
            self.assertEqual([entry['title'] for entry in view['events']], ['公开事件'])
            self.assertEqual(view['about']['social'][0]['label'], '主页')
            self.assertEqual(catalog.records(db)['trips'][0]['stops'], [city2,city1])

    def test_restore_version_one(self):
        original = self.temp / 'old'
        migrate(original, through=1)
        old = self.temp / 'archive.sqlite3'
        with closing(connect(original)) as source, closing(sqlite3.connect(old)) as destination:
            with source:
                source.execute('INSERT INTO countries(name,code) VALUES (?,?)', ('埃及','EG'))
            source.backup(destination)
        package = self.temp / 'old.zip'
        with zipfile.ZipFile(package,'w') as archive:
            archive.write(old,'archive.sqlite3')
            archive.writestr('manifest.json',json.dumps({
                'format':backup.FORMAT, 'schema':1, 'files':{'archive.sqlite3':backup.checksum(old)}
            }))
        backup.restore(self.archive, package)
        with self.archive.session() as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 2)
            self.assertEqual(catalog.records(db)['countries'][0]['name'], '埃及')
            self.assertEqual(travel.snapshot(db,[])['stats']['countries'], 0)

    def test_upgrade_keeps_old_generation_and_photo_assets(self):
        root = self.temp / 'official'
        old = root / 'generations' / ('g-' + 'a' * 32)
        migrate(old, through=1)
        digest = 'd' * 64
        image_folder = old / 'objects' / digest
        image_folder.mkdir()
        for size in ('thumb', 'medium', 'detail'):
            (image_folder / f'{size}.webp').write_bytes(size.encode())
        with closing(connect(old)) as source:
            with source:
                source.execute(
                    "INSERT INTO photos(digest,source_name,title,width,height,storage_bytes,position) VALUES (?,?,?,?,?,?,?)",
                    (digest,'只读测试.jpg','需要保留的照片',300,200,17,1),
                )
        (root / 'active.json').write_text(json.dumps({'generation': old.name}))
        result = Archive(root)
        self.assertNotEqual(result.active, old)
        with result.session() as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 2)
            self.assertEqual(db.execute('SELECT title FROM photos').fetchone()[0], '需要保留的照片')
        with closing(connect(old, read_only=True)) as source:
            self.assertEqual(source.execute('PRAGMA user_version').fetchone()[0], 1)
        self.assertEqual(result.media(digest,'detail').read_bytes(), b'detail')
        self.assertEqual(result.media(digest,'detail').stat().st_ino, (image_folder / 'detail.webp').stat().st_ino)
