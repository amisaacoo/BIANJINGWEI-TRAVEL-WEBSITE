import hashlib
import io
import json
import math
import os
import shutil
import subprocess
import tempfile
import warnings
from datetime import date
from pathlib import Path

from PIL import Image, ImageCms, ImageOps, features

from .geo import suggest
from .store import ArchiveError, DEFAULT_IMAGES, SIZES, setting

FORMATS = {'.jpg': 'JPEG', '.jpeg': 'JPEG', '.png': 'PNG', '.webp': 'WEBP', '.heic': 'HEIF', '.heif': 'HEIF'}
Image.MAX_IMAGE_PIXELS = 80_000_000


def decoder_status():
    try:
        from pillow_heif import register_heif_opener
        register_heif_opener(thumbnails=False, depth_images=False, aux_images=False)
        return 'pillow-heif'
    except ImportError:
        program = os.environ.get('BJW_HEIF_DECODER')
        return program if program and Path(program).is_file() else None


HEIF = decoder_status()


def capture_date(exif):
    sub = exif.get_ifd(34665)
    value = sub.get(36867) or sub.get(36868) or exif.get(36867)
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10].replace(':', '-')).isoformat()
        except ValueError:
            pass
    return None


def coordinates(exif):
    gps = exif.get_ifd(34853)
    point = []
    try:
        for ref, tag, directions, maximum in [(1, 2, 'NS', 90), (3, 4, 'EW', 180)]:
            direction = gps[ref]
            if isinstance(direction, bytes):
                direction = direction.decode('ascii')
            if direction not in tuple(directions):
                return None, None
            value = sum(float(part) / 60**index for index, part in enumerate(gps[tag]))
            if not math.isfinite(value) or not 0 <= value <= maximum:
                return None, None
            point.append(value if direction == directions[0] else -value)
    except (KeyError, TypeError, ValueError, ZeroDivisionError, OverflowError):
        return None, None
    return tuple(point)


def srgb(image, profile):
    alpha = image.getchannel('A') if 'A' in image.getbands() else None
    if image.mode == 'P' and 'transparency' in image.info:
        alpha = image.convert('RGBA').getchannel('A')
    if profile:
        try:
            source = image if image.mode in ('RGB', 'CMYK', 'L', 'LAB') else image.convert('RGB')
            output = ImageCms.profileToProfile(source, io.BytesIO(profile), ImageCms.createProfile('sRGB'), outputMode='RGB')
        except (ImageCms.PyCMSError, OSError, ValueError) as exc:
            raise ArchiveError('无法转换照片的色彩描述文件。') from exc
    else:
        output = image.convert('RGB')
    if alpha is not None:
        output.putalpha(alpha)
    return output


def prepare(source, filename, settings, directory):
    extension = Path(filename).suffix.lower()
    expected = FORMATS.get(extension)
    if expected is None:
        raise ArchiveError('支持 JPG、JPEG、PNG、WebP、HEIC 和 HEIF。')
    if not features.check('webp'):
        raise ArchiveError('当前图像组件缺少 WebP 编码。')
    decoded = source
    if expected == 'HEIF' and not HEIF:
        raise ArchiveError('当前 Mac 未加载 HEIC 解码组件。可使用原始 JPG，或用「照片」导出 JPEG 副本。')
    if expected == 'HEIF' and HEIF != 'pillow-heif':
        decoded = directory / 'decoded.png'
        try:
            subprocess.run([HEIF, '--quiet', '--png-compression-level', '1', source, decoded],
                           check=True, timeout=60, capture_output=True)
        except (OSError, subprocess.SubprocessError) as exc:
            raise ArchiveError('HEIC 解码失败，文件可能损坏或使用了不支持的编码。') from exc
        expected = 'PNG'
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(decoded) as image:
                if image.format != expected:
                    raise ArchiveError('文件后缀与实际照片格式不一致。')
                if getattr(image, 'is_animated', False) and image.format in ('PNG', 'WEBP'):
                    raise ArchiveError('请导入静态照片。')
                exif = image.getexif()
                captured = capture_date(exif)
                latitude, longitude = coordinates(exif)
                # The HEIF decoder has already applied the container orientation.
                oriented = image if decoded != source else ImageOps.exif_transpose(image)
                output = srgb(oriented, image.info.get('icc_profile'))
    except (OSError, SyntaxError, ValueError, OverflowError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ArchiveError('无法读取照片，文件可能损坏或尺寸超过 8000 万像素。') from exc
    finally:
        if decoded != source:
            decoded.unlink(missing_ok=True)
    storage_bytes = 0
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
    for size in SIZES:
        variant = output.copy()
        variant.thumbnail((settings[size], settings[size]), Image.Resampling.LANCZOS)
        destination = directory / f'{size}.webp'
        variant.save(destination, format='WEBP', quality=settings['quality'] if size != 'thumb' else min(settings['quality'], 86),
                     method=4, icc_profile=profile, exif=b'', xmp=b'')
        storage_bytes += destination.stat().st_size
    location = suggest(latitude, longitude)
    return (output.width, output.height, storage_bytes, captured, latitude, longitude,
            json.dumps(location, ensure_ascii=False) if location else None)


def import_photo(archive, source, filename):
    with source.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    with archive.session() as db:
        duplicate = db.execute('SELECT id, deleted_at FROM photos WHERE digest=?', (digest,)).fetchone()
        if duplicate:
            return existing(db, filename, duplicate)
        limits = setting(db, 'images', DEFAULT_IMAGES)
    with tempfile.TemporaryDirectory(dir=archive.root, prefix='photo-') as scratch:
        directory = Path(scratch) / 'variants'
        directory.mkdir()
        data = prepare(source, filename, limits, directory)
        with archive.session() as db:
            duplicate = db.execute('SELECT id, deleted_at FROM photos WHERE digest=?', (digest,)).fetchone()
            if duplicate:
                return existing(db, filename, duplicate)
            archive.install_object(directory, digest)
            cursor = db.execute('''
                INSERT INTO photos(digest,source_name,title,width,height,storage_bytes,captured,latitude,longitude,location_suggestion,position)
                VALUES(?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM photos))
            ''', (digest, filename, Path(filename).stem[:150] or '未命名照片', *data))
            db.execute('INSERT INTO imports(source_name,outcome,detail,photo_id) VALUES (?,?,?,?)',
                       (filename, 'success', '已导入私密照片', cursor.lastrowid))
            return {'outcome': 'success', 'message': '已导入私密照片', 'id': cursor.lastrowid}


def existing(db, filename, duplicate):
    message = '照片已在回收站，可前往恢复。' if duplicate['deleted_at'] else '同一张照片已存在。'
    db.execute('INSERT INTO imports(source_name,outcome,detail,photo_id) VALUES (?,?,?,?)',
               (filename, 'duplicate', message, duplicate['id']))
    return {'outcome': 'duplicate', 'message': message, 'id': duplicate['id']}


def log_failure(archive, filename, message):
    with archive.session() as db:
        db.execute('INSERT INTO imports(source_name,outcome,detail) VALUES (?,?,?)', (filename, 'failure', message))
