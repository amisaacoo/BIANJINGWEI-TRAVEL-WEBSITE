import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from archive import backup, books, catalog, travel
from archive.store import Archive, ArchiveError


class PhotobookTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.archive = Archive(self.root / 'archive')
        with self.archive.session() as db:
            self.country = db.execute("INSERT INTO countries(name,visited_public) VALUES('例国',1)").lastrowid
            self.city = db.execute("INSERT INTO cities(name,country_id,map_lat,map_lon) VALUES('某城',?,11.4321,25.1234)",
                                   (self.country,)).lastrowid
            self.trip = db.execute("INSERT INTO trips(title,country_id,published) VALUES('暂存旅行',?,0)",(self.country,)).lastrowid
            self.story = db.execute("INSERT INTO stories(title,body,published) VALUES('关联故事','内容',1)").lastrowid
            self.photo = self.add_photo(db, 'a', 'public')
            self.private = self.add_photo(db, 'b', 'private')
            self.sample = self.add_photo(db, 'c', 'public', True)

    def add_photo(self, db, char, visibility, sample=False):
        digest=char*64
        media=self.archive.active/'objects'/digest
        media.mkdir()
        for size in ('thumb','medium','detail'):
            (media/f'{size}.webp').write_bytes(b'fixture')
        return db.execute('''
            INSERT INTO photos(digest,source_name,title,country_id,width,height,storage_bytes,visibility,sample,position)
            VALUES(?,?,'版面用图',?,900,600,21,?,?,1)
        ''',(digest,char,self.country,visibility,int(sample))).lastrowid

    def draft(self, photo, title='自制画册', status='draft'):
        return {'title':title,'visibility':status,'cover_id':photo,'pages':[
            {'layout':'spread','photos':[{'photo_id':photo,'fit':'cover','x':70,'size':88}]},
            {'layout':'route','trip_id':self.trip,'title':'路线'},
        ],'links':{'countries':[self.country],'cities':[self.city],'trips':[self.trip],'stories':[self.story]}}

    def test_roundtrip_links_and_conflicts(self):
        with self.archive.session() as db:
            pk=books.write(db,None,self.draft(self.photo,'一本公开画册','public'),False)
            book=books.editable(db,pk,False)
            self.assertEqual(book['pages'][0]['photos'][0]['size'],88)
            self.assertEqual(book['links']['stories'],[self.story])
            revised={**book,'pages':list(reversed(book['pages']))}
            self.assertEqual(books.write(db,pk,revised,False),pk)
            self.assertRaises(ArchiveError,books.write,db,pk,revised,False)
        package=self.root/'backup.zip'
        backup.make_backup(self.archive,package)
        restored=Archive(self.root/'restored')
        backup.restore(restored,package)
        with restored.session() as db:
            pages=books.editable(db,pk,False)['pages']
            self.assertEqual(pages[0]['layout'],'route')
            self.assertEqual(pages[1]['photos'][0]['photo_id'],self.photo)

    def test_private_sample_and_trash_never_export(self):
        with self.archive.session() as db:
            self.assertRaises(ArchiveError,books.write,db,None,self.draft(self.private,'不可公开','public'),False)
            private=books.write(db,None,self.draft(self.private,'私有画册','private'),False)
            sample=books.write(db,None,self.draft(self.sample,'样本画册','public'),True,sample=True)
            public=books.write(db,None,self.draft(self.photo,'公开画册','public'),False)
            self.assertEqual({item['id'] for item in books.public_index(db,True)}, {sample,public})
            self.assertEqual([item['id'] for item in books.public_index(db,False)],[public])
            self.assertEqual(books.linked_books(db,[self.private])[0]['id'],private)
        target=self.root/'public.zip'
        backup.static_export(self.archive,Path(__file__).resolve().parents[1],target)
        with zipfile.ZipFile(target) as result:
            index=json.loads(result.read('photobooks.json'))
            self.assertEqual([book['id'] for book in index],[public])
            self.assertNotIn(f'photobooks/{private}.json',result.namelist())
            self.assertNotIn(f'photobooks/{sample}.json',result.namelist())
            detail=json.loads(result.read(f'photobooks/{public}.json'))
            self.assertEqual(detail['links']['trips'],[])
            self.assertEqual(detail['links']['cities'],[])
            self.assertNotIn('route',detail['pages'][1])
        with self.archive.session() as db:
            catalog.batch(db,{'ids':[self.photo],'action':'delete','confirm':True})
            self.assertEqual(books.public_index(db,False),[])
            self.assertEqual(books.editable(db,public,False)['pages'][0]['photos'][0]['photo_id'],self.photo)
            self.assertIsNone(books.editable(db,public,False)['media'][self.photo])
            data=travel.snapshot(db,catalog.photo_catalog(db),books.public_index(db,False))
            self.assertEqual(data['countries'][0]['photobooks'],[])
