import json
import os
import re
import shutil
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path

SCHEMA = 8
DIGEST = re.compile(r'[a-f0-9]{64}')
GENERATION = re.compile(r'g-[a-f0-9]{32}')
SIZES = ('thumb', 'medium', 'detail')
DEFAULT_BRAND = {'title': '路过世界', 'english': 'ON THE ROAD', 'name': '边境胃',
                 'description': '边境胃的个人旅行影像档案。', 'latin': 'BIANJINGWEI'}
DEFAULT_IMAGES = {'thumb': 720, 'medium': 1440, 'detail': 3000, 'quality': 91}
MODULES = {'explore': ('探索', '/'), 'world': ('世界足迹', '/atlas/'),
           'destinations': ('国家档案', '/destinations/'), 'mosaic': ('影像马赛克', '/mosaic/'),
           'photobooks': ('旅行画册', '/photobooks/'), 'portraits': ('人像', '/portraits/'),
           'stories': ('故事', '/stories/'), 'about': ('关于', '/about/'), 'albums': ('相册', '/albums/')}
DEFAULT_MODULES = [{'key': key, 'enabled': key != 'albums'} for key in MODULES]
DEFAULT_ABOUT = {
    'intro': '边境胃是一名旅行影像创作者。这里收藏旅途中拍下的照片与故事。',
    'travel': '', 'creation': '', 'portrait_id': None, 'social': [], 'works': [],
}


class ArchiveError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def connect(directory, *, read_only=False):
    path = directory / 'archive.sqlite3'
    db = sqlite3.connect(path.as_uri() + '?mode=ro' if read_only else path, timeout=15, uri=read_only)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys = ON')
    return db


def migrate(directory, *, through=SCHEMA):
    directory.mkdir(parents=True, exist_ok=True)
    with connect(directory) as db:
        db.execute('PRAGMA journal_mode = WAL')
        version = db.execute('PRAGMA user_version').fetchone()[0]
        if not 0 <= version <= through:
            raise ArchiveError('数据库需要更新版本的网站程序。')
        for number in range(version + 1, through + 1):
            script = Path(__file__).with_name('migrations') / f'{number:03}.sql'
            db.executescript(script.read_text(encoding='utf-8'))
    (directory / 'objects').mkdir(exist_ok=True)


class Archive:
    def __init__(self, root, *, allow_samples=False):
        self.root = root.resolve()
        self.allow_samples = allow_samples
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.import_slots = threading.BoundedSemaphore(2)
        self.generations = self.root / 'generations'
        self.generations.mkdir(exist_ok=True)
        self.pointer = self.root / 'active.json'
        if self.pointer.exists():
            current = json.loads(self.pointer.read_text())['generation']
            if not GENERATION.fullmatch(current) or not (self.generations / current / 'archive.sqlite3').is_file():
                raise ArchiveError('无法定位当前数据库，请保留数据目录。')
            self.active = self.generations / current
            self.open_existing()
        else:
            self.active = self.new_generation()
            migrate(self.active)
            self.activate(self.active)

    def open_existing(self):
        source = connect(self.active, read_only=True)
        replacement = None
        try:
            version = source.execute('PRAGMA user_version').fetchone()[0]
            if version == SCHEMA:
                return
            if not 0 < version < SCHEMA:
                raise ArchiveError('数据库需要更新版本的网站程序。')
            replacement = self.new_generation()
            target = sqlite3.connect(replacement / 'archive.sqlite3')
            try:
                source.backup(target)
            finally:
                target.close()
            # Image variants are immutable. Keeping the previous generation costs no duplicate image bytes.
            shutil.copytree(self.active / 'objects', replacement / 'objects', copy_function=os.link)
            migrate(replacement)
            check = connect(replacement, read_only=True)
            try:
                if check.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or check.execute(
                    'PRAGMA foreign_key_check'
                ).fetchone():
                    raise ArchiveError('档案副本校验失败。原档案仍在。')
            finally:
                check.close()
            self.activate(replacement)
        finally:
            source.close()
            if replacement and self.active != replacement:
                shutil.rmtree(replacement)

    def new_generation(self):
        directory = self.generations / f'g-{uuid.uuid4().hex}'
        directory.mkdir(mode=0o700)
        return directory

    def activate(self, directory):
        pending = self.root / f'.active-{uuid.uuid4().hex}'
        with pending.open('x', encoding='utf-8') as stream:
            json.dump({'generation': directory.name}, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(pending, self.pointer)
        self.active = directory

    @contextmanager
    def session(self):
        with self.lock:
            db = connect(self.active)
            try:
                with db:
                    yield db
            finally:
                db.close()

    def media(self, digest, size):
        if not DIGEST.fullmatch(digest) or size not in SIZES:
            raise ArchiveError('找不到照片。', 404)
        return self.active / 'objects' / digest / f'{size}.webp'

    def install_object(self, directory, digest):
        target = self.active / 'objects' / digest
        if target.exists():
            if all((target / f'{size}.webp').is_file() for size in SIZES):
                shutil.rmtree(directory)
                return
            raise ArchiveError('图片副本不完整，请从备份恢复。')
        os.rename(directory, target)


def setting(db, key, default):
    entry = db.execute('SELECT value FROM settings WHERE key = ?', (key,)).fetchone()
    return json.loads(entry[0]) if entry else default


def save_setting(db, key, value):
    db.execute('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
               (key, json.dumps(value, ensure_ascii=False)))

def enabled_modules(db):
    stored = [item for item in setting(db, 'modules', DEFAULT_MODULES) if item['key'] in MODULES]
    known = {item['key'] for item in stored}
    missing = [item for item in DEFAULT_MODULES if item['key'] not in known]
    if 'portraits' not in known and 'about' in known:
        index = next(i for i,item in enumerate(stored) if item['key']=='about')
        stored.insert(index, {'key':'portraits','enabled':True})
        missing = [item for item in missing if item['key']!='portraits']
    return stored + missing
