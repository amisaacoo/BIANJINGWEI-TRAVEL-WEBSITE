"""本地备份、验证式恢复，以及独立的公开展示导出。"""

import hashlib
import json
import re
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from . import books, mosaics, portraits
from .catalog import collections, photo_catalog, site_config
from .travel import snapshot
from .store import ArchiveError, DIGEST, SCHEMA, SIZES, connect, migrate

FORMAT = 'bianjingwei-archive-v1'
FILE_PATTERN = re.compile(r'objects/([a-f0-9]{64})/(thumb|medium|detail)\.webp')
LIMIT = 80 * 1024**3


def checksum(file):
    with Path(file).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def make_backup(archive, target):
    with archive.lock, tempfile.TemporaryDirectory(dir=archive.root, prefix='backup-') as scratch:
        database = Path(scratch) / 'archive.sqlite3'
        source = connect(archive.active, read_only=True)
        try:
            destination = sqlite3.connect(database)
            try:
                source.backup(destination)
            finally:
                destination.close()
            digests = [row[0] for row in source.execute('SELECT digest FROM photos')]
        finally:
            source.close()
        sources = {'archive.sqlite3': database}
        for digest in digests:
            for size in SIZES:
                file = archive.media(digest, size)
                if not file.is_file():
                    raise ArchiveError('存在缺失的照片副本，无法创建完整备份。', 409)
                sources[f'objects/{digest}/{file.name}'] = file
        manifest = {'format': FORMAT, 'schema': SCHEMA, 'files': {}}
        with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_STORED) as package:
            for name, file in sources.items():
                manifest['files'][name] = checksum(file)
                package.write(file, name)
            package.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False))


def restore(archive, source):
    staged = archive.new_generation()
    try:
        with zipfile.ZipFile(source) as package:
            entries = package.infolist()
            names = {entry.filename for entry in entries}
            if len(entries) != len(names) or 'manifest.json' not in names or sum(entry.file_size for entry in entries) > LIMIT:
                raise ArchiveError('备份结构不正确或解包后过大。')
            if package.getinfo('manifest.json').file_size > 64 * 1024**2:
                raise ArchiveError('备份清单过大。')
            manifest = json.loads(package.read('manifest.json'))
            files = manifest['files']
            version = manifest.get('schema')
            if (manifest.get('format') != FORMAT or type(version) is not int or not 1 <= version <= SCHEMA
                    or not isinstance(files, dict) or set(files) != names - {'manifest.json'} or 'archive.sqlite3' not in files):
                raise ArchiveError('备份格式或数据库版本不匹配。')
            for name, expected in files.items():
                if (name != 'archive.sqlite3' and not FILE_PATTERN.fullmatch(name)) or not isinstance(expected, str) or not DIGEST.fullmatch(expected):
                    raise ArchiveError('备份中包含不支持的文件。')
                target = staged / name
                target.parent.mkdir(parents=True, exist_ok=True)
                with package.open(name) as data, target.open('xb') as output:
                    shutil.copyfileobj(data, output, length=1024 * 1024)
                if checksum(target) != expected:
                    raise ArchiveError('备份文件校验失败。')
        validate_database(staged, set(files), version)
        migrate(staged)
        with archive.lock:
            archive.activate(staged)
    except (OSError, zipfile.BadZipFile, ValueError, RuntimeError, sqlite3.Error, KeyError, TypeError, AttributeError) as exc:
        raise ArchiveError('无法恢复该备份。请确认文件完整、磁盘空间充足且备份由本站生成。') from exc
    finally:
        if archive.active != staged:
            shutil.rmtree(staged)


def validate_database(staged, files, version):
    db = connect(staged, read_only=True)
    try:
        db.execute('PRAGMA trusted_schema = OFF')
        if db.execute('PRAGMA user_version').fetchone()[0] != version:
            raise ArchiveError('备份数据库版本不匹配。')
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or db.execute('PRAGMA foreign_key_check').fetchone():
            raise ArchiveError('备份数据库校验失败。')
        with tempfile.TemporaryDirectory(dir=staged, prefix='schema-') as reference:
            expected_path = Path(reference)
            migrate(expected_path, through=version)
            expected = connect(expected_path, read_only=True)
            try:
                sql = 'SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name'
                if [tuple(row) for row in db.execute(sql)] != [tuple(row) for row in expected.execute(sql)]:
                    raise ArchiveError('备份数据库结构不匹配。')
            finally:
                expected.close()
        needed = {'archive.sqlite3'}
        for row in db.execute('SELECT digest FROM photos'):
            if not DIGEST.fullmatch(row[0]):
                raise ArchiveError('备份照片编号无效。')
            needed.update(f'objects/{row[0]}/{size}.webp' for size in SIZES)
        if needed != files:
            raise ArchiveError('备份缺少对应的照片副本。')
    finally:
        db.close()


