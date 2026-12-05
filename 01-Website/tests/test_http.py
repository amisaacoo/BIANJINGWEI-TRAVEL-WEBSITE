import gzip
import http.cookiejar
import io
import json
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener

from PIL import Image

from archive.http import LocalServer
from archive.store import Archive

PROJECT = Path(__file__).resolve().parents[1]


class LocalHTTPTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix='bjw-http-test-')
        self.addCleanup(scratch.cleanup)
        archive = Archive(Path(scratch.name) / 'data')
        self.server = LocalServer(0, archive, PROJECT, 'integration-test')
        self.addCleanup(self.server.server_close)
        self.worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.worker.start()
        self.addCleanup(self.server.shutdown)
        self.url = f'http://127.0.0.1:{self.server.server_port}'
        self.http = build_opener(ProxyHandler({}), HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def request(self, path, body=None, headers=None):
        request = Request(self.url + path, data=body, headers=headers or {})
        with self.http.open(request, timeout=15) as response:
            return response.read()

    def post(self, path, data, origin=None):
        return self.request(path, json.dumps(data).encode(), {
            'Content-Type': 'application/json', 'X-BJW-Admin': '1', 'Origin': origin or self.url,
        })

    def denied(self, code, fn):
        with self.assertRaises(HTTPError) as error:
            fn()
        self.assertEqual(error.exception.code, code)

    def test_large_public_catalog_compression(self):
        with self.server.archive.session() as db:
            db.executemany('''
                INSERT INTO photos(digest,source_name,title,width,height,storage_bytes,visibility,position)
                VALUES (?,?,'公开测试',640,480,64,'public',?)
            ''', [(f'{number:064x}', f'{number}.jpg', number) for number in range(40)])
        url = self.url + '/media/catalog.json'
        with self.http.open(Request(url, headers={'Accept-Encoding':'gzip'})) as response:
            self.assertEqual(response.headers.get('Content-Encoding'), 'gzip')
            self.assertEqual(response.headers.get('Vary'), 'Accept-Encoding')
            entries = json.loads(gzip.decompress(response.read()))
        self.assertEqual(len(entries), 40)
        self.assertNotIn('source_name', entries[0])
        with self.http.open(Request(url, headers={'Accept-Encoding':'gzip;q=0, *;q=1'})) as response:
            self.assertIsNone(response.headers.get('Content-Encoding'))
            self.assertEqual(json.load(response), entries)

    def test_portrait_series_publish_and_filter_private_frames(self):
        with self.server.archive.session() as db:
            db.executemany("""INSERT INTO photos(id,digest,source_name,title,width,height,storage_bytes,
                                               visibility,position,sample)
                              VALUES (?,?,?,'测试照片',120,80,10,?,?,?)""",
                           [(pk,f'{pk:064x}',f'{pk}.jpg',status,pk,sample)
                            for pk,status,sample in [(1,'public',0),(2,'private',0),(3,'public',1)]])
        route = '/admin/api/portraits'
        self.denied(403,lambda:self.request(route))
        self.request('/admin')
        payload = {'title':'测试胶卷','theme':'人像','description':'测试',
                   'cover_id':2,'visibility':'public','position':0,'frames':[
                       {'id':3,'featured':False,'caption':''},
                       {'id':2,'featured':False,'caption':'私密说明'},
                       {'id':1,'featured':True,'caption':'可公开说明'}]}
        created = json.loads(self.post(route,payload))
        pk = created['id']
        listed = json.loads(self.request('/portraits.json'))
        self.assertEqual(listed[0]['count'],1)
        detail = json.loads(self.request(f'/portraits/{pk}.json'))
        self.assertEqual([photo['id'] for photo in detail['photos']],['1'])
        self.assertEqual(detail['cover'],detail['photos'][0]['medium'])
        self.assertEqual(detail['photos'][0]['description'],'可公开说明')
        self.assertTrue(detail['photos'][0]['featured'])
        self.assertEqual(json.loads(self.request('/admin/api/portrait-uses?ids=1'))[0]['id'],pk)
        self.denied(409,lambda:self.post(f'{route}/{pk}',{**payload,'revision':0}))
        updated = json.loads(self.post(f'{route}/{pk}',{**payload,'visibility':'private','revision':1}))
        self.denied(404,lambda:self.request(f'/portraits/{pk}.json'))
        self.post(f'{route}/{pk}',{'delete':True,'confirm':True,'revision':updated['revision']})
        self.assertEqual(json.loads(self.request(route)),[])
        self.assertEqual([photo['id'] for photo in json.loads(self.request('/media/catalog.json'))],['1'])

    def test_gallery_order_is_private_and_saved_per_country(self):
        archive = self.server.archive
        with archive.session() as db:
            db.executemany("INSERT INTO countries(id,name,code) VALUES(?,?,?)", [(1,'埃及','EG'),(2,'中国','CN')])
            db.executemany("""INSERT INTO photos(id,digest,source_name,title,width,height,storage_bytes,
                                               visibility,position,country_id,captured)
                              VALUES (?,?,?,'测试照片',120,80,10,?,?,?,?)""",
                           [(pk,f'{pk:064x}',f'{pk}.jpg',visibility,pk,country,date)
                            for pk,visibility,country,date in [
                                (1,'public',1,'2024-03-01'),(2,'public',1,'2025-02-10'),
                                (3,'private',1,None),(4,'public',2,'2021-08-03')]])
        route = '/admin/api/country-gallery/1'
        self.denied(403,lambda:self.request(route))
        self.request('/admin')
        settings = json.loads(self.request(route))
        self.assertEqual((settings['revision'],settings['order']), (0,[]))
        self.assertFalse(settings['photos'][2]['public'])
        payload = {'revision':0,'mode':'manual','order':['3','2','1'],'featured':['3','2']}
        self.assertEqual(json.loads(self.post(route,payload)),{'revision':1})
        self.denied(409,lambda:self.post(route,payload))
        self.denied(409,lambda:self.post(route,{**payload,'revision':1,'order':['4']}))
        self.denied(400,lambda:self.post(route,{**payload,'revision':1,'order':['1','1']}))
        countries = {item['id']:item for item in json.loads(self.request('/travel.json'))['countries']}
        self.assertEqual(countries[1]['galleryOrder'],{'mode':'manual','ids':['2','1'],'revision':1})
        self.assertEqual(countries[1]['galleryHighlights'],['2'])
        self.assertEqual(countries[2]['galleryOrder']['mode'],'archive')
        self.assertEqual([photo['id'] for photo in json.loads(self.request('/media/catalog.json'))],['1','2','4'])
        with archive.session() as db:
            db.execute("UPDATE photos SET country_id=2 WHERE id=2")
        countries = {item['id']:item for item in json.loads(self.request('/travel.json'))['countries']}
        self.assertEqual(countries[1]['galleryOrder']['ids'],['1'])
        self.assertEqual(countries[1]['galleryHighlights'],[])
        self.assertEqual(json.loads(self.request(route))['order'],['3','1'])

    def test_public_routes_redirect_with_query(self):
        for page,query in [('/destinations','country=1'),('/portraits','series=3'),
                           ('/mosaic','work=4'),('/photobooks','book=2'),('/stories','story=7')]:
            with self.http.open(self.url+page+'?'+query,timeout=15) as response:
                self.assertEqual(response.geturl(),self.url+page+'/?'+query)

    def test_loopback_boundary(self):
        self.denied(400, lambda: self.request('/health', headers={'Host': 'external.invalid'}))
        self.denied(403, lambda: self.request('/admin', headers={'Sec-Fetch-Site': 'cross-site'}))
        self.denied(404, lambda: self.request('/archive.sqlite3'))
        self.denied(404, lambda: self.request('/private-preview/catalog.json'))

    def test_upload_private_public_and_restore(self):
        self.denied(403, lambda: self.request('/admin/api/state'))
        self.request('/admin')
        self.denied(403, lambda: self.post('/admin/api/settings', {}, origin='http://localhost:9999'))
        image = io.BytesIO()
        Image.new('RGB',(120,60),'#5ca5af').save(image,'PNG')
        imported = json.loads(self.request('/admin/api/upload', image.getvalue(), {
          'X-BJW-Filename':'test-upload.png', 'X-BJW-Admin':'1', 'Origin':self.url,
        }))
        pk = imported['id']
        photo = json.loads(self.request(f'/admin/api/photos/{pk}'))
        self.assertEqual(photo['visibility'], 'private')
        url = '/media/objects/' + '/'.join(photo['thumb'].split('/')[-2:])
        self.denied(404, lambda: self.request(url))
        self.assertGreater(len(self.request(photo['thumb'])), 10)
        self.assertEqual(json.loads(self.request('/media/catalog.json')), [])
        saved = self.request('/admin/api/backup.zip')
        with zipfile.ZipFile(io.BytesIO(saved)) as package:
            self.assertIn('archive.sqlite3', package.namelist())
        self.post(f'/admin/api/photos/{pk}', {'title':'Visible', 'visibility':'public'})
        self.assertEqual(json.loads(self.request('/media/catalog.json'))[0]['title'], 'Visible')
        self.assertGreater(len(self.request(url)), 10)
        self.request('/admin/api/restore', saved, {'X-BJW-Admin':'1','X-BJW-Confirm':'restore','Origin':self.url})
        self.assertEqual(json.loads(self.request('/media/catalog.json')), [])
        self.denied(404, lambda: self.request(url))
