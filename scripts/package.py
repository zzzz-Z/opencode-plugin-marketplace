"""Build the Desktop ZIP from the reviewed runtime list, without scanning the working tree."""

import hashlib
from io import BytesIO
import json
from pathlib import Path
import zipfile


ROOT = Path(__file__).resolve().parents[1]


def build():
    package = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))
    paths = [p for p in package['files'] if p.startswith('src/')]
    if 'src/init.ts' not in paths or len(set(paths)) != len(paths):
        raise ValueError('Missing entry point or duplicate source files')
    for path in paths:
        rel = Path(path)
        if not path.endswith('.ts') or '..' in rel.parts or '\\' in path or rel.as_posix() != path:
            raise ValueError(f'Invalid source path: {path}')

    out = ROOT / 'dist'
    out.mkdir(exist_ok=True)
    target = out / 'marketplace.zip'
    # Finish validation and compression before touching a previously verified ZIP.
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        for path in sorted(['plugin.toml', 'LICENSE', *paths]):
            source = ROOT / path
            if source.resolve(strict=True) != source or not source.is_file():
                raise ValueError(f'Expected a regular file: {path}')
            entry = zipfile.ZipInfo(f'marketplace/{path}')
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, source.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
    payload = buffer.getvalue()
    digest = hashlib.sha256(payload).hexdigest()
    target.write_bytes(payload)
    (out / 'marketplace.zip.sha256').write_bytes(f'{digest}  {target.name}\n'.encode('ascii'))
    print(f"{package['name']} v{package['version']} → dist/{target.name} ({digest})")


if __name__ == '__main__':
    build()
