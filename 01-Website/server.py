"""路过世界本机站点入口。稳定站和开发预览分别使用 8765 和 8766。"""

import argparse
import fcntl
import hashlib
import json
import os
import signal
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

PROJECT = Path(__file__).resolve().parent
HTTP = build_opener(ProxyHandler({}))


def site_pid(address, identity):
    try:
        with HTTP.open(address + '/health', timeout=1) as response:
            status = json.load(response)
        if status.get('site') == identity and isinstance(status.get('pid'), int):
            return status['pid']
    except (URLError, TimeoutError, ValueError, OSError, AttributeError):
        pass
    return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['serve', 'status', 'stop'], nargs='?', default='serve')
    parser.add_argument('--preview', action='store_true')
    parser.add_argument('--data-dir', type=Path)
    args = parser.parse_args()
    port = 8766 if args.preview else 8765
    address = f'http://127.0.0.1:{port}'
    environment = 'development-stage-3' if args.preview else 'archive'
    data = args.data_dir or PROJECT.parent / '05-Archive-Data' / environment
    identity = hashlib.sha256(os.fsencode(PROJECT) + str(port).encode()).hexdigest()[:24]
    if args.command == 'serve':
        from archive.http import LocalServer
        from archive.store import Archive
        from archive.seed import load_samples

        data.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (data / '.server-lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with LocalServer(port, Archive(data, allow_samples=args.preview), PROJECT, identity) as server:
                if args.preview:
                    load_samples(server.archive, PROJECT)
                print(f'路过世界 {address}/ · 管理后台 {address}/admin/', flush=True)
                server.serve_forever()
        return 0
    pid = site_pid(address, identity)
    if args.command == 'status':
        return 0 if pid else 1
    if pid:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    print('已停止路过世界。' if pid else '这个版本目前没有运行。')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
