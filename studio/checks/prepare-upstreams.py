#!/usr/bin/env python3
"""Restore pinned private development inputs without network or remote credentials.

Only use repositories and an offline template snapshot you are authorized to use.
From the project root (Python >=3.9 and Git):
  python3 studio/checks/prepare-upstreams.py --workspace /path/to/working-copy
  python3 studio/checks/prepare-upstreams.py --fari /path/to/fari-git \
      --toonflow /path/to/toonflow-git --remix /path/to/verified-remix
  python3 studio/checks/prepare-upstreams.py --check

The first form prefers .local/sources/{fari,toonflow} when present, so iCloud
placeholders in the original working tree need not be read. Otherwise the
verified workspace trees are copied. Neither form imports .git, build caches,
accounts, local databases, QA samples or the upstream Go binary. The remix
directory must contain the selected inputs catalog.json and media/;
unrelated sibling folders, including QA databases, are never copied.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
FARI = "b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692"
TOONFLOW = "2112d7cd65374d11ce67f64790705618c261f597"
# SHA-256 of sorted, NUL-separated path/mode/blob records, including licenses.
TREES = {
    "studio/fari": (7095, "abceeed8d8d4b7083f05268cec6ee724e760dee058be8a086d97a006dc34558d"),
    "studio/toonflow": (2923, "5f59d8c8960b7c781668ce2266c8c77e4538cc6ff3314574d805d135eb129262"),
    "public/fari": (685, "9dc497d7140b08024bdbe9b8fdbebe18bb3bd38b11623668d12396175dcbadd9"),
}
REMIX = "27ef67bf500a96a2f1ac0963a92b78a59d786ffae2f5ea4fc76c27e4aa5de6ce"
WEB = "services/web/public/fari/"
LINK_NAMES = (
    "advent", "demos", "design", "gallery", "hero-poster.webp", "logo-symbol.png",
    "opuscar", "production-templates", "skill-demos", "templates", "thumbs",
    "studio/skills", "studio/mode-canvas.webp", "studio/mode-chat.webp",
    "studio/mode-quick.webp", "studio/launch-intent.html", "studio/launch-intent.js",
)
LINKS = {"studio/fari/" + WEB + name: "public/fari/" + name for name in LINK_NAMES}
BINARY = "services/gateway/bin/gateway"
SLOTS = [*TREES, ".local/remix/catalog.json", ".local/remix/media"]


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def blob(raw):
    return hashlib.sha1(b"blob %d\0" % len(raw) + raw).hexdigest()


def digest(rows):
    return hashlib.sha256("".join(name + "\0" + rows[name] + "\n"
                                  for name in sorted(rows)).encode()).hexdigest()


def check_trees(rows, parts):
    for part in parts:
        selected = {name: value for name, value in rows.items() if name.startswith(part + "/")}
        require((len(selected), digest(selected)) == TREES[part],
                f"{part}: version, files or executable modes differ (expected {TREES[part][0]}, saw {len(selected)})")


def selected(name):
    if name == BINARY or name.endswith((".mp4", ".mp3", ".webm", ".wav", ".m4a")):
        return None
    if name.startswith(WEB):
        item = name[len(WEB):]
        if any(item == d or item.startswith(d + "/") for d in LINK_NAMES):
            return "public/fari/" + item
    if (name.startswith((WEB, "services/web/toonflow/", "services/web/src/",
                         "services/admin/", "services/gateway/", "packages/"))
            or name in ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
                        "services/web/package.json", "services/web/tailwind.config.ts",
                        "services/web/tsconfig.json")):
        return "studio/fari/" + name
    return None


def emit(folder, name, raw, executable=False):
    if folder is None:
        return
    dst = folder / name
    dst.parent.mkdir(parents=True, exist_ok=True)
    with dst.open("xb") as handle:
        handle.write(raw)
    dst.chmod(0o755 if executable else 0o644)


def from_git(repository, revision, folder):
    require(repository.is_dir(), f"Missing local Git repository: {repository}")
    if sys.platform == "darwin":
        gitdir = repository / ".git" if (repository / ".git").is_dir() else repository
        packs = list((gitdir / "objects/pack").glob("*.pack"))
        check = [gitdir / "HEAD", gitdir / "config"]
        if packs:
            largest = max(packs, key=lambda p: p.lstat().st_size)
            check.extend((largest, largest.with_suffix(".idx")))
        for path in check:
            if path.exists() and path.lstat().st_flags & 0x40000000:
                raise ValueError(f"Git input is an iCloud placeholder: {path}; restore it locally or supply a complete offline copy")
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_ALLOW_PROTOCOL="", GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1",
               GIT_TERMINAL_PROMPT="0", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    git = ["git", "-C", str(repository), "-c", "protocol.allow=never", "-c", "core.fsmonitor=false"]
    result = subprocess.run(git + ["ls-tree", "-r", "-z", revision], env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
    require(result.returncode == 0, f"Missing pinned Git tree {revision} in {repository}")
    rows = {}
    for line in result.stdout.split(b"\0"):
        if not line:
            continue
        meta, name = line.decode().split("\t", 1)
        mode, kind, oid = meta.split()
        target = selected(name) if revision == FARI else "studio/toonflow/" + name
        if target is None:
            continue
        require(kind == "blob" and mode in ("100644", "100755")
                and ".." not in Path(target).parts and target not in rows, "Unexpected upstream entry")
        rows[target] = mode + " " + oid
    check_trees(rows, ["studio/fari", "public/fari"] if revision == FARI else ["studio/toonflow"])
    # One request at a time prevents either pipe from filling on large packs.
    with subprocess.Popen(git + ["cat-file", "--batch"], env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as p:
        for name, meta in rows.items():
            mode, oid = meta.split()
            p.stdin.write(oid.encode() + b"\n")
            p.stdin.flush()
            header = p.stdout.readline().split()
            require(len(header) == 3 and header[0].decode() == oid and header[1] == b"blob",
                    f"Missing local blob for {name}; supply a complete authorized offline repository")
            size = int(header[2])
            require(0 <= size <= 16 * 1024 * 1024, f"Unexpected blob size for {name}")
            raw = p.stdout.read(size)
            require(p.stdout.read(1) == b"\n" and blob(raw) == oid, f"Wrong object: {name}")
            emit(folder, name, raw, mode == "100755")
        p.stdin.close()
        require(p.wait() == 0, "Failed to read local Git objects")


def read_local(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_size <= 16 * 1024 * 1024,
            f"Expected ordinary source file: {path}")
    if sys.platform == "darwin":
        require(not info.st_flags & 0x40000000, f"Local placeholder {path}; restore the file or use local Git repositories")
    return path.read_bytes(), bool(info.st_mode & 0o111)


def workspace(source, folder):
    rows = {}
    for part in TREES:
        tree = source / part
        require(tree.is_dir() and not tree.is_symlink(), f"Missing source directory {tree}")
        for path in tree.rglob("*"):
            name = path.relative_to(source).as_posix()
            if name in LINKS or name == "studio/fari/" + BINARY:
                continue
            require(not path.is_symlink(), f"Unexpected link: {name}")
            if path.is_dir():
                continue
            data, executable = read_local(path)
            rows[name] = ("100755 " if executable else "100644 ") + blob(data)
            emit(folder, name, data, executable)
    check_trees(rows, TREES)
    if folder is None:
        for name, target in LINKS.items():
            path = source / name
            require(path.is_symlink() and os.readlink(path) == os.path.relpath(source / target, path.parent)
                    and path.exists(), f"Missing or incorrect local link {name}")


def remix(source, folder):
    media = source / "media"
    require(media.is_dir() and not media.is_symlink() and (source / "catalog.json").is_file(),
            f"Missing verified offline template snapshot (catalog.json + media/): {source}")
    rows = {}
    for path in [source / "catalog.json", *media.iterdir()]:
        if path.parent == media:
            require(re.fullmatch(r"[a-z0-9-]+\.(?:webp|jpg|mp4)", path.name),
                    f"Unexpected template media name: {path.name}")
        data, _ = read_local(path)
        if path.suffix == ".mp4":
            require(b"vide" in data and b"soun" not in data, "Expected a silent grid preview")
        name = ".local/remix/" + path.relative_to(source).as_posix()
        rows[name] = blob(data)
        emit(folder, name, data)
    require(len(rows) == 607 and digest(rows) == REMIX, "Expected verified 161-template snapshot and 606 media files")


def prepare(args):
    root = args.dest.resolve()
    if args.check:
        remix(root / ".local/remix", None)
        workspace(root, None)
        return
    if args.workspace:
        source = args.workspace.resolve()
        git = source / ".local/sources"
        fari, toon = git / "fari", git / "toonflow"
        snapshot = source / ".local/remix"
    else:
        fari, toon, snapshot = args.fari, args.toonflow, args.remix
    for part in SLOTS:
        path = root / part
        require(not path.exists() and not path.is_symlink() and path.parent.resolve() == path.parent,
                f"Refusing to overwrite or follow existing dependency location {path}; use --check or a clean copy")
    temp = root / ".local"
    temp.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=temp, prefix="upstreams-") as staging:
        folder = Path(staging)
        remix(snapshot, folder)
        if args.workspace and not (fari.is_dir() and toon.is_dir()):
            workspace(source, folder)
        else:
            from_git(fari, FARI, folder)
            from_git(toon, TOONFLOW, folder)
        for name, target in LINKS.items():
            path = folder / name
            path.parent.mkdir(parents=True, exist_ok=True)
            require((folder / target).exists(), f"Missing link target: {target}")
            path.symlink_to(os.path.relpath(folder / target, path.parent))
        for part in SLOTS:
            path = root / part
            path.parent.mkdir(parents=True, exist_ok=True)
            (folder / part).rename(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dest", type=Path, default=ROOT)
    parser.add_argument("--check", action="store_true")
    for flag in ("workspace", "fari", "toonflow", "remix"):
        parser.add_argument("--" + flag, type=Path)
    args = parser.parse_args()
    repos = [args.fari, args.toonflow, args.remix]
    if ((args.check and (args.workspace or any(repos))) or (args.workspace and any(repos))
            or (not args.check and not args.workspace and not all(repos))):
        parser.error("Choose --check, --workspace PATH, or --fari REPO --toonflow REPO --remix DIR")
    try:
        prepare(args)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"Offline preparation failed: {exc}\n")
    print("Verified 10,703 pinned upstream files, 17 local links and 161 templates (606 media).")


if __name__ == "__main__":
    main()
