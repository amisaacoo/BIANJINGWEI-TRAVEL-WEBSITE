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
