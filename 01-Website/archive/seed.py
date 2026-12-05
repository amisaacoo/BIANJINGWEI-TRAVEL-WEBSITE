import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from PIL import Image

from .store import DIGEST, save_setting, setting


def load_samples(archive, project):
    root = project / 'private-preview'
    catalog = root / 'catalog.json'
    if not catalog.is_file():
        return
    fingerprints = root / 'source-digests.json'
    hashes = json.loads(fingerprints.read_text()) if fingerprints.is_file() else {}
    with archive.session() as db, tempfile.TemporaryDirectory(dir=archive.root, prefix='seed-') as scratch:
        if setting(db, 'sample_seeded', False) or db.execute('SELECT 1 FROM photos LIMIT 1').fetchone():
            return
        for position, sample in enumerate(json.loads(catalog.read_text()), 1):
            folder = Path(scratch) / str(position)
            folder.mkdir()
            for size in ('thumb', 'detail'):
                shutil.copyfile(root / sample[size].removeprefix('/media/'), folder / f'{size}.webp')
            with Image.open(folder / 'detail.webp') as image:
                image.thumbnail((1440, 1440), Image.Resampling.LANCZOS)
                image.save(folder / 'medium.webp', format='WEBP', quality=90, icc_profile=image.info.get('icc_profile', b''))
            size = sum(file.stat().st_size for file in folder.iterdir())
            digest = hashes.get(sample['id'])
            if not digest or not DIGEST.fullmatch(digest):
                digest = hashlib.sha256((folder / 'detail.webp').read_bytes()).hexdigest()
            archive.install_object(folder, digest)
            country_name = sample.get('country')
            city_name = sample.get('city')
            country_id = city_id = None
            if country_name:
                code = {'中国': 'CN', '埃及': 'EG'}.get(country_name, '')
                db.execute('INSERT INTO countries(name,code) VALUES(?,?) ON CONFLICT(name) DO NOTHING', (country_name, code))
                country_id = db.execute('SELECT id FROM countries WHERE name=?', (country_name,)).fetchone()[0]
            if country_id and city_name:
                db.execute('INSERT INTO cities(name,country_id) VALUES(?,?) ON CONFLICT DO NOTHING', (city_name, country_id))
                city_id = db.execute('SELECT id FROM cities WHERE name=? AND country_id=?', (city_name, country_id)).fetchone()[0]
            db.execute('''
                INSERT INTO photos(digest,source_name,title,description,captured,country_id,city_id,place,themes,
                width,height,storage_bytes,visibility,sample,position) VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'public',1,?)
            ''', (digest, sample['id'] + '-样片', sample['title'], sample['description'], sample['date'], country_id, city_id,
                  sample['place'], json.dumps(sample['themes'], ensure_ascii=False), sample['width'], sample['height'], size, position))
        save_setting(db, 'sample_seeded', True)
