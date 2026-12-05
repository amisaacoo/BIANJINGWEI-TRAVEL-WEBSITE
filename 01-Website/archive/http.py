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
from urllib.parse import parse_qsl, unquote, urlsplit

from . import backup, catalog, imaging, travel
from .store import ArchiveError

PUBLIC_FILES = {'index.html', 'style.css', 'design.css', 'app.js', 'layout.js', 'viewer.js', 'ui.js', 'site.js', 'collections.js', 'collections.css'}
TRAVEL_PAGES = {'/world/', '/destinations/', '/timeline/', '/about/'}
PUBLIC_FILES.update({'travel.js', 'travel.css', 'travel-pages.js', 'world.js', 'globe.js', 'atlas-map.js'})
ADMIN_FILES = {'admin.css', 'admin.js', 'helpers.js', 'photos.js', 'records.js', 'settings.js'}
MEDIA = re.compile(r'/(admin/media|media/objects)/([a-f0-9]{64})/(thumb|medium|detail)\.webp')
RECORD = re.compile(r'/records/(countries|cities|trips|albums|stories|events)(?:/([1-9][0-9]{0,14}))?')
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
                if path not in {item['href'] for item in config['navigation']}:
                    raise ArchiveError('该入口尚未启用。', 404)
                self.file(web / ('travel.html' if path in TRAVEL_PAGES else 'collection.html'))
                return
            else:
                photos = catalog.photo_catalog(db, self.archive.allow_samples)
                data = travel.snapshot(db, photos) if path == '/travel.json' else photos
                if path == '/collections.json':
                    data = catalog.collections(db, photos)
                    enabled = {item['key'] for item in config['navigation']}
                    data = {key: entries if key in enabled else [] for key, entries in data.items()}
        self.respond_json(data, compress=True)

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
        data = self.read_json()
        with self.archive.session() as db:
            if route == 'photos/batch':
                catalog.batch(db, data)
                result = {'ok': True}
            elif (match := PHOTO.fullmatch('/' + route)):
                result = catalog.update_photo(db, int(match[1]), data)
            elif route == 'about':
                travel.update_about(db, data)
                result = travel.about_settings(db)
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

    def read_json(self):
        if self.headers.get('Content-Type', '').split(';', 1)[0] != 'application/json':
            raise ArchiveError('表单格式不正确。', 415)
        value = json.loads(self.rfile.read(self.length(256 * 1024)))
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
