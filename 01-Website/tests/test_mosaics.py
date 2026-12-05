import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from PIL import Image

from archive import backup, catalog, mosaics
from archive.mosaic_match import descriptor, match
from archive.store import Archive, ArchiveError


def test_picture(colors):
    canvas=Image.new('RGB',(120,80))
    width=canvas.width//len(colors)
    for index,color in enumerate(colors):
        canvas.paste(color,(index*width,0,(index+1)*width,80))
    return canvas


class MosaicTests(unittest.TestCase):
    def test_real_color_match_and_coverage(self):
        colors=[(195,54,33),(49,149,72),(30,53,179)]
        image=test_picture(colors)
        features=[(i,descriptor(Image.new('RGB',(16,16),color))[0]) for i,color in enumerate(colors)]
        options={**mosaics.OPTIONS,'columns':6,'mode':'original','correct':False}
        used,grid=match(image,features,options,lambda _:None)
        self.assertEqual(set(used),{0,1,2})
        self.assertEqual([used[index] for index in grid['cells'][:6]],[0,0,1,1,2,2])
        with self.assertRaises(ArchiveError):
            match(image,features,{**options,'repeat':False},lambda _:None)
        ids,grid=match(image,features,{**options,'mode':'coverage'},lambda _:None)
        self.assertEqual(grid['used'],3)
        self.assertEqual(grid['tint'],0)

    def test_generate_persist_privacy_and_export(self):
        project=Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as scratch:
            root=Path(scratch)
            archive=Archive(root/'archive')
            target=test_picture([(221,139,49),(46,105,179)])
            raw=io.BytesIO()
            target.save(raw,format='WEBP')
            with archive.session() as db:
                country = catalog.write_record(db,'countries',None,{'name':'埃及','code':'EG'})
                photo_ids=[]
                for n,color in enumerate([(221,139,49),(46,105,179)],1):
                    digest=str(n)*64
                    source=archive.active/'objects'/digest
                    source.mkdir()
                    for variant in ('thumb','medium','detail'):
                        Image.new('RGB',(64,64),color).save(source/f'{variant}.webp')
                    photo_ids.append(db.execute('''
                        INSERT INTO photos(digest,source_name,title,width,height,storage_bytes,visibility,position,country_id)
                        VALUES(?,?,?,64,64,1,'public',?,?)
                    ''',(digest,str(n),f'素材 {n}',n,country)).lastrowid)
                pk=mosaics.create_target(db,raw.getvalue(),120,80)
            params=mosaics.settings({'columns':6,'mode':'balanced','selected':photo_ids})
            mosaics.generate(archive,pk,params,1,lambda *_:None)
            with archive.session() as db:
                row=mosaics.mosaic(db,pk)
                document=mosaics.detail(db,row,True)
                self.assertEqual(document['grid']['used'],2)
                self.assertTrue(document['overview'])
                self.assertFalse(mosaics.list_works(db,False))
                self.assertEqual(mosaics.country_exhibits(db,False),{})
                mosaics.save(db,row,{'revision':row['revision'],'title':'生成验证','visibility':'public'},False)
            output=root/'public.zip'
            backup.static_export(archive,project,output)
            with zipfile.ZipFile(output) as exported:
                gallery = json.loads(exported.read('travel.json'))['countries'][0]
                self.assertEqual(gallery['mosaic']['id'],pk)
                self.assertNotIn('target',gallery['mosaic'])
                doc=json.loads(exported.read(f'mosaic/{pk}.json'))
                self.assertNotIn('target',doc)
                self.assertFalse(any('target.webp' in path for path in exported.namelist()))
                self.assertTrue(exported.read(f'mosaic/{pk}/image.jpg').startswith(b'\xff\xd8'))
            self.assertTrue(mosaics.export_image(archive,pk).startswith(b'\xff\xd8'))
            backup_path=root/'backup.zip'
            backup.make_backup(archive,backup_path)
            restored=Archive(root/'restored')
            backup.restore(restored,backup_path)
            with restored.session() as db:
                self.assertEqual(mosaics.asset(db,pk,'target'),raw.getvalue())
                catalog.batch(db,{'ids':[photo_ids[0]],'action':'private'})
                self.assertEqual(mosaics.list_works(db,False),[])
                self.assertEqual(mosaics.country_exhibits(db,False),{})
                self.assertTrue(mosaics.linked_works(db,[photo_ids[0]]))