def static_export(archive, project, target):
    with archive.session() as db, zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED) as package:
        config = site_config(db)
        public = photo_catalog(db)
        content = collections(db, public)
        shows = set(config['available'])
        book_index = books.public_index(db,False)
        travel = snapshot(db,public,book_index)
        for file in ('index.html', 'style.css', 'design.css', 'app.js', 'layout.js', 'viewer.js', 'ui.js', 'site.js',
                     'collections.js', 'collections.css', 'travel.js', 'travel.css', 'travel-pages.js',
                     'world.js', 'globe.js', 'atlas-map.js', 'atlas-details.js', 'atlas.css',
                     'country-exhibit.js','country-exhibit.css','country-gallery.js','country-gallery.css',
                     'gallery-rail.js','gallery-order.js','gallery-viewer-zoom.js','gallery-works.js','gallery-works.css',
                     'mosaic-view.js','mosaic.css'):
            package.write(project / 'web' / file, file)
        for module in ('albums', 'stories'):
            if module in shows:
                page = (project / 'web' / 'collection.html').read_text(encoding='utf-8')
                package.writestr(f'{module}/index.html', page)
            else:
                content[module] = []
        for entry in config['navigation']:
            if entry['key'] in ('world','destinations','about'):
                package.write(project / 'web' / 'travel.html', entry['href'].lstrip('/')+'index.html')
        if 'world' in shows:
            package.write(project / 'web' / 'travel.html', 'world/index.html')
        if 'world' in shows or 'photobooks' in shows:
            package.write(project / 'archive' / 'geodata' / 'countries.geojson', 'world-boundaries.json')
        if 'photobooks' in shows:
            package.write(project / 'web' / 'photobooks.html','photobooks/index.html')
            for asset in ('photobooks.js','book-pages.js','book-reader.js','photobooks.css'):
                package.write(project / 'web' / asset,asset)
            book_index = [books.sanitize_entry(entry,travel,content['stories']) for entry in book_index]
            package.writestr('photobooks.json',json.dumps(book_index,ensure_ascii=False))
            for entry in book_index:
                package.writestr(f"photobooks/{entry['id']}.json",json.dumps(books.public_detail(db,entry,travel),ensure_ascii=False))
        if 'portraits' in shows:
            package.write(project/'web'/'portraits.html','portraits/index.html')
            for asset in ('portraits.js','portraits.css','portrait-strip.js'):
                package.write(project/'web'/asset,asset)
            films = portraits.public_series(db,False)
            package.writestr('portraits.json',json.dumps(films,ensure_ascii=False))
            for film in films:
                entry = portraits.public_series(db,False,film['id'])
                package.writestr(f"portraits/{film['id']}.json",json.dumps(entry,ensure_ascii=False))
        if 'mosaic' in shows:
            package.write(project/'web'/'mosaic.html','mosaic/index.html')
            package.write(project/'web'/'mosaic.js','mosaic.js')
            works=mosaics.list_works(db,False)
            package.writestr('mosaic.json',json.dumps(works,ensure_ascii=False))
            for work in works:
                pk=work['id']
                record=mosaics.mosaic(db,pk)
                package.writestr(f'mosaic/{pk}.json',json.dumps(mosaics.detail(db,record),ensure_ascii=False))
                package.writestr(f'mosaic/{pk}/image.jpg',mosaics.asset(db,pk,'overview'),compress_type=zipfile.ZIP_STORED)
        for color in ('dark', 'light'):
            package.write(project / 'private-preview' / 'brand' / f'{color}.png', f'media/brand/{color}.png')
        for path, data in {'media/catalog.json': public, 'site-config.json': config, 'collections.json': content, 'travel.json': travel}.items():
            package.writestr(path, json.dumps(data, ensure_ascii=False))
        for photo in public:
            for size in SIZES:
                path = photo[size].lstrip('/')
                digest = path.split('/')[2]
                package.write(archive.media(digest, size), path, compress_type=zipfile.ZIP_STORED)
