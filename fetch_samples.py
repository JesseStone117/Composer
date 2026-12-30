"""Download only the selected notes. Existing samples must match the manifest."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import sys
from urllib.parse import quote
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent

def verify(item):
    relative, (repo, revision, path, expected) = item
    target = ROOT / relative
    if not target.resolve().is_relative_to(ROOT):
        raise ValueError(relative)
    if target.exists():
        data = target.read_bytes()
    else:
        if "--offline" in sys.argv:
            raise FileNotFoundError(relative)
        if repo == 'OpenAIR':
            if not path.startswith('https://webfiles.york.ac.uk/OPENAIR/IRs/'):
                raise ValueError(path)
            url = path
        else:
            url = f"https://raw.githubusercontent.com/{repo}/{revision}/{quote(path)}"
        with urlopen(url, timeout=90) as response:
            data = response.read()
    if sha256(data).hexdigest() != expected:
        raise ValueError(f"Unexpected audio content in {relative}")
    if not target.exists():
        target.parent.mkdir(exist_ok=True)
        target.write_bytes(data)

if __name__ == "__main__":
    samples = json.loads((ROOT / "samples.json").read_text())
    if '--hall' in sys.argv or '--studio' in sys.argv:
        samples.update(json.loads((ROOT / 'players' / 'manifest.json').read_text()))
    if '--studio' in sys.argv:
        samples.update(json.loads((ROOT / 'players' / 'studio.json').read_text()))
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(verify, samples.items()))
    print(f"Verified {len(samples)} samples.")
