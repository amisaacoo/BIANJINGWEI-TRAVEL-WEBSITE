import tempfile
import unittest
from pathlib import Path

from archive import catalog, travel
from archive.store import Archive, ArchiveError


class CountryExhibitTests(unittest.TestCase):
    def test_exhibit_projection_orders_and_protects_countries(self):
        with tempfile.TemporaryDirectory() as folder:
            archive=Archive(Path(folder))
            with archive.session() as db:
                a=catalog.write_record(db,'countries',None,{'name':'甲国','code':'JP','visited_public':True,
                     'english_name':'Japan','exhibit_position':2,'cover_focus_x':82})
                b=catalog.write_record(db,'countries',None,{'name':'乙国','code':'EG','visited_public':True,
                     'english_name':'Egypt','exhibit_position':-1})
                catalog.write_record(db,'countries',a,{'name':'甲国','code':'JP','visited_public':True})
                view=travel.snapshot(db,[])
                self.assertEqual([country['id'] for country in view['countries']],[b,a])
                self.assertEqual(view['countries'][1]['englishName'],'Japan')
                self.assertEqual(db.execute('SELECT cover_focus_x FROM countries WHERE id=?',(a,)).fetchone()[0],82)
                with self.assertRaises(ArchiveError):
                    catalog.write_record(db,'countries',a,{'name':'甲国','cover_focus_x':101})
                catalog.write_record(db,'countries',b,{'name':'乙国','code':'EG','visited_public':True,'exhibit_visible':False})
                self.assertEqual([country['id'] for country in travel.snapshot(db,[])['countries']],[a])
                self.assertEqual(db.execute('SELECT count(*) FROM countries').fetchone()[0],2)

    def test_chosen_public_cover_focus_and_private_fallback(self):
        with tempfile.TemporaryDirectory() as folder:
            archive=Archive(Path(folder))
            with archive.session() as db:
                pk=catalog.write_record(db,'countries',None,{'name':'埃及','code':'EG','visited_public':True})
                for number,visibility in [(1,'public'),(2,'private')]:
                    db.execute('''
                        INSERT INTO photos(digest,source_name,title,country_id,visibility,width,height,storage_bytes,position)
                        VALUES(?,?,?,?,?,720,900,1,?)
                    ''',(str(number)*64,str(number),str(number),pk,visibility,number))
                values={'name':'埃及','code':'EG','cover_id':2,'visited_public':True,'cover_focus_x':28,'cover_focus_y':77}
                catalog.write_record(db,'countries',pk,values)
                entry=travel.snapshot(db,catalog.photo_catalog(db))['countries'][0]
                self.assertIn('1'*64,entry['cover'])
                self.assertEqual(entry['coverFocus'],[50,50])
                catalog.batch(db,{'ids':[2],'action':'public'})
                entry=travel.snapshot(db,catalog.photo_catalog(db))['countries'][0]
                self.assertIn('2'*64,entry['exhibitCover']['medium'])
                self.assertEqual(entry['coverFocus'],[28,77])
