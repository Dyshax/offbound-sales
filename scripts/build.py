"""Construit et vérifie le ZIP de l’extension autonome."""
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "extension"


def build():
    paths = (ROOT / "scripts" / "fichiers.txt").read_text(encoding="utf-8").splitlines()
    files = {}
    for name in paths:
        path = SOURCE / name
        if not re.fullmatch(r"(?:fonts/)?[A-Za-z0-9_-]+\.(?:js|json|css|html|md|png|svg|webp|woff2|txt)", name):
            raise ValueError(f"Chemin de distribution interdit — {name}")
        if path.resolve() != path or name in files:
            raise ValueError(f"Lien ou doublon — {name}")
        files[name] = path.read_bytes()
    manifest = json.loads(files["manifest.json"])
    version = manifest["version"]
    if manifest["name"] != "Offbound Sales" or not re.fullmatch(r"\d+(?:\.\d+){1,3}", version):
        raise ValueError("Nom ou version invalide")
    if json.loads(files["studio.json"]) != {"origin": None} or json.loads(files["chatgpt-client.json"]) != {"clientId": ""}:
        raise ValueError("Vérifie la configuration avant de distribuer la version autonome.")
    required = {"panel.html", "prompt-r1.md", "method.json", manifest["background"]["service_worker"],
                *manifest["icons"].values(), *manifest["action"]["default_icon"].values()}
    if required - files.keys():
        raise ValueError(f"Fichiers manquants — {required - files.keys()}")
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    target = dist / f"Offbound-Sales-{version}.zip"
    with TemporaryDirectory(dir=dist) as temp:
        stage = Path(temp) / target.name
        with ZipFile(stage, "w") as archive:
            for name, data in sorted(files.items()):
                archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED, compresslevel=9)
        with ZipFile(stage) as archive:
            if archive.testzip() or {n: archive.read(n) for n in archive.namelist()} != files:
                raise ValueError("Le ZIP ne correspond pas aux sources.")
        stage.replace(target)
    print(f"{target.name} - {len(files)} fichiers")
    return target


if __name__ == "__main__":
    build()
