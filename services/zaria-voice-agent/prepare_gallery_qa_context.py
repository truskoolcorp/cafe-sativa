"""Create an allowlisted, credential-free Gallery Cloud build context.

This is a local packaging operation only. No Docker build, upload, provider
configuration, room creation, deployment or activation is performed.
"""
from hashlib import sha256
import json
from pathlib import Path
import sys

SOURCES = {
    "gallery-worker.Dockerfile": "Dockerfile",
    "requirements-gallery-qa.txt": "requirements-gallery-qa.txt",
    "gallery_worker.py": "gallery_worker.py",
    "gallery_event_runner.py": "gallery_event_runner.py",
    "gallery_bridge_client.py": "gallery_bridge_client.py",
    "shared_gallery_audio.py": "shared_gallery_audio.py",
    "core.py": "core.py",
    "dialogue.py": "dialogue.py",
}


def prepare(source, destination):
    """Refuse existing output and non-regular input; copy only known files."""
    source, destination = Path(source), Path(destination)
    if destination.exists() or destination.is_symlink():
        raise ValueError("Gallery context already exists")
    if source.is_symlink() or not source.is_dir():
        raise ValueError("Invalid Gallery source directory")
    # Validate the complete input before creating a destination. Contents
    # are only checked-in source; never walk the repo, copy .env or expand globs.
    payloads = {}
    for name, target in SOURCES.items():
        path = source / name
        if path.is_symlink() or not path.is_file():
            raise ValueError("Gallery source missing or not a regular file")
        content = path.read_bytes()
        if not 0 < len(content) <= 1_000_000:
            raise ValueError("Gallery source size invalid")
        payloads[target] = content
    manifest = {name: sha256(body).hexdigest() for name, body in sorted(payloads.items())}
    payloads["source-manifest.json"] = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    # Defense in depth if another file is later placed in the staging directory.
    payloads[".dockerignore"] = ("**\n!.dockerignore\n" + "".join(
        f"!{name}\n" for name in sorted(payloads))).encode()
    # mkdir is exclusive. A previous build may not be overwritten or reused.
    destination.mkdir(mode=0o700, parents=False, exist_ok=False)
    for name, body in payloads.items():
        with (destination / name).open("xb") as f:
            f.write(body)
    return manifest


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        raise SystemExit("Usage: python prepare_gallery_qa_context.py NEW_DIRECTORY")
    try:
        manifest = prepare(Path(__file__).resolve().parent, Path(args[0]))
    except (ValueError, OSError):
        raise SystemExit("Gallery context held; use a new destination and complete committed sources") from None
    print("Prepared Gallery-only context with", len(manifest), "hashed source files; not deployed.")


if __name__ == "__main__":
    main()
