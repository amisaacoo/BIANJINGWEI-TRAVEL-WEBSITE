"""Launch a local-only site with synthetic photos in a temporary directory."""
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

from archive.catalog import photo_catalog
from archive.http import LocalServer
from archive.store import Archive, SIZES

PROJECT = Path(__file__).resolve().parents[1]
COUNT = 30_000
TEMPLATES = 48


def populate(archive, count=COUNT):
    templates = archive.root / 'tiles'
    templates.mkdir()
    dimensions = [(864, 576), (576, 864), (720, 720)]
    for index in range(TEMPLATES):
        width, height = dimensions[index % len(dimensions)]
        sketch = Image.new('RGB', (width, height), (42 + index * 3, 76 + index * 2, 116 + index))
        draw = ImageDraw.Draw(sketch)
        draw.ellipse((width//5,height//6,width*4//5,height*5//6),
                     fill=(190 + index % 20, 115 + index * 2, 83 + index))
        draw.line((0,height * .68,width,height * .25), fill='#f5f3ee', width=11)
        for size, max_edge in zip(SIZES, (280, 600, 864)):
            image = sketch.copy()
            image.thumbnail((max_edge, max_edge))
            image.save(templates / f'{index}-{size}.webp', quality=84)
    with archive.session() as db:
        db.executemany('INSERT INTO countries(id,name,code) VALUES(?,?,?)',
                       [(1,'示例国家 A','EG'),(2,'示例国家 B','JP'),(3,'示例国家 C','CN')])
        db.executemany('INSERT INTO cities(id,name,country_id) VALUES(?,?,?)',
                       [(1,'卢克索',1),(2,'Tokyo',2),(3,'示例城市',3)])
        rows = []
        for index in range(count):
            digest = hashlib.sha256(f'benchmark-{index}'.encode()).hexdigest()
            directory = archive.active / 'objects' / digest
            directory.mkdir()
            template = index % TEMPLATES
            for size in SIZES:
                os.link(templates / f'{template}-{size}.webp', directory / f'{size}.webp')
            width, height = dimensions[index % len(dimensions)]
            bucket = index % 3 + 1
            rows.append((digest, f'fixture-{index}.jpg', f'性能测试照片 {index + 1:05d}', '独立测试的说明文字',
                         f'{2020 + index % 5}-10-02', bucket,bucket, '["测试"]', width,height,
                         sum((directory / f'{size}.webp').stat().st_size for size in SIZES),
                         'public',index))
        db.executemany('''
            INSERT INTO photos(digest,source_name,title,description,captured,country_id,city_id,themes,width,height,
            storage_bytes,visibility,position) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
        ''', rows)
        assert len(photo_catalog(db)) == count


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='bjw-benchmark-') as root:
        archive = Archive(Path(root))
        count = int(sys.argv[2]) if len(sys.argv)>2 else COUNT
        if not 1 <= count <= COUNT:
            raise SystemExit("测试数量应为 1 至 30000。")
        populate(archive,count)
        with LocalServer(int(sys.argv[1]), archive, PROJECT, 'standalone-benchmark') as server:
            print(json.dumps({'url': f'http://127.0.0.1:{server.server_port}/', 'photos': count}), flush=True)
            server.serve_forever()
