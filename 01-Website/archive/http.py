"""本机 HTTP 路由与浏览器访问控制。"""

import gzip
import json
import mimetypes
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import threading
from contextlib import contextmanager
from datetime import datetime
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit

from . import backup, books, catalog, galleries, imaging, mosaics, portraits, travel
from .store import ArchiveError

PUBLIC_FILES = {'index.html', 'style.css', 'design.css', 'app.js', 'layout.js', 'viewer.js', 'ui.js', 'site.js', 'collections.js', 'collections.css'}
TRAVEL_PAGES = {'/atlas/', '/world/', '/destinations/', '/about/'}
PUBLIC_PAGES = TRAVEL_PAGES | {'/albums/', '/stories/', '/photobooks/', '/mosaic/', '/portraits/'}
PUBLIC_FILES.update({'travel.js', 'travel.css', 'travel-pages.js', 'world.js', 'globe.js', 'atlas-map.js', 'atlas-details.js', 'atlas.css'})
PUBLIC_FILES.update({'photobooks.js', 'book-pages.js', 'book-reader.js', 'photobooks.css'})
PUBLIC_FILES.update({'portraits.js','portraits.css','portrait-strip.js'})
PUBLIC_FILES.update({'mosaic.js','mosaic-view.js','mosaic.css'})
PUBLIC_FILES.update({'country-exhibit.js','country-exhibit.css','country-gallery.js','country-gallery.css',
                     'gallery-rail.js','gallery-order.js','gallery-viewer-zoom.js','gallery-works.js','gallery-works.css'})
ADMIN_FILES = {'admin.css', 'admin.js', 'helpers.js', 'photos.js', 'records.js', 'settings.js', 'photo-picker.js',
               'photobooks.js', 'photobooks.css','mosaics.js','mosaics.css','country-cover.js','gallery-editor.js','portraits.js'}
MOSAIC_RECORD = re.compile(r'mosaics/([1-9][0-9]{0,14})(?:/(target|generate|job|export|preview))?')
MOSAIC_FILE = re.compile(r'/mosaic/([1-9][0-9]{0,14})(\.json|/image\.jpg)')
MOSAIC_ASSET = re.compile(r'/admin/mosaic/([1-9][0-9]{0,14})/(image\.jpg|target\.webp)')
BOOK_FILE = re.compile(r'/photobooks/([1-9][0-9]{0,14})\.json')
BOOK_RECORD = re.compile(r'photobooks/([1-9][0-9]{0,14})')
MEDIA = re.compile(r'/(admin/media|media/objects)/([a-f0-9]{64})/(thumb|medium|detail)\.webp')
RECORD = re.compile(r'/records/(countries|cities|trips|albums|stories|events)(?:/([1-9][0-9]{0,14}))?')
PORTRAIT_FILE = re.compile(r'/portraits/([1-9][0-9]{0,14})\.json')
PORTRAIT_RECORD = re.compile(r'portraits/([1-9][0-9]{0,14})')
COUNTRY_GALLERY = re.compile(r'country-gallery/([1-9][0-9]{0,14})')
PHOTO = re.compile(r'/photos/([1-9][0-9]{0,14})')
MAX_UPLOAD = 150 * 1024**2
CSP = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'"


class LocalServer(ThreadingHTTPServer):
    def __init__(self, port, archive, project, identity):
        super().__init__(('127.0.0.1', port), Handler)
        port = self.server_port
        self.hosts = {f'127.0.0.1:{port}', f'localhost:{port}'}
        self.origins = {f'http://{host}' for host in self.hosts}
        self.archive = archive
        self.project = project
        self.identity = identity
        self.admin_cookie = secrets.token_urlsafe(32)
        self.transfer_slots = threading.BoundedSemaphore(1)
        self.mosaic_jobs = mosaics.Jobs(archive)


class Handler(BaseHTTPRequestHandler):
    server_version = 'BIANJINGWEI'
    sys_version = ''

    def do_GET(self):
        self.dispatch()

    def do_HEAD(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def dispatch(self):
        self.connection.settimeout(60)
        if self.headers.get('Host', '').lower() not in self.server.hosts:
            self.respond_json({'error': '请使用本机网站地址。'}, 400)
            return
        try:
            url = urlsplit(self.path)
            params = dict(parse_qsl(url.query, max_num_fields=20))
            if self.command == 'POST':
                if not url.path.startswith('/admin/api/'):
                    raise ArchiveError('找不到页面。', 404)
                self.require_admin(mutation=True)
                self.write_api(url.path.removeprefix('/admin/api/'))
            else:
                self.read_route(url.path, params)
        except ArchiveError as exc:
            self.respond_json({'error': str(exc)}, exc.status)
        except sqlite3.IntegrityError:
            self.respond_json({'error': '已有同名记录，或者这项资料仍关联其他记录。'}, 409)
        except (ValueError, UnicodeError, TypeError, KeyError):
            self.respond_json({'error': '收到的资料格式不正确。'}, 400)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except (OSError, sqlite3.Error):
            self.respond_json({'error': '本机无法读写数据，请检查磁盘空间或重启网站。'}, 500)

    @property
    def archive(self):
        return self.server.archive

    def require_admin(self, mutation=False):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get('Cookie', ''))
        except CookieError:
            pass
        entry = cookies.get('bjw_archive')
        if not entry or not secrets.compare_digest(entry.value, self.server.admin_cookie):
            raise ArchiveError('请重新打开管理后台。', 403)
        if mutation:
            origin = self.headers.get('Origin')
            if origin not in self.server.origins or origin != 'http://' + self.headers.get('Host', '') or self.headers.get('X-BJW-Admin') != '1':
                raise ArchiveError('请从本机管理后台提交操作。', 403)

    def read_route(self, path, params):
        web = self.server.project / 'web'
        if path == '/health':
            self.respond_json({'site': self.server.identity, 'pid': os.getpid(), 'archive': True})
        elif path + '/' in PUBLIC_PAGES:
            query = urlencode(params)
            self.headers_for(308, 'text/plain; charset=utf-8', 0,
                             {'Location':path + '/' + ('?' + query if query else '')})
        elif path == '/':
            self.file(web / 'index.html')
        elif path.lstrip('/') in PUBLIC_FILES:
            self.file(web / path.lstrip('/'))
        elif path == '/favicon.ico':
            self.file(self.server.project / 'private-preview' / 'brand' / 'dark.png')
        elif path in ('/media/brand/dark.png', '/media/brand/light.png'):
            self.file(self.server.project / 'private-preview' / path.removeprefix('/media/'))
        elif path == '/world-boundaries.json':
            self.file(self.server.project / 'archive' / 'geodata' / 'countries.geojson')
        elif path == '/photobooks/' or path == '/photobooks.json' or BOOK_FILE.fullmatch(path):
            self.read_books(path, web)
        elif path in ('/portraits/','/portraits.json') or PORTRAIT_FILE.fullmatch(path):
            self.read_portraits(path,web)
        elif path in ('/mosaic/','/mosaic.json') or MOSAIC_FILE.fullmatch(path):
            self.read_mosaic(path,web)
        elif path in {'/site-config.json', '/media/catalog.json', '/collections.json', '/travel.json', '/albums/', '/stories/'} | TRAVEL_PAGES:
            self.read_public(path, web)
        elif path in ('/admin', '/admin/'):
            if self.headers.get('Sec-Fetch-Site') == 'cross-site':
                raise ArchiveError('请在地址栏直接打开本机管理后台。', 403)
            cookie = f'bjw_archive={self.server.admin_cookie}; HttpOnly; SameSite=Strict; Path=/admin'
            self.file(web / 'admin' / 'index.html', headers={'Set-Cookie': cookie})
        elif path.removeprefix('/admin/') in ADMIN_FILES:
            self.require_admin()
            self.file(web / 'admin' / path.removeprefix('/admin/'))
        elif path.startswith('/admin/api/'):
            self.require_admin()
            self.read_api(path.removeprefix('/admin/api/'), params)
        elif (match := MOSAIC_ASSET.fullmatch(path)):
            self.require_admin()
            with self.archive.session() as db:
                target=match[2]=='target.webp'
                payload=mosaics.asset(db,int(match[1]),'target' if target else 'overview')
            self.image_payload(payload,'image/webp' if target else 'image/jpeg')
        elif (match := MEDIA.fullmatch(path)):
            self.read_media(*match.groups())
        else:
            raise ArchiveError('找不到页面。', 404)

    def read_public(self, path, web):
        with self.archive.session() as db:
            config = catalog.site_config(db)
            if path == '/site-config.json':
                data = config
            elif path in {'/albums/', '/stories/'} | TRAVEL_PAGES:
                canonical = '/atlas/' if path == '/world/' else path
                allowed = 'stories' in config['available'] if path == '/stories/' else any(
                    item['href'] == canonical for item in config['navigation'])
                if not allowed:
                    raise ArchiveError('该入口尚未启用。', 404)
                self.file(web / ('travel.html' if path in TRAVEL_PAGES else 'collection.html'))
                return
            else:
                photos = catalog.photo_catalog(db, self.archive.allow_samples)
                data = photos
                if path == '/travel.json':
                    data = travel.snapshot(db, photos, books.public_index(db,self.archive.allow_samples),
                                           allow_samples=self.archive.allow_samples)
                if path == '/collections.json':
                    data = catalog.collections(db, photos)
                    data = {key: entries if key in config['available'] else [] for key, entries in data.items()}
        self.respond_json(data, compress=True)

    def read_books(self, path, web):
        with self.archive.session() as db:
            if path == '/photobooks/':
                if '/photobooks/' not in {item['href'] for item in catalog.site_config(db)['navigation']}:
                    raise ArchiveError('该入口尚未启用。',404)
                self.file(web / 'photobooks.html')
                return
            entries = books.public_index(db,self.archive.allow_samples)
            photos = catalog.photo_catalog(db,self.archive.allow_samples)
            places = travel.snapshot(db,photos,entries)
            stories = catalog.collections(db,photos)['stories'] if 'stories' in catalog.site_config(db)['available'] else []
            entries = [books.sanitize_entry(entry,places,stories) for entry in entries]
            data = entries
            if (match := BOOK_FILE.fullmatch(path)):
                entry = next((item for item in entries if item['id']==int(match[1])), None)
                if not entry:
                    raise ArchiveError('找不到这本公开画册。',404)
                data = books.public_detail(db,entry,places)
        self.respond_json(data,compress=True)

    def read_portraits(self, path, web):
        with self.archive.session() as db:
            if not portraits.enabled(db):
                raise ArchiveError('该入口尚未启用。',404)
            if path == '/portraits/':
                self.file(web/'portraits.html')
                return
            match = PORTRAIT_FILE.fullmatch(path)
            data = portraits.public_series(db,self.archive.allow_samples,int(match[1]) if match else None)
            if data is None:
                raise ArchiveError('找不到这卷公开胶卷。',404)
        self.respond_json(data,compress=True)

    def read_mosaic(self,path,web):
        with self.archive.session() as db:
            if path=='/mosaic/':
                if 'mosaic' not in catalog.site_config(db)['available']:
                    raise ArchiveError('该入口尚未启用。',404)
                self.file(web/'mosaic.html')
                return
            if path=='/mosaic.json':
                data=mosaics.list_works(db,self.archive.allow_samples)
            else:
                match=MOSAIC_FILE.fullmatch(path)
                record=mosaics.public_entry(db,int(match[1]),self.archive.allow_samples)
                if match[2]=='/image.jpg':
                    self.image_payload(mosaics.asset(db,record['id'],'overview'),'image/jpeg')
                    return
                data=mosaics.detail(db,record)
        self.respond_json(data,compress=True)

    def read_media(self, prefix, digest, variant):
        admin = prefix == 'admin/media'
        if admin:
            self.require_admin()
        with self.archive.session() as db:
            row = db.execute('SELECT visibility,sample,deleted_at FROM photos WHERE digest=?', (digest,)).fetchone()
            if not row or (not admin and (row['deleted_at'] or row['visibility'] != 'public'
                                         or (row['sample'] and not self.archive.allow_samples))):
                raise ArchiveError('找不到照片。', 404)
            # Open under the archive lock. The immutable open file stays readable during restoration.
            try:
                handle = self.archive.media(digest, variant).open('rb')
            except FileNotFoundError as exc:
                raise ArchiveError('照片副本缺失。', 404) from exc
        with handle:
            self.send_stream(handle, 'image/webp')

    def read_api(self, route, params):
        if (match := MOSAIC_RECORD.fullmatch(route)) and match[2]=='export':
            if self.command=='HEAD':
                raise ArchiveError('请使用后台的下载按钮。',405)
            if not self.server.transfer_slots.acquire(blocking=False):
                raise ArchiveError('正在导出文件，请稍后重试。',429)
            try:
                image=mosaics.export_image(self.archive,int(match[1]))
            finally:
                self.server.transfer_slots.release()
            self.image_payload(image,'image/jpeg',{'Content-Disposition':f'attachment; filename=mosaic-{match[1]}.jpg'})
            return
        if match and match[2]=='preview':
            self.image_payload(self.server.mosaic_jobs.partial_image(int(match[1])),'image/jpeg')
            return
        if route in ('backup.zip', 'public.zip'):
            if self.command == 'HEAD':
                raise ArchiveError('请使用后台的下载按钮。', 405)
            self.download(route)
            return
        with self.archive.session() as db:
            if route == 'state':
                data = catalog.state(db)
                data['heic'] = bool(imaging.HEIF)
                data['preview'] = self.archive.allow_samples
                data['disk_free'] = shutil.disk_usage(self.archive.root).free
            elif route == 'photos':
                data = catalog.admin_photos(db, params)
            elif (match := PHOTO.fullmatch('/' + route)):
                data = catalog.admin_photos(db, params, int(match[1]))
            elif route == 'about':
                data = travel.about_settings(db)
            elif route == 'photobooks':
                data = books.list_books(db,self.archive.allow_samples,admin=True)
            elif (match := BOOK_RECORD.fullmatch(route)):
                data = books.editable(db,int(match[1]),self.archive.allow_samples)
            elif route == 'photobook-uses':
                data = books.linked_books(db,params.get('ids','').split(',') if params.get('ids') else [])
            elif route == 'portraits':
                data = portraits.admin_index(db)
            elif (match := PORTRAIT_RECORD.fullmatch(route)):
                data = portraits.editable(db,int(match[1]),self.archive.allow_samples)
            elif route == 'portrait-uses':
                data = portraits.linked_series(db,params.get('ids','').split(','))
            elif route=='mosaics':
                data=mosaics.list_works(db,self.archive.allow_samples,admin=True)
            elif route=='mosaic-uses':
                data=mosaics.linked_works(db,params.get('ids','').split(',') if params.get('ids') else [])
            elif (match := MOSAIC_RECORD.fullmatch(route)) and match[2] in (None,'job'):
                work_id=int(match[1])
                record=mosaics.mosaic(db,work_id)
                data=(self.server.mosaic_jobs.describe(work_id) if match[2]=='job' else mosaics.detail(db,record,True))
            elif (match := COUNTRY_GALLERY.fullmatch(route)):
                data = galleries.editable(db,int(match[1]),self.archive.allow_samples)
            elif route == 'records':
                data = catalog.records(db)
            elif route == 'imports':
                data = [dict(row) for row in db.execute('SELECT * FROM imports ORDER BY id DESC LIMIT 200')]
            else:
                raise ArchiveError('找不到此项操作。', 404)
        self.respond_json(data)

    def write_api(self, route):
        if route == 'upload':
            self.upload()
            return
        if route == 'restore':
            if self.headers.get('X-BJW-Confirm') != 'restore':
                raise ArchiveError('请先确认恢复备份。')
            if not self.server.transfer_slots.acquire(blocking=False):
                raise ArchiveError('已有备份操作正在进行。', 409)
            try:
                with self.payload(backup.LIMIT) as file:
                    backup.restore(self.archive, file)
            finally:
                self.server.transfer_slots.release()
            self.respond_json({'ok': True})
            return
        if route=='mosaics/target' or MOSAIC_RECORD.fullmatch(route):
            self.write_mosaic(route)
            return
        series = PORTRAIT_RECORD.fullmatch(route)
        large = COUNTRY_GALLERY.fullmatch(route) or series or route=='portraits'
        data = self.read_json(limit=2 * 1024 * 1024) if large else self.read_json()
        with self.archive.session() as db:
            if route == 'photos/batch':
                catalog.batch(db, data)
                result = {'ok': True}
            elif (match := PHOTO.fullmatch('/' + route)):
                result = catalog.update_photo(db, int(match[1]), data)
            elif route == 'about':
                travel.update_about(db, data)
                result = travel.about_settings(db)
            elif route == 'portraits' or series:
                pk = int(series[1]) if series else None
                if data.get('delete') is True:
                    if pk is None:
                        raise ArchiveError('请先选择要删除的胶卷。')
                    portraits.remove(db,pk,data)
                    result = {'ok':True}
                else:
                    result = portraits.save(db,pk,data,self.archive.allow_samples)
            elif route == 'photobooks' or BOOK_RECORD.fullmatch(route):
                match = BOOK_RECORD.fullmatch(route)
                book_id = int(match[1]) if match else None
                if data.get('delete') is True:
                    if not book_id or data.get('confirm') is not True:
                        raise ArchiveError('请先确认删除。')
                    if not db.execute('DELETE FROM photobooks WHERE id=? AND revision=?', (book_id,data.get('revision'))).rowcount:
                        raise ArchiveError('画册已经更新，请重新打开后再操作。',409)
                    result = {'ok':True}
                else:
                    book_id = books.write(db,book_id,data,self.archive.allow_samples)
                    result = books.editable(db,book_id,self.archive.allow_samples)
            elif (match := COUNTRY_GALLERY.fullmatch(route)):
                result = galleries.save(db,int(match[1]),data)
            elif route == 'settings':
                catalog.update_settings(db, data)
                result = catalog.state(db)
            elif (match := RECORD.fullmatch('/' + route)):
                table, record_id = match.groups()
                if data.get('delete') is True:
                    if not record_id or data.get('confirm') is not True:
                        raise ArchiveError('请先确认删除。')
                    db.execute(f'DELETE FROM {table} WHERE id=?', (int(record_id),))
                    result = {'ok': True}
                else:
                    result = {'id': catalog.write_record(db, table, int(record_id) if record_id else None, data)}
            else:
                raise ArchiveError('找不到此项操作。', 404)
        self.respond_json(result)

    def write_mosaic(self,route):
        match=MOSAIC_RECORD.fullmatch(route)
        work_id=int(match[1]) if match else None
        action=match[2] if match else 'target'
        if action not in ('target','generate',None):
            raise ArchiveError('找不到此项操作。',404)
        if work_id:
            self.server.mosaic_jobs.check(work_id)
        if action=='target':
            filename=Path(unquote(self.headers.get('X-BJW-Filename',''),errors='strict')).name
            if Path(filename).suffix.lower() not in imaging.FORMATS:
                raise ArchiveError('目标图片支持 JPG、JPEG、PNG、WebP、HEIC 和 HEIF。',415)
            revision=catalog.get_id(self.headers.get('X-BJW-Revision'))
            if not self.archive.import_slots.acquire(blocking=False):
                raise ArchiveError('当前有图像正在处理，请稍后重试。',429)
            try:
                with self.payload(40*1024**2) as source:
                    image,width,height=mosaics.normalize_target(source,filename)
            finally:
                self.archive.import_slots.release()
            with self.archive.session() as db:
                work_id=mosaics.create_target(db,image,width,height,work_id,revision)
                result=mosaics.detail(db,mosaics.mosaic(db,work_id),True)
        elif action=='generate':
            data=self.read_json()
            options=mosaics.settings(data.get('options'))
            revision=mosaics.whole(data.get('revision'),1,2**31-1,'版本号')
            with self.archive.session() as db:
                record=mosaics.mosaic(db,work_id)
                if record['revision']!=revision:
                    raise ArchiveError('作品已更新，请重新打开。',409)
            result=self.server.mosaic_jobs.start(work_id,options,revision)
        else:
            data=self.read_json()
            with self.archive.session() as db:
                result=mosaics.save(db,mosaics.mosaic(db,work_id),data,self.archive.allow_samples)
        self.respond_json(result,compress=True)

    def upload(self):
        filename = Path(unquote(self.headers.get('X-BJW-Filename', ''), errors='strict').replace('\\', '/')).name
        filename = ''.join(character for character in filename if ord(character) >= 32)[:255]
        if not filename or Path(filename).suffix.lower() not in imaging.FORMATS:
            error = ArchiveError('仅支持 JPG、JPEG、PNG、WebP 和 HEIC/HEIF。', 415)
            imaging.log_failure(self.archive, filename or '未命名文件', str(error))
            raise error
        if not self.archive.import_slots.acquire(blocking=False):
            raise ArchiveError('照片正在处理中，请稍后重试。', 429)
        try:
            with self.payload(MAX_UPLOAD) as source:
                result = imaging.import_photo(self.archive, source, filename)
        except ArchiveError as exc:
            imaging.log_failure(self.archive, filename, str(exc))
            raise
        finally:
            self.archive.import_slots.release()
        self.respond_json(result)

    def download(self, route):
        if not self.server.transfer_slots.acquire(blocking=False):
            raise ArchiveError('已有备份操作正在进行。', 409)
        try:
            with tempfile.TemporaryDirectory(dir=self.archive.root, prefix='download-') as scratch:
                output = Path(scratch) / 'archive.zip'
                if route == 'backup.zip':
                    backup.make_backup(self.archive, output)
                else:
                    backup.static_export(self.archive, self.server.project, output)
                stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
                self.file(output, headers={'Content-Disposition': f'attachment; filename="bianjingwei-{route[:-4]}-{stamp}.zip"'})
        finally:
            self.server.transfer_slots.release()

    def length(self, limit):
        value = self.headers.get('Content-Length', '')
        if not value.isascii() or not value.isdigit() or len(value) > 15 or int(value) <= 0:
            raise ArchiveError('请提供文件或表单内容。')
        size = int(value)
        if size > limit:
            raise ArchiveError('文件过大，超过当前导入上限。', 413)
        return size

    def read_json(self, limit=256 * 1024):
        if self.headers.get('Content-Type', '').split(';', 1)[0] != 'application/json':
            raise ArchiveError('表单格式不正确。', 415)
        value = json.loads(self.rfile.read(self.length(limit)))
        if not isinstance(value, dict):
            raise ArchiveError('表单格式不正确。')
        return value

    @contextmanager
    def payload(self, limit):
        remaining = self.length(limit)
        with tempfile.TemporaryDirectory(dir=self.archive.root, prefix='upload-') as scratch:
            source = Path(scratch) / 'payload'
            with source.open('xb') as output:
                while remaining:
                    chunk = self.rfile.read(min(remaining, 1024 * 1024))
                    if not chunk:
                        raise ArchiveError('上传中断，请重试。')
                    output.write(chunk)
                    remaining -= len(chunk)
            yield source

    def headers_for(self, status, content_type, size, extra=None):
        self.send_response(status)
        for key, value in {'Content-Type': content_type, 'Content-Length': size, 'Cache-Control': 'no-store',
                           'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff',
                           'Referrer-Policy': 'no-referrer', **(extra or {})}.items():
            self.send_header(key, str(value))
        self.end_headers()

    def respond_json(self, data, status=200, *, compress=False):
        payload = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        headers = {'Vary': 'Accept-Encoding'} if compress else {}
        if compress and len(payload) >= 4096 and self.accepts_gzip():
            payload = gzip.compress(payload, compresslevel=3, mtime=0)
            headers['Content-Encoding'] = 'gzip'
        self.headers_for(status, 'application/json; charset=utf-8', len(payload), headers)
        if self.command != 'HEAD':
            try:
                self.wfile.write(payload)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def accepts_gzip(self):
        encodings = {}
        for entry in self.headers.get('Accept-Encoding', '').lower().split(','):
            token, *parameters = entry.split(';')
            quality = next((part.strip()[2:] for part in parameters if part.strip().startswith('q=')), '1')
            try:
                encodings[token.strip()] = float(quality)
            except ValueError:
                encodings[token.strip()] = 0
        return encodings.get('gzip', encodings.get('*', 0)) > 0

    def send_stream(self, handle, media_type, headers=None):
        size = os.fstat(handle.fileno()).st_size
        self.headers_for(200, media_type, size, headers)
        if self.command != 'HEAD':
            shutil.copyfileobj(handle, self.wfile, length=128 * 1024)

    def image_payload(self,payload,mime,headers=None):
        self.headers_for(200,mime,len(payload),headers)
        if self.command!='HEAD':
            self.wfile.write(payload)

    def file(self, path, headers=None):
        content_type = mimetypes.guess_type(path)[0] or 'application/octet-stream'
        if content_type.startswith('text/'):
            content_type += '; charset=utf-8'
        try:
            handle = path.open('rb')
        except FileNotFoundError as exc:
            raise ArchiveError('找不到文件。', 404) from exc
        with handle:
            self.send_stream(handle, content_type, headers)
