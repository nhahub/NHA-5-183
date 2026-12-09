import torch
from torch import nn
from .paths import CV_ROOT
from .common import file_hash as digest, read_json as read
import os
import hashlib
import io
import json
import sys
import warnings
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter, ImageOps, UnidentifiedImageError

ROOT = CV_ROOT

def save(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf8"
    )

def decode(data):
    if not data or len(data) > 10 * 1024 * 1024:
        raise ValueError("Image must contain 1 byte to 10 MiB")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as im:
                if (
                    im.format not in {"JPEG", "PNG", "WEBP"}
                    or getattr(im, "n_frames", 1) != 1
                ):
                    raise ValueError("Use a single JPEG, PNG or WebP image")
                if min(im.size) < 32 or im.width * im.height > 20000000:
                    raise ValueError("Invalid image dimensions")
                im.load()
                im = ImageOps.exif_transpose(im).convert("RGBA")
                return Image.alpha_composite(
                    Image.new("RGBA", im.size, "white"), im
                ).convert("RGB")
    except (
        OSError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as e:
        raise ValueError("Invalid image") from e

def pixel_hash(im):
    return hashlib.sha256(str(im.size).encode() + im.tobytes()).hexdigest()

def inside(root, relative):
    p = (Path(root) / relative).resolve()
    if not p.is_relative_to(Path(root).resolve()):
        raise ValueError("Path outside bundle")
    return p

def make_version(config):
    version_fields = {}
    for key, value in config.items():
        if key != "model_version":
            version_fields[key] = value
    settings_text = json.dumps(version_fields, sort_keys=True)
    short_hash = hashlib.sha256(settings_text.encode()).hexdigest()[:12]
    return "dinov2-collection-" + short_hash

def load_collection(root=ROOT):
    collection = {}
    collection["root"] = Path(root)
    collection["config"] = read(collection["root"] / "model/config.json")
    if collection["config"]["model_version"] != make_version(collection["config"]):
        raise ValueError("Invalid model version")
    required = {
        "model/embeddings.npy",
        "model/references.json",
        "model/catalog.json",
        "assets/dinov2_vits14_pretrain.pth",
    }
    if not required.issubset(collection["config"].get("checksums", {})):
        raise ValueError("Missing model checksums")
    for name, expected in collection["config"]["checksums"].items():
        if name.startswith(("assets/", "vendor/")):
            continue
        if digest(inside(collection["root"], name)) != expected:
            raise ValueError("Bundle checksum mismatch: " + name)
    records = read(collection["root"] / "model/catalog.json")
    collection["catalog"] = {}
    for record in records:
        collection["catalog"][record["id"]] = record
    if len(records) != len(collection["catalog"]):
        raise ValueError("Duplicate artifact ID in the catalog")
    collection["rows"] = read(collection["root"] / "model/references.json")
    collection["embeddings"] = np.load(
        collection["root"] / "model/embeddings.npy", allow_pickle=False
    )
    if (
        collection["embeddings"].shape != (len(collection["rows"]), 384)
        or not np.isfinite(collection["embeddings"]).all()
    ):
        raise ValueError("Invalid embeddings")
    for reference in collection["rows"]:
        if reference["artifact_id"] not in collection["catalog"]:
            raise ValueError("Missing object information")
    collection["exact_images"] = {}
    for row in collection["rows"]:
        previous = collection["exact_images"].setdefault(
            row["sha256"], row["artifact_id"]
        )
        if previous != row["artifact_id"]:
            raise ValueError("One reference image belongs to two different objects")
    collection["excluded_image_hashes"] = set()
    exclusion_file = "dataset/manifests/excluded_references.json"
    if exclusion_file in collection["config"]["checksums"]:
        excluded = read(collection["root"] / exclusion_file)
        collection["excluded_image_hashes"] = {row["sha256"] for row in excluded["references"]}
    collection["encoder"] = None
    return collection

import csv
import html
import shutil
import time
from collections import Counter, defaultdict
from datetime import datetime
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MIN_FREE_GB = 15
DOWNLOAD_TIMEOUT = 30
MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024

def clean(value):
    return ' '.join(str(value or '').split())

def fix_url(url):
    if not url:
        return url
    try:
        parts = urlsplit(url)
        return urlunsplit(parts._replace(path=quote(parts.path, safe="/%:@"), query=quote(parts.query, safe='=&%')))
    except Exception:
        return url

def read_json_list(value):
    try:
        value = json.loads(value or '[]')
        return value if isinstance(value, list) else []
    except json.JSONDecodeError:
        return []

def read_json_dict(value):
    try:
        value = json.loads(value or '{}')
        return value if isinstance(value, dict) else {}
    except json.JSONDecodeError:
        return {}

def image_url_from_row(row):
    url = clean(row.get('primary_image_url'))
    if url.startswith('https://'):
        return fix_url(url)
    for url in str(row.get('image_urls') or '').split(' | '):
        url = clean(url)
        if url.startswith('https://'):
            return fix_url(url)
    for image in read_json_list(row.get('images')):
        url = clean(image.get('url'))
        if url.startswith('https://'):
            return fix_url(url)
    return ''

def catalog_image_url(url):
    parts = urlsplit(url)
    domains = {"globalegyptianmuseum.org", "images.metmuseum.org", "archive.org",
               "raw.githubusercontent.com", "openaccess-cdn.clevelandart.org",
               "thumb.wikimedia.org", "upload.wikimedia.org"}
    host = parts.hostname or ""
    if (parts.scheme != "https" or parts.username is not None or parts.password is not None
            or parts.port not in {None, 443}
            or not any(host == domain or host.endswith("." + domain) for domain in domains)):
        raise ValueError("Image URL is outside the approved catalog sources.")
    return fix_url(url)


class CatalogRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, catalog_image_url(newurl))


def download_bytes(url):
    url = catalog_image_url(url)
    request = Request(url, headers={'User-Agent': 'MuseAI-CV-Dataset-Builder/1.0'})
    with build_opener(CatalogRedirect()).open(request, timeout=DOWNLOAD_TIMEOUT) as response:
        length = response.headers.get('Content-Length')
        if length and int(length) > MAX_DOWNLOAD_BYTES:
            raise ValueError('Source image is larger than the allowed download size')
        content = response.read(MAX_DOWNLOAD_BYTES + 1)
    if len(content) > MAX_DOWNLOAD_BYTES:
        raise ValueError('Source image is larger than the allowed download size')
    return content

def save_as_reference_jpeg(source_bytes, destination):
    with Image.open(io.BytesIO(source_bytes)) as image:
        if image.width * image.height > 20_000_000 or getattr(image, "n_frames", 1) != 1:
            raise ValueError("Unsupported reference image dimensions or frame count")
        image.load()
        image = ImageOps.exif_transpose(image).convert('RGBA')
        image = Image.alpha_composite(Image.new('RGBA', image.size, 'white'), image).convert('RGB')
    if min(image.size) < 32:
        raise ValueError('Image is too small')
    image.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
    destination.parent.mkdir(parents=True, exist_ok=True)
    for quality in (92, 88, 84, 80, 76, 72):
        stream = io.BytesIO()
        image.save(stream, format='JPEG', quality=quality, optimize=True)
        if stream.tell() <= 9 * 1024 * 1024:
            destination.write_bytes(stream.getvalue())
            return destination.read_bytes()
    raise ValueError('Normalized image is still too large')

def main_row_priority(row):
    is_alias = clean(row.get("id")) != clean(row.get("canonical_id"))
    missing_description = not bool(clean(row.get("description")))
    missing_image = not bool(image_url_from_row(row))
    return (is_alias, missing_description, missing_image)

def select_main_row(rows):
    return sorted(rows, key=main_row_priority)[0]

def make_catalog_record(artifact_id, rows):
    row = select_main_row(rows)
    legacy_ids = set()
    source_ids = {}
    for item in rows:
        old_id = clean(item.get("id"))
        if old_id and old_id != artifact_id:
            legacy_ids.add(old_id)
        source_ids.update(read_json_dict(item.get("source_ids")))
    record = {"id": artifact_id}
    for field in ["name", "civilization", "category", "period", "dynasty", "date",
                  "material", "description", "objectNumber", "sourceUrl", "license"]:
        record[field] = clean(row.get(field))
    record["source"] = clean(row.get("museum")) or clean(row.get("source"))
    record["images"] = read_json_list(row.get("images"))
    record["source_ids"] = source_ids
    record["legacy_ids"] = sorted(legacy_ids)
    record["has_visual_reference"] = False
    record["visual_reference_count"] = 0
    return record

def build_simple_gallery(records):
    cards = []
    for record in sorted(records, key=lambda item: (item['name'].casefold(), item['id'])):
        search_text = ' '.join([record['id'], record['name'], record['category'], record['period'], record['material']])
        source_link = ''
        if record['sourceUrl'].startswith(('http://', 'https://')):
            source_link = '<p><a target="_blank" rel="noopener noreferrer" href="' + html.escape(record['sourceUrl'], quote=True) + '">Open museum source</a></p>'
        cards.append('<article class="card" data-search="' + html.escape(search_text, quote=True) + '"><p class="id">' + html.escape(record['id']) + '</p><h2>' + html.escape(record['name'] or 'Untitled object') + '</h2><p>' + html.escape(record['category']) + '</p><p>' + html.escape(record['period']) + '</p>' + source_link + '</article>')
    return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>Explore Museum</title>\n<style>\nbody{font:16px/1.5 Arial,sans-serif;margin:0;background:#f4f1e9;color:#24231e}\nmain{max-width:1200px;margin:auto;padding:28px}\ninput{width:100%;padding:12px;font:inherit;box-sizing:border-box}\n.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-top:20px}\n.card{background:#fff;padding:18px;border-radius:10px;border:1px solid #ddd5c8}\n.id{font-size:12px;color:#665d4c;overflow-wrap:anywhere}\nh2{font-size:18px;margin:8px 0}\na{color:#664d1c}\n</style>\n</head>\n<body>\n<main>\n<a href=\'museai-result-link.html\'>Back to your result</a>\n<h1>Explore Museum</h1>\n<input id="search" placeholder="Search name, ID, period or material">\n<section class="grid" id="cards">' + ''.join(cards) + '</section>\n</main>\n<script>\nconst input = document.getElementById("search");\nconst cards = [...document.querySelectorAll(".card")];\ninput.addEventListener("input", () => {\n  const words = input.value.toLowerCase().trim().split(/\\s+/).filter(Boolean);\n  cards.forEach(card => {\n    const text = card.dataset.search.toLowerCase();\n    card.hidden = !words.every(word => text.includes(word));\n  });\n});\n</script>\n</body>\n</html>'

def image_jobs(groups):
    for artifact_id, records in sorted(groups.items()):
        seen = set()
        for record in records:
            urls = [record.get("primary_image_url", "")]
            urls += str(record.get("image_urls", "")).split(" | ")
            urls += [item.get("url", "") for item in read_json_list(record.get("images"))]
            for url in urls:
                url = fix_url(clean(url))
                if url.startswith(("http://", "https://")) and url not in seen:
                    seen.add(url)
                    yield artifact_id, record, url

def read_update_catalog(root, csv_path):
    with csv_path.open(encoding="utf-8-sig", newline="") as file:
        csv_rows = list(csv.DictReader(file))
    groups = defaultdict(list)
    for row in csv_rows:
        artifact_id = clean(row.get("canonical_id")) or clean(row.get("id"))
        if artifact_id:
            groups[artifact_id].append(row)
    if not groups:
        raise ValueError("No usable canonical_id or id was found in the CSV")

    all_records = {}
    id_mapping = read(root / "dataset/id_mapping.json")
    for artifact_id, rows in groups.items():
        all_records[artifact_id] = make_catalog_record(artifact_id, rows)
        for row in rows:
            aliases = [clean(row.get("id"))] + read_json_list(row.get("legacy_ids"))
            for alias in aliases:
                if alias and alias != artifact_id:
                    id_mapping[alias] = artifact_id
    print("CSV rows:", len(csv_rows))
    print("Unique artifact IDs:", len(all_records))
    return groups, all_records, id_mapping

def find_cached_images(csv_path, root=None):
    csv_path = Path(csv_path).resolve()
    root = Path(root).resolve() if root is not None else csv_path.parent.parent / "CV"
    cached_sources = {}
    manifest = csv_path.parent / "manifests/pending_new_references.json"
    data_folder = csv_path.parent
    bundled_manifest = root / "dataset/manifests/import_cache.json"
    if bundled_manifest.is_file() and csv_path in {
        (root.parent / "RAG/Dataset.csv").resolve(),
        (root.parent / "Dataset/Pharaonic_Artifacts_Raw.csv").resolve(),
    }:
        data_folder = root / "dataset"
        manifest = bundled_manifest
    if manifest.is_file():
        for row in read(manifest):
            key = (row["artifact_id"], fix_url(row.get("url", "")))
            cached_sources[key] = inside(data_folder, "manifests/" + row["image"])
    return cached_sources

def is_placeholder_url(url):
    from urllib.parse import unquote, urlsplit
    filename = unquote(urlsplit(str(url)).path).rsplit("/", 1)[-1].lower()
    return filename in {"images-restricted.jpg", "image-unavailable.jpg", "no-image.jpg", "no_image.jpg"}


def prepare_reference(root, artifact_id, row, image_url, cached_path):
    if is_placeholder_url(image_url):
        raise ValueError("The source URL is a placeholder, not an artifact photograph.")
    image_id = hashlib.sha256((artifact_id + "|" + image_url).encode("utf-8")).hexdigest()[:16]
    image_file = root / "dataset/images/expanded" / (image_id + ".jpg")
    if not image_file.is_file() and cached_path and cached_path.is_file():
        image_file.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(cached_path, image_file)
    if image_file.is_file():
        content = image_file.read_bytes()
        decode(content)
    else:
        content = save_as_reference_jpeg(download_bytes(image_url), image_file)
    return {
        "artifact_id": artifact_id, "image_id": image_id,
        "image": "../images/expanded/" + image_id + ".jpg",
        "sha256": hashlib.sha256(content).hexdigest(), "url": image_url,
        "source_url": clean(row.get("sourceUrl")), "license": clean(row.get("license")),
        "creator": "", "provider": clean(row.get("museum")) or clean(row.get("source")),
        "capture_group": "csv-source:" + artifact_id, "split": "reference",
        "review_status": "source_url_linked",
        "identity_evidence": "Image URL came from the catalog row. It has not received separate manual visual review."
    }

def collect_update_references(root, csv_path, groups, collection, max_new_images):
    existing_keys = set()
    existing_hashes = set()
    for row in collection["rows"]:
        existing_keys.add((row["artifact_id"], clean(row.get("url"))))
        existing_hashes.add(row["sha256"])
    pending_path = root / "dataset/manifests/pending_new_references.json"
    pending = read(pending_path) if pending_path.is_file() else []
    if not isinstance(pending, list):
        pending = []
    pending_keys = set()
    for row in pending:
        pending_keys.add((row["artifact_id"], clean(row.get("url"))))
        existing_hashes.add(row["sha256"])
    cached_sources = find_cached_images(csv_path, root)
    added = 0
    failures = []
    for artifact_id, row, image_url in image_jobs(groups):
        key = (artifact_id, image_url)
        if key in existing_keys or key in pending_keys:
            continue
        if max_new_images is not None and added >= max_new_images:
            break
        try:
            reference = prepare_reference(root, artifact_id, row, image_url, cached_sources.get(key))
            if reference["sha256"] in existing_hashes:
                continue
            pending.append(reference)
            pending_keys.add(key)
            existing_hashes.add(reference["sha256"])
            added += 1
            if added % 10 == 0:
                save(pending_path, pending)
                print("Added:", added, flush=True)
            time.sleep(0.2)
        except (HTTPError, URLError, OSError, ValueError) as error:
            failures.append({"artifact_id": artifact_id, "url": image_url, "error": str(error)})
    save(pending_path, pending)
    print("New reference images in this run:", added)
    print("Failed images in this run:", len(failures))
    return pending, failures, existing_keys

def validate_new_references(root, old_references, pending, existing_keys, failures):
    hash_owners = {}
    for row in old_references:
        hash_owners[row["sha256"]] = row["artifact_id"]
    new_references = []
    for row in pending:
        if row.get("split") != "reference":
            failures.append({"artifact_id": row.get("artifact_id"), "url": row.get("url", ""), "error": "Held-out image excluded"})
            continue
        if is_placeholder_url(row.get("url", "")):
            failures.append({"artifact_id": row["artifact_id"], "url": row.get("url", ""), "error": "Placeholder image excluded"})
            continue
        if (row["artifact_id"], clean(row.get("url"))) in existing_keys:
            continue
        owner = hash_owners.get(row["sha256"])
        if owner is not None:
            if owner != row["artifact_id"]:
                failures.append({"artifact_id": row["artifact_id"], "url": row.get("url", ""),
                                 "error": "Same image bytes already belong to " + owner})
            continue
        path = inside(root / "dataset", "manifests/" + row["image"])
        if not path.is_file() or digest(path) != row["sha256"]:
            raise ValueError("Missing or changed pending reference: " + str(path))
        hash_owners[row["sha256"]] = row["artifact_id"]
        new_references.append(row)
    return new_references

def add_reference_features(root, old_embeddings, new_references):
    if not new_references:
        return old_embeddings.copy()
    encoder = load_encoder(root)
    new_embeddings = []
    for start in range(0, len(new_references), 8):
        batch = new_references[start:start + 8]
        images = []
        for row in batch:
            path = inside(root / "dataset", "manifests/" + row["image"])
            images.append(decode(path.read_bytes()))
        new_embeddings.append(encode_images(encoder, images))
        print("Encoded", start + len(batch), "/", len(new_references), flush=True)
    return np.vstack([old_embeddings, np.vstack(new_embeddings)])

def prepare_updated_catalog(all_records, old_catalog, all_references):
    reference_counts = Counter()
    for row in all_references:
        reference_counts[row["artifact_id"]] += 1
    for artifact_id in reference_counts:
        if artifact_id not in all_records and artifact_id in old_catalog:
            all_records[artifact_id] = old_catalog[artifact_id]
    for record in all_records.values():
        count = reference_counts[record["id"]]
        record["has_visual_reference"] = count > 0
        record["visual_reference_count"] = count
    visual_catalog = []
    for artifact_id in sorted(reference_counts):
        if artifact_id not in all_records:
            raise ValueError("Some indexed images have no matching catalog record")
        visual_catalog.append(all_records[artifact_id])
    return visual_catalog

def save_updated_collection(ROOT, CSV_PATH, all_embeddings, all_references,
                            visual_catalog, all_records, id_mapping, pending_references, failed_downloads, update_note=None):
    backup_folder = ROOT / "model" / ("backup-" + datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    changed_files = ["model/embeddings.npy", "model/references.json", "model/catalog.json",
                     "model/config.json", "model/museum.html", "dataset/combined_catalog.json",
                     "dataset/open_catalog.json", "dataset/id_mapping.json", "dataset/merge_summary.json",
                     "dataset/manifests/open_reference.json", "dataset/manifests/failed_downloads.json"]
    for relative in changed_files:
        original_file = ROOT / relative
        if original_file.is_file():
            backup_file = backup_folder / relative
            backup_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(original_file, backup_file)

    try:
        np.save(ROOT / 'model/embeddings.npy', all_embeddings)
        save(ROOT / 'model/references.json', all_references)
        save(ROOT / 'dataset/manifests/open_reference.json', all_references)
        save(ROOT / 'model/catalog.json', visual_catalog)
        save(ROOT / 'dataset/combined_catalog.json', list(all_records.values()))
        save(ROOT / 'dataset/open_catalog.json', visual_catalog)
        save(ROOT / 'dataset/id_mapping.json', id_mapping)
        save(ROOT / 'dataset/merge_summary.json', {'source_csv': str(CSV_PATH), 'metadata_records': len(all_records), 'visual_identities': len(visual_catalog), 'reference_images': len(all_references), 'downloaded_reference_images': len(pending_references), 'failed_downloads_in_latest_run': len(failed_downloads), 'notes': update_note or 'New images were downloaded from image URLs in the CSV. Their catalog URL is recorded, but they were not manually visually reviewed.'})
        (ROOT / 'model/museum.html').write_text(build_simple_gallery(visual_catalog), encoding='utf-8')
        save(ROOT / 'dataset/manifests/failed_downloads.json', failed_downloads)
        config = read(ROOT / 'model/config.json')
        for relative_path in list(config['checksums']):
            path = ROOT / relative_path
            if path.is_file():
                config['checksums'][relative_path] = digest(path)
        if config.pop("metric_gallery", False):
            config.pop("acceptance_policy", None)
            for item in ("model/metric_gallery.npz", "model/metric_head.pt"):
                config["checksums"].pop(item, None)
        config['rejection_tuned'] = False
        config['runtime'] = 'DINOv2 local visual retrieval; CSV-expanded source-linked reference index'
        config.pop('validation_manifest_sha256', None)
        config.pop('reference_extension', None)
        config['model_version'] = make_version(config)
        save(ROOT / 'model/config.json', config)
        print('\nFinished.')
        print('Metadata records:', len(all_records))
        print('Objects with photos:', len(visual_catalog))
        print('Reference photos:', len(all_references))
        print('Model version:', config['model_version'])
        return

    except Exception:
        for relative in changed_files:
            backup_file = backup_folder / relative
            if backup_file.is_file():
                shutil.copy2(backup_file, ROOT / relative)
        raise

def update_dataset(root, csv_path, max_new_images=None):
    root = Path(root).resolve()
    csv_path = Path(csv_path)
    if not csv_path.is_file():
        raise FileNotFoundError("Dataset not found: " + str(csv_path))
    free_gb = shutil.disk_usage(root).free / 1024 ** 3
    if free_gb < MIN_FREE_GB:
        raise RuntimeError(f"Free at least {MIN_FREE_GB} GB before updating images.")

    groups, all_records, id_mapping = read_update_catalog(root, csv_path)
    collection = load_collection(root)
    pending, failures, existing_keys = collect_update_references(
        root, csv_path, groups, collection, max_new_images)
    new_references = validate_new_references(
        root, collection["rows"], pending, existing_keys, failures)
    all_embeddings = add_reference_features(root, collection["embeddings"], new_references)
    all_references = collection["rows"] + new_references
    visual_catalog = prepare_updated_catalog(all_records, collection["catalog"], all_references)
    if all_embeddings.shape != (len(all_references), 384):
        raise ValueError("Reference list and embeddings do not have matching sizes")

    save_updated_collection(root, csv_path, all_embeddings, all_references,
                            visual_catalog, all_records, id_mapping, pending, failures)
    return load_recognizer(root)

def apply_reviewed_references(root, reviewed_references, excluded_hashes=None):
    root = Path(root).resolve()
    collection = load_collection(root)
    excluded_hashes = set(excluded_hashes or [])
    if not excluded_hashes.issubset({row["sha256"] for row in collection["rows"]}):
        raise ValueError("An excluded image is not in the current index.")
    for row in reviewed_references:
        if row.get("split") != "reference":
            raise ValueError("Held-out images must not be added to the reference index.")
        if row.get("review_status") != "source_and_visual_reviewed":
            raise ValueError("Review the source identity and image before adding it.")
        if row.get("artifact_id") not in collection["catalog"]:
            raise ValueError("This operation only adds views of existing indexed objects.")
    retained = [index for index, row in enumerate(collection["rows"]) if row["sha256"] not in excluded_hashes]
    old_references = [collection["rows"][index] for index in retained]
    old_vectors = collection["embeddings"][retained]
    existing_keys = {(row["artifact_id"], clean(row.get("url"))) for row in old_references}
    failures = []
    new_references = validate_new_references(root, old_references, reviewed_references, existing_keys, failures)
    if failures:
        raise ValueError("Reference review failed: " + str(failures))
    references = old_references + new_references
    vectors = add_reference_features(root, old_vectors, new_references)
    records = {row["id"]: row for row in read(root / "dataset/combined_catalog.json")}
    catalog = prepare_updated_catalog(records, collection["catalog"], references)
    mapping = read(root / "dataset/id_mapping.json")
    previous_failures = read(root / "dataset/manifests/failed_downloads.json")
    note = "Existing authoritative IDs retained. Added source-verified, visually reviewed museum views; held-out evaluation images excluded. Excluded invalid reference images: " + str(len(excluded_hashes))
    save_updated_collection(root, root.parent / "RAG/Dataset.csv", vectors, references,
                            catalog, records, mapping, new_references, previous_failures,
                            update_note=note)
    return load_recognizer(root)
import re
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urlparse



class _PlainText(HTMLParser):

    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)

    def handle_starttag(self, tag, attrs):
        if tag in {"p", "br", "div", "li"}:
            self.parts.append(" ")

def plain(value):
    parser = _PlainText()
    parser.feed(str(value or ""))
    return " ".join(unescape("".join(parser.parts)).split())

def sources(items):
    result = []
    used_urls = set()
    for item in items:
        url = str(item.get("url") or "")
        if urlparse(url).scheme not in {"http", "https"}:
            continue
        if url in used_urls:
            continue
        title = plain(item.get("title")) or "Museum source"
        result.append({"title": title, "url": url})
        used_urls.add(url)
    return result

def record_type(record):
    text = (str(record.get("name", "")) + " " + str(record.get("category", ""))).lower()
    patterns = (
        ("kind_02", "canopic.*coffin|coffinette"),
        ("kind_01", "canopic"),
        ("kind_03", "coffin|sarcophag"),
        ("kind_04", "ushabti|shabti|shawabty"),
        ("kind_07", "sphinx"),
        ("kind_09", "mask"),
        ("kind_11", "stela|stele"),
        ("kind_12", "relief"),
        ("kind_13", "papyrus|papyri"),
        ("kind_14", "scarab"),
        ("kind_15", "amulet"),
        ("kind_16", "necklace|jewel|bracelet|earring|pendant|\\bring\\b|collar"),
        ("kind_20", "mirror|cosmetic|kohl"),
        ("kind_19", "\\baxe\\b|adze|weapon|dagger|arrow|\\btool\\b"),
        ("kind_17", "pottery|ceramic|terracotta"),
        ("kind_18", "\\bbowl\\b|\\bvase\\b|\\bvessel\\b|\\bjar\\b"),
        ("kind_10", "mummy|mummified"),
        (
            "kind_08",
            "animal|\\bcat\\b|\\bbull\\b|falcon|baboon|hippopotamus|crocodile|\\blion\\b|\\bram\\b|\\bdog\\b|\\bibis\\b|jackal|\\bfrog\\b",
        ),
        ("kind_06", "\\bhead\\b|\\bbust\\b"),
        ("kind_05", "statue|statuette|sculpture|\\bfigure\\b"),
        ("kind_21", "temple|pyramid"),
    )
    selected = None
    for key, pattern in patterns:
        if re.search(pattern, text):
            selected = key
            break
    if selected == "kind_18":
        material = str(record.get("material", "")).lower()
        if re.search("pottery|ceramic|terracotta|clay", material):
            return "kind_17"
        if not re.search(
            "stone|alabaster|calcite|travertine|granite|diorite|schist|basalt|marble",
            text + " " + material,
        ):
            return None
    return selected

def load_stories(root=ROOT):
    stories = {}
    stories["objects"] = read(root / "knowledge/artifact_context.json")
    stories["types"] = read(root / "knowledge/type_context.json")
    return stories

def build_story(stories, matches):
    status = matches.get("status", "unknown")
    subject = matches.get("subject")
    if subject:
        return {"kind":"visual_subject", "title":"Likely subject: " + subject["title"], "artifact_id":None,
                "identity_status":"unknown", "notice":matches["reason"], "paragraphs":[subject["text"]],
                "facts":[], "sources":[{"title":subject["title"], "url":subject["source"]}], "background":None}
    record = matches.get("artifact") if status == "exact_reference" else None
    if status == "possible_match" and matches.get("candidates"):
        record = matches["candidates"][0]["artifact"]
    if record:
        story = object_story(stories, record, status)
        if matches.get("reference_method") == "pixel_comparison":
            story["notice"] = matches["reason"]
        return story
    kind = matches.get("visual_kind")
    if kind and kind in stories["types"]:
        note = stories["types"][kind]
        labels = {"kind_01":"canopic jar", "kind_02":"coffinette", "kind_03":"coffin", "kind_04":"shabti",
                  "kind_05":"statue", "kind_06":"sculpted head", "kind_07":"sphinx", "kind_08":"animal figure",
                  "kind_09":"mask", "kind_10":"mummy", "kind_11":"stela", "kind_12":"relief",
                  "kind_13":"papyrus fragment", "kind_14":"scarab", "kind_15":"amulet", "kind_16":"jewelry",
                  "kind_17":"pottery", "kind_18":"vessel", "kind_19":"tool", "kind_20":"cosmetic object", "kind_21":"monument"}
        return {"kind":"visual_category", "title":"Possible object type: " + labels.get(kind, note["title"]),
                "artifact_id":None, "identity_status":"unknown", "notice":"The exact object is unconfirmed.",
                "paragraphs":note["paragraphs"], "facts":[], "sources":sources(note["sources"]), "background":None}
    return {
        "kind": "not_found",
        "title": "Not found in our museum collection",
        "artifact_id": None,
        "identity_status": "unknown",
        "notice": "We couldn't find a matching piece in our collection. Explore the museum to discover the artifacts available.",
        "paragraphs": [],
        "facts": [],
        "sources": [],
        "background": None,
    }

def object_story(stories, record, status):
    name = plain(record.get("name")) or "Untitled catalog object"
    source = plain(record.get("source")) or "The museum catalog"
    date, period = (plain(record.get("date")), plain(record.get("period")))
    material = plain(record.get("material"))
    context = stories["objects"].get(record.get("id"), {})
    paragraphs = []
    catalog_text = plain(record.get("description"))
    for value in [catalog_text, *context.get("paragraphs", [])]:
        text = plain(value)
        if text and text.casefold() not in {"_", "none", "unknown", "n/a"} and text not in paragraphs:
            paragraphs.append(text)
    dating = ", ".join(dict.fromkeys(value for value in (period, date) if value))
    if not paragraphs:
        paragraphs.append(source + " records this object as " + name.rstrip(".") + ".")
    details = []
    if dating:
        details.append("Catalog dating: " + dating.rstrip(".") + ".")
    if material:
        details.append("Recorded material: " + material.rstrip(".") + ".")
    if details:
        paragraphs.append(" ".join(details))
    background = stories["types"].get(record_type(record))
    if background:
        background = {
            **background,
            "sources": sources(background["sources"]),
            "relationship": "general_context_for_catalog_type",
        }
    return {
        "kind": "reference_story" if status == "exact_reference" else "candidate_story",
        "title": name if status == "exact_reference" else "Possible match: " + name,
        "artifact_id": record.get("id"),
        "identity_status": status,
        "notice": (
            "Your image matches a stored reference file. This account describes that museum object; it does not authenticate a physical object."
            if status == "exact_reference"
            else "Your photo resembles this museum object, but its identity is unconfirmed. This is the candidate's story, not a verified account of the uploaded object."
        ),
        "paragraphs": paragraphs,
        "facts": [
            {"label": label, "value": plain(value)}
            for label, value in (
                ("Date", record.get("date")),
                ("Period", record.get("period")),
                ("Material", record.get("material")),
                ("Museum", record.get("source")),
                ("Accession", record.get("objectNumber") or record.get("accession")),
            )
            if value
        ],
        "sources": sources(
            [
                {
                    "title": source + " — " + name,
                    "url": record.get("sourceUrl") or record.get("source_url"),
                }
            ]
            + context.get("sources", [])
        ),
        "background": background,
    }
def load_rejection_trial(collection):
    folder = collection["root"] / "model/rejection_trial"
    selection = read(folder / "selection.json")
    protocol = read(folder / "protocol.json")
    if digest(folder / "protocol.json") != selection["protocol_sha256"]:
        raise ValueError("Rejection trial protocol changed.")
    for name in ["model/references.json", "model/embeddings.npy"]:
        if collection["config"]["checksums"][name] != protocol["source_hashes"][name]:
            raise ValueError("Rejection trial uses a different visual index.")
    candidate = selection.get("selective_candidate")
    if not candidate:
        raise ValueError("No precision-guarded trial was selected.")
    collection["rejection_gate"] = candidate
    collection["config"] = dict(collection["config"])
    collection["config"]["model_version"] += "-trial-" + digest(folder / "selection.json")[:12]

def accept_visual_match(collection, ranked):
    if not ranked:
        return False
    gate = collection.get("rejection_gate")
    if gate is None:
        return ranked[0][1] >= collection["config"]["reject_below"]
    if len(ranked) < 2:
        return False
    features = np.array([ranked[0][1], ranked[0][1] - ranked[1][1]], dtype=np.float64)
    if gate["type"] == "rule":
        return bool(features[0] >= gate["minimum"] and features[1] >= gate["margin"])
    values = (features - np.asarray(gate["mean"])) / np.asarray(gate["scale"])
    for index, layer in enumerate(gate["layers"]):
        values = np.asarray(layer["weight"]) @ values + np.asarray(layer["bias"])
        if index < len(gate["layers"]) - 1:
            values = np.maximum(values, 0)
    score = float(1 / (1 + np.exp(-np.clip(values[0], -50, 50))))
    return score >= gate["threshold"]

def load_encoder(root):
    encoder = {}
    root = Path(root)
    config = read(root / "model/config.json")
    for name, expected in config["checksums"].items():
        if name.startswith(("assets/", "vendor/")):
            if digest(inside(root, name)) != expected:
                raise ValueError("Model file has changed: " + name)
    import torch

    encoder["torch"] = torch
    torch.set_num_threads(min(8, os.cpu_count() or 4))
    vendor = str(root / "vendor")
    if vendor not in sys.path:
        sys.path.insert(0, vendor)
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="xFormers is not available.*")
        from dinov2.hub.backbones import dinov2_vits14

        encoder["model"] = dinov2_vits14(pretrained=False)
    encoder["model"].load_state_dict(
        torch.load(
            Path(root) / "assets/dinov2_vits14_pretrain.pth",
            map_location="cpu",
            weights_only=True,
        )
    )
    encoder["model"].eval()
    return encoder

def encode_images(encoder, images):
    torch = encoder["torch"]
    tensors = []
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    standard_deviation = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    for image in images:
        resized_image = ImageOps.pad(image, (224, 224),
                                    method=Image.Resampling.BICUBIC, color="white")
        pixels = np.asarray(resized_image, dtype=np.float32) / 255
        pixels = (pixels - mean) / standard_deviation

        pixels = pixels.transpose(2, 0, 1).copy()
        tensors.append(torch.from_numpy(pixels))
    batch = torch.stack(tensors)
    with torch.inference_mode():
        features = encoder["model"](batch)
        features = torch.nn.functional.normalize(features, dim=1)
    return features.numpy().astype(np.float32)

def match_sort_order(item):
    artifact_id, score = item
    return (-score, artifact_id)

def rank_image(collection, image):
    if collection["encoder"] is None:
        collection["encoder"] = load_encoder(collection["root"])
    rotated_images = []
    for angle in collection["config"]["query_rotations"]:
        rotated_images.append(image.rotate(angle, expand=True))
    query_features = encode_images(collection["encoder"], rotated_images)

    return rank_features(collection, query_features)


def rank_features(collection, query_features):
    if "reference_codes" not in collection:
        labels = [row["artifact_id"] for row in collection["rows"]]
        identifiers, codes = np.unique(labels, return_inverse=True)
        collection["ranked_identifiers"] = identifiers.tolist()
        collection["ranked_images"] = [row["image_id"] for row in collection["rows"]]
        collection["reference_codes"] = codes
    identifiers = collection["ranked_identifiers"]
    codes = collection["reference_codes"]
    reference_scores = (collection["embeddings"] @ query_features.T).max(axis=1)
    object_scores = np.full(len(identifiers), -2., dtype=reference_scores.dtype)
    np.maximum.at(object_scores, codes, reference_scores)
    positions = np.arange(len(reference_scores))
    first_best = np.full(len(identifiers), len(positions), dtype=np.int64)
    matching = reference_scores == object_scores[codes]
    np.minimum.at(first_best, codes[matching], positions[matching])
    order = np.argsort(-object_scores, kind="stable")
    images = collection["ranked_images"]
    return [(identifiers[index], score, images[position])
            for index, score, position in zip(order.tolist(), object_scores[order].tolist(), first_best[order].tolist())]


def object_colors(image):
    pixels = np.asarray(image.resize((96, 96), Image.Resampling.LANCZOS), dtype=np.float32)
    corners = np.concatenate([pixels[:8, :8].reshape(-1, 3), pixels[:8, -8:].reshape(-1, 3), pixels[-8:, :8].reshape(-1, 3), pixels[-8:, -8:].reshape(-1, 3)])
    mask = np.linalg.norm(pixels-np.median(corners, axis=0), axis=2) > 25
    if mask.mean() < .02 or mask.mean() > .98:
        mask = np.zeros((96, 96), dtype=bool)
        mask[12:84, 12:84] = True
    selected = pixels[mask].astype(np.int32)
    bins = (selected[:, 0]//64)*16 + (selected[:, 1]//64)*4 + selected[:, 2]//64
    histogram = np.bincount(bins, minlength=64).astype(np.float32)
    return np.sqrt(histogram/max(histogram.sum(), 1))


def gate_distribution_features(raw_grouped, metric_grouped, blend_grouped):
    r_idx = np.argsort(-raw_grouped, kind="stable")[:10]
    m_idx = np.argsort(-metric_grouped, kind="stable")[:10]
    b_idx = np.argsort(-blend_grouped, kind="stable")[:10]
    r_top = raw_grouped[r_idx]
    m_top = metric_grouped[m_idx]
    b_top = blend_grouped[b_idx]
    r_z = (r_top[0] - r_top[1:].mean()) / max(float(r_top[1:].std()), 1e-4)
    m_z = (m_top[0] - m_top[1:].mean()) / max(float(m_top[1:].std()), 1e-4)
    b_z = (b_top[0] - b_top[1:].mean()) / max(float(b_top[1:].std()), 1e-4)
    agree_top1 = float(r_idx[0] == m_idx[0])
    return np.array([
        float(b_top[0]),
        float(b_top[0] - b_top[1]),
        float(b_top[0] - b_top[4]),
        float(b_z),
        float(r_top[0]),
        float(r_top[0] - r_top[1]),
        float(m_top[0]),
        float(m_top[0] - m_top[1]),
        agree_top1,
    ], dtype=np.float32)


def load_custom_arc(collection):
    if "metric_arc_net" in collection:
        return
    folder = collection["root"] / "model"
    arc_ckpt_path = folder / "metric_arc/best.pt"
    arc_gal_path = folder / "metric_arc/metric_gallery_v2.npz"
    gate_ckpt_path = folder / "gate_arc/best.pt"
    if arc_ckpt_path.is_file() and arc_gal_path.is_file() and gate_ckpt_path.is_file():
        bundle = np.load(arc_gal_path, allow_pickle=False)
        if str(bundle["reference_sha"]) != collection["config"]["checksums"]["model/references.json"]:
            bundle.close()
            raise ValueError("Rebuild the metric gallery for the updated references.")
        ckpt = torch.load(arc_ckpt_path, map_location="cpu", weights_only=True)
        metric_net = ArtifactMetricNet(ckpt["dim"], ckpt["bottleneck"], dropout=0.0)
        metric_net.load_state_dict(ckpt["state_dict"])
        gate_ckpt = torch.load(gate_ckpt_path, map_location="cpu", weights_only=True)
        gate_net = OpenSetGateNet(gate_ckpt["in_features"], gate_ckpt["hidden"])
        gate_net.load_state_dict(gate_ckpt["state_dict"])
        collection["metric_arc_net"] = metric_net.eval()
        collection["metric_arc_blend"] = float(ckpt["blend"])
        collection["metric_arc_center"] = ckpt["center"].numpy().reshape(1, -1)
        collection["metric_gallery"] = bundle["vectors"]
        collection["centered_gallery"] = bundle["centered_raw"]
        collection["gallery_colors"] = bundle["colors"]
        collection["open_set_gate"] = gate_net.eval()
        collection["open_set_gate_stats"] = (
            gate_ckpt["mean"].numpy(),
            gate_ckpt["scale"].numpy(),
            float(gate_ckpt["threshold"]),
            float(gate_ckpt["balanced_threshold"]),
        )
        bundle.close()
        return
    bundle = np.load(folder / "metric_gallery.npz", allow_pickle=False)
    if str(bundle["reference_sha"]) != collection["config"]["checksums"]["model/references.json"]:
        bundle.close()
        raise ValueError("Rebuild the metric gallery for the updated references.")
    layers = nn.Sequential(nn.Linear(384, 512), nn.ReLU(), nn.Linear(512, 384))
    state = torch.load(folder / "metric_head.pt", map_location="cpu", weights_only=True)
    layers.load_state_dict({name.removeprefix("layers."): value for name, value in state.items()})
    collection["metric_layers"] = layers.eval()
    collection["gallery_colors"] = bundle["colors"]
    collection["metric_gallery"] = bundle["vectors"]
    collection["metric_arc_net"] = None
    bundle.close()


def rank_with_gallery(collection, image, features=None):
    if collection["encoder"] is None:
        collection["encoder"] = load_encoder(collection["root"])
    if features is None:
        upright = encode_images(collection["encoder"], [image])
        if float((collection["embeddings"] @ upright[0]).max()) < 0.78:
            angles = [angle for angle in collection["config"]["query_rotations"] if angle != 0]
            if angles:
                extra = encode_images(collection["encoder"], [image.rotate(angle, expand=True) for angle in angles])
                features = np.vstack([upright, extra])
            else:
                features = upright
        else:
            features = upright
    raw = rank_features(collection, features)
    load_custom_arc(collection)
    ids = collection["ranked_identifiers"]
    codes = collection["reference_codes"]

    if collection.get("metric_arc_net") is not None:
        center = collection["metric_arc_center"]
        blend = collection["metric_arc_blend"]
        q_cent = features - center
        q_cent = q_cent / np.maximum(np.linalg.norm(q_cent, axis=1, keepdims=True), 1e-8)
        with torch.inference_mode():
            q_proj = collection["metric_arc_net"](torch.from_numpy(q_cent.astype(np.float32))).numpy()
        raw_ref = (collection["embeddings"] @ features.T).max(axis=1)
        cent_ref = (collection["centered_gallery"] @ q_cent.T).max(axis=1)
        met_ref = (collection["metric_gallery"] @ q_proj.T).max(axis=1)
        blend_ref = (1.0 - blend) * cent_ref + blend * met_ref

        g_raw = np.full(len(ids), -2.0, dtype=np.float32)
        g_met = np.full(len(ids), -2.0, dtype=np.float32)
        g_bld = np.full(len(ids), -2.0, dtype=np.float32)
        np.maximum.at(g_raw, codes, raw_ref)
        np.maximum.at(g_met, codes, met_ref)
        np.maximum.at(g_bld, codes, blend_ref)

        dist_f = gate_distribution_features(g_raw, g_met, g_bld)
        g_mean, g_scale, g_strict, g_bal = collection["open_set_gate_stats"]
        with torch.inference_mode():
            g_in = torch.from_numpy(((dist_f - g_mean) / g_scale).astype(np.float32)).unsqueeze(0)
            gate_prob = float(torch.sigmoid(collection["open_set_gate"](g_in)).item())

        scores = 0.86 * blend_ref + 0.14 * (collection["gallery_colors"] @ object_colors(image))
        positions = np.argsort(-scores, kind="stable")
        ranked = []
        seen = set()
        for pos in positions:
            key = ids[codes[pos]]
            if key not in seen:
                ranked.append((key, float(scores[pos]), collection["ranked_images"][pos]))
                seen.add(key)
            if len(ranked) == 10:
                break
        raw_pass = accept_visual_match(collection, raw)
        agree = raw[0][0] == ranked[0][0]
        gate_pass = gate_prob >= g_strict or (agree and gate_prob >= max(0.45, g_bal) and ranked[0][1] >= 0.68)
        metric_pass = gate_pass or (ranked[0][1] >= 0.76 and ranked[0][1] - ranked[1][1] >= 0.03)
        if agree:
            return ranked, raw_pass or metric_pass
        if raw_pass and raw[0][1] - raw[1][1] >= 0.06:
            return raw, True
        return ranked, gate_prob >= g_strict and ranked[0][1] - ranked[1][1] >= 0.04

    query = torch.from_numpy(features[:1])
    with torch.no_grad():
        query = nn.functional.normalize(query + collection["metric_layers"](query), dim=1)
    scores = .675 * (collection["metric_gallery"] @ query.numpy()[0])
    scores += .325 * (collection["gallery_colors"] @ object_colors(image))
    positions = np.argsort(-scores, kind="stable")
    ranked = []
    seen = set()
    for pos in positions:
        key = ids[codes[pos]]
        if key not in seen:
            ranked.append((key, float(scores[pos]), collection["ranked_images"][pos]))
            seen.add(key)
        if len(ranked) == 10:
            break
    raw_pass = accept_visual_match(collection, raw)
    metric_pass = ranked[0][1] >= .73 and ranked[0][1]-ranked[1][1] >= .015
    if raw[0][0] == ranked[0][0]:
        return ranked, raw_pass or metric_pass
    if raw_pass and raw[0][1]-raw[1][1] >= .06:
        return raw, True
    return ranked, metric_pass and ranked[0][1]-ranked[1][1] >= .05


def load_category_fusion(collection):
    if "category_fusion_bundle" in collection:
        return collection["category_fusion_bundle"]
    path = collection["root"] / "model/category_fusion.pt"
    if not path.is_file():
        collection["category_fusion_bundle"] = None
        return None
    saved = torch.load(path, map_location="cpu", weights_only=True)
    classes = saved["classes"]
    cnn = ArtifactResNet(len(classes))
    cnn.load_state_dict(saved["cnn_state"])
    cnn.eval()
    fusion = CategoryFusionNet(len(classes))
    fusion.load_state_dict(saved["fusion_state"])
    fusion.eval()
    bundle = {
        "cnn": cnn,
        "fusion": fusion,
        "classes": classes,
        "size": int(saved["image_size"]),
        "temperature": float(saved["temperature"]),
        "vit_mean": saved["vit_mean"],
        "vit_std": saved["vit_std"],
        "cnn_mean": saved["cnn_mean"],
        "cnn_std": saved["cnn_std"],
    }
    collection["category_fusion_bundle"] = bundle
    return bundle


def predict_category_image(collection, image, vit_feature=None, top_gallery_score=1.0):
    bundle = load_category_fusion(collection)
    if bundle is None:
        return {"status": "not_used", "candidates": []}
    if vit_feature is None:
        if collection["encoder"] is None:
            collection["encoder"] = load_encoder(collection["root"])
        vit_feature = encode_images(collection["encoder"], [image])[0]
    size = bundle["size"]
    padded = ImageOps.pad(image, (size, size), method=Image.Resampling.BICUBIC, color="white")
    arr = np.asarray(padded, dtype=np.float32).transpose(2, 0, 1) / 255.0
    norm_mean = np.array([0.485, 0.456, 0.406], dtype=np.float32).reshape(3, 1, 1)
    norm_std = np.array([0.229, 0.224, 0.225], dtype=np.float32).reshape(3, 1, 1)
    img_tensor = torch.from_numpy(((arr - norm_mean) / norm_std)[None, :, :, :])
    with torch.inference_mode():
        cnn_feat = bundle["cnn"].extract_features(img_tensor)
        vit_t = torch.from_numpy(np.asarray(vit_feature, dtype=np.float32).reshape(1, 384))
        vit_norm = (vit_t - bundle["vit_mean"]) / bundle["vit_std"]
        cnn_norm = (cnn_feat - bundle["cnn_mean"]) / bundle["cnn_std"]
        logits = bundle["fusion"](vit_norm, cnn_norm) / bundle["temperature"]
        probs = torch.softmax(logits, dim=1)[0].numpy()
    order = np.argsort(-probs, kind="stable")
    classes = bundle["classes"]
    short_names = {
        "Statues": "Statue",
        "Coffins": "Coffin",
        "Stelae": "Stela",
        "Documents and Texts": "Document",
    }
    candidates = [
        {"category": classes[i], "label": short_names.get(classes[i], classes[i]), "confidence": round(float(probs[i]), 4)}
        for i in order
    ]
    best_prob = float(probs[order[0]])
    best_class = classes[order[0]]
    confident = best_prob >= 0.62 and top_gallery_score >= 0.56
    return {
        "status": "predicted" if confident else "low_confidence",
        "architecture": "ArtifactResNet_CategoryFusionNet",
        "predicted_category": best_class if confident else None,
        "short_label": short_names.get(best_class, best_class) if confident else None,
        "confidence": round(best_prob, 4),
        "candidates": candidates,
    }


def inspection_views(image):
    frame = image.copy()
    frame.thumbnail((720, 720), Image.Resampling.LANCZOS)
    width, height = frame.size
    gray = frame.convert("L")
    radius = max(3, min(width, height) // 12)
    light = np.asarray(gray.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32)
    rgb = np.asarray(frame, dtype=np.float32)
    gain = np.clip((145 / np.maximum(light, 12)) ** .65, .65, 3.5)
    balanced = Image.fromarray(np.clip(rgb * gain[:, :, None], 0, 255).astype("uint8"))
    balanced = ImageOps.autocontrast(balanced, cutoff=.5, preserve_tone=True)
    balanced = balanced.filter(ImageFilter.UnsharpMask(radius=1.2, percent=85, threshold=4))
    views = [balanced]
    thumb = np.asarray(frame.resize((96, 96)), dtype=float)
    border = np.concatenate((thumb[:4].reshape(-1, 3), thumb[-4:].reshape(-1, 3),
                             thumb[:, :4].reshape(-1, 3), thumb[:, -4:].reshape(-1, 3)))
    background = np.median(border, axis=0)
    distance = np.linalg.norm(thumb - background, axis=2)
    limit = max(25, np.percentile(np.linalg.norm(border - background, axis=1), 85) + 12)
    ys, xs = np.where(distance > limit)
    if .035 < len(xs) / distance.size < .70:
        x1, x2 = np.percentile(xs, [1, 99]) / 96
        y1, y2 = np.percentile(ys, [1, 99]) / 96
        pad = .05
        box = (int(width * max(0, x1-pad)), int(height * max(0, y1-pad)),
               int(width * min(1, x2+pad)), int(height * min(1, y2+pad)))
        if min(box[2]-box[0], box[3]-box[1]) >= 32:
            views.extend((frame.crop(box), balanced.crop(box)))
    if len(views) == 1:
        box = (width//6, height//6, width-width//6, height-height//6)
        views.extend((frame.crop(box), balanced.crop(box)))
    return views


def inspect_unmatched(collection, features):
    rankings = [rank_features(collection, feature[None, :])[:5] for feature in features]
    winners = {row[0][0] for row in rankings if row[0][1] >= .83 and row[0][1] - row[1][1] >= .045}
    if len(winners) == 1:
        key = winners.pop()
        strong = [row for row in rankings if row[0][0] == key and row[0][1] >= .83 and row[0][1]-row[1][1] >= .045]
        if len(strong) >= 2 and max(row[0][1] for row in strong) >= .90:
            return [max(strong, key=lambda row: row[0][1])[0]], None
    kinds = []
    for row in rankings:
        for key, score, _ in row[:3]:
            if score < .63:
                continue
            record = collection["catalog"][key]
            kind = record_type(record)
            if kind == "kind_13" and not re.search(r"papyr(?:us|i)", str(record.get("material", "")), re.I):
                continue
            if kind:
                kinds.append((key, kind))
    if kinds:
        kind, votes = Counter(t for _, t in kinds).most_common(1)[0]
        if votes >= 6 and len({k for k,t in kinds if t == kind}) >= 3:
            return [], kind
    return [], None


def related_views(collection, image, initial):
    width, height = image.size
    crops = [image]
    for inset in (.12, .20):
        crops.append(image.crop((int(width*inset), int(height*.025), int(width*(1-inset)), int(height*.965))))
    vectors = encode_images(collection["encoder"], crops)
    views = [rank_features(collection, vector[None, :])[:5] for vector in vectors]
    initial_ids = {key for key,_,_ in initial[:5]}
    positions = {}
    for rows in views:
        for place,(key,_,_) in enumerate(rows,1):
            positions.setdefault(key, []).append(place)
    consistent = [key for key,ranks in positions.items() if key in initial_ids and len(ranks)==len(views)
                  and min(ranks)==1 and sum(place<=2 for place in ranks)>=2]
    consistent.sort(key=lambda key: sum(positions[key]))
    support = [row for rows in views for row in rows[:3]]
    def group(key):
        record = collection["catalog"][key]
        category = record.get("category", "").casefold()
        title = record.get("name", "").casefold()
        if any(w in category for w in ("statue","sculpture")) or any(w in title for w in ("statue","statuette","sphinx","bust of","head of","head from")):
            return "Statue"
        if "coffin" in category or "sarcophag" in category:
            return "Coffin"
        if "stela" in category:
            return "Stela"
        if "document" in category or "papyr" in category:
            return "Document"
        return ""
    related = [key for key in consistent if max(score for k,score,_ in support if k==key)>=.65]
    labels = [group(key) for key,_,_ in support]
    label = max(set(labels), key=labels.count)
    agrees = sum(group(key)==label for key,_,_ in support)
    category = {"label":label} if label and agrees>=6 and max(rows[0][1] for rows in views)>=.65 else {}
    return category, related



def same_reference_photo(collection, image, vector):
    scores = collection["embeddings"] @ vector
    query = np.asarray(image.resize((48, 48), Image.Resampling.LANCZOS), dtype=float)
    if query.std(axis=(0, 1)).max() < 15:
        return None
    verified = set()
    for index in np.argsort(-scores)[:8]:
        if scores[index] < .93:
            break
        row = collection["rows"][index]
        path = inside(collection["root"] / "dataset", Path("manifests") / row["image"])
        if not path.is_file():
            continue
        with Image.open(path) as stored:
            reference = ImageOps.exif_transpose(stored).convert("RGBA")
            if abs(reference.width * image.height / (reference.height * image.width) - 1) > .012:
                continue
            reference = Image.alpha_composite(Image.new("RGBA", reference.size, "white"), reference).convert("RGB")
            ref = np.asarray(reference.resize((48, 48), Image.Resampling.LANCZOS), dtype=float)
        error = np.abs(query - ref)
        if error.mean() <= 2.2 and np.percentile(error, 98) <= 10:
            verified.add(row["artifact_id"])
    return verified.pop() if len(verified) == 1 else None


def interior_photo(image):
    pixels = np.asarray(image.resize((100,100)), dtype=float)
    edge = np.concatenate([pixels[:3].reshape(-1,3),pixels[-3:].reshape(-1,3),
                           pixels[:,:3].reshape(-1,3),pixels[:,-3:].reshape(-1,3)])
    center = np.median(edge,axis=0)
    spread = np.percentile(np.linalg.norm(edge-center,axis=1),95)
    if spread > 24:
        return None
    foreground = np.linalg.norm(pixels-center,axis=2) > max(13,spread+8)
    ys,xs = np.where(foreground)
    if len(xs) < 500:
        return None
    x,r = int(np.percentile(xs,.5)), int(np.percentile(xs,99.5))+1
    y,b = int(np.percentile(ys,.5)), int(np.percentile(ys,99.5))+1
    if (r-x)*(b-y) > 8600 or min(r-x,b-y)<20 or foreground[y:b,x:r].mean()<.72:
        return None
    return image.crop((image.width*x//100,image.height*y//100,image.width*r//100,image.height*b//100))


def visual_subject(collection, image, vector, corrected=None):
    if "subjects" not in collection:
        path = collection["root"] / "model/visual_subjects.npz"
        if not path.is_file():
            return None
        with np.load(path, allow_pickle=False) as data:
            if data["encoder_sha"].item() != collection["config"]["checksums"]["assets/dinov2_vits14_pretrain.pth"]:
                raise ValueError("The visual subject references use a different encoder.")
            collection["subjects"] = json.loads(data["subjects"].item()), data["groups"], data["vectors"]
            if "soft_vectors" in data:
                collection["soft_subject_refs"] = data["soft_vectors"]
    subjects, groups, references = collection["subjects"]
    inner = interior_photo(image)
    frame = inner if inner is not None else image
    frame = frame.copy()
    frame.thumbnail((840,840), Image.Resampling.LANCZOS)
    gray = np.asarray(frame.convert("L").resize((64,64)), dtype=float)
    peak = np.percentile(gray,97)
    if 15 < peak < 150:
        gain = min(4.5, 226 / peak)
        frame = frame.point([min(255, round(v*gain)) for v in range(256)] * 3)
    halves = [np.percentile(part,80) for part in (gray[:,:32],gray[:,32:],gray[:32],gray[32:])]
    if min(halves) < .43 * max(halves):
        light = frame.convert("L").filter(ImageFilter.GaussianBlur(max(3,min(frame.size)//7)))
        gain = np.clip((130 / np.maximum(np.asarray(light,dtype=float),14)) ** .65,.80,2.8)
        frame = Image.fromarray(np.clip(np.asarray(frame)*gain[:,:,None],0,255).astype("uint8"))
    w, h = frame.size
    core_crops = [frame.crop((int(w*f), int(h*f), int(w*(1-f)), int(h*(1-f)))) for f in (.22, .37)]
    if inner is not None:
        core_crops.append(inner)
    initial_parts = [vector[None, :], encode_images(collection["encoder"], core_crops)]
    if corrected is not None:
        initial_parts.append(corrected)
    initial_vecs = np.vstack(initial_parts)
    probe_scores = references @ initial_vecs.T
    if "soft_subject_refs" in collection:
        probe_scores = np.maximum(probe_scores, (collection["soft_subject_refs"] @ initial_vecs.T) - .025)
    gallery_peak = float((collection["embeddings"] @ initial_vecs.T).max())
    if float(probe_scores.max()) < max(.58, gallery_peak - .08):
        return None
    extra_crops = []
    for cy, width, height in [(.32,.42,.60),(.5,.42,.60),(.65,.42,.60),(.58,.28,.43),(.60,.32,.48)]:
        extra_crops.append(frame.crop((int(w*(.5-width/2)),int(h*(cy-height/2)),
                                       int(w*(.5+width/2)),int(h*(cy+height/2)))))
    for cy in (.32,.50,.68):
        for cx in (.33,.50,.67):
            for width,height in ((.20,.36),(.29,.56)):
                extra_crops.append(frame.crop((int(w*(cx-width/2)),int(h*(cy-height/2)),
                                               int(w*(cx+width/2)),int(h*(cy+height/2)))))
    vectors = np.vstack([initial_vecs, encode_images(collection["encoder"], extra_crops)])
    photo_scores = references @ vectors.T
    if "soft_subject_refs" in collection:
        soft_scores = collection["soft_subject_refs"] @ vectors.T
        photo_scores = np.maximum(photo_scores, soft_scores - .025)
    gallery = collection["embeddings"] @ vectors.T
    if "subject_gallery_ids" not in collection:
        collection["subject_gallery_ids"] = np.array([row["artifact_id"] for row in collection["rows"]])
    winners = []
    for i, subject in enumerate(subjects):
        scores = np.sort(photo_scores[groups == i], axis=0)
        if len(scores) < 2:
            continue
        key = subject.get("catalog_id")
        rival = (gallery[collection["subject_gallery_ids"] != key] if key else gallery).max(axis=0)
        if np.any(groups != i):
            rival = np.maximum(rival, photo_scores[groups != i].max(axis=0))
        convincing = np.any((scores[-1] >= .79) & (scores[-2] >= .70) & (scores[-1] >= rival + .045))
        if "paired_cutoff" in subject:
            support = (scores[-1] + scores[-2])/2
            margin = scores[-1]-rival
            threshold = np.maximum(.52, subject["paired_cutoff"] + .02 - .30*np.clip(margin,0,.25))
            agrees = ((support >= threshold) & (scores[-1] >= .60) & (scores[-2] >= .40) & (margin >= .09))
            convincing = convincing or np.count_nonzero(agrees) >= 2
        if convincing:
            winners.append(subject)
    return winners[0] if len(winners) == 1 else None


def predict_match(collection, data, top_k=3, english_photo=True):
    if not isinstance(top_k, int) or isinstance(top_k, bool) or (not 1 <= top_k <= 10):
        raise ValueError("top_k must be 1..10")
    image = decode(data)
    sha = hashlib.sha256(data).hexdigest()
    exact_id = collection["exact_images"].get(sha)
    base = {
        "model_version": collection["config"]["model_version"],
        "catalog_size": len(collection["catalog"]),
        "score_is_probability": False,
        "universal_recognition": False,
        "rejection_policy": "experimental" if collection.get("rejection_gate") else collection["config"].get("acceptance_policy", "legacy"),
    }
    if sha in collection.get("excluded_image_hashes", set()):
        result = base.copy()
        result.update({"status": "unknown", "identity_confirmed": False,
                       "artifact": None, "candidates": [],
                       "category_analysis": {"status": "not_used", "candidates": []},
                       "reason": "This file is a known source placeholder, not a photograph of an artifact."})
        return result
    if all(low == high for low, high in image.getextrema()):
        result = base.copy()
        result.update({"status": "unknown", "identity_confirmed": False,
                       "artifact": None, "candidates": [],
                       "category_analysis": {"status": "not_used", "candidates": []},
                       "reason": "The image is a uniform color and has no visible artifact details. Use a clearer photograph."})
        return result
    if exact_id is not None:
        result = base.copy()
        result.update({
            "status": "exact_reference",
            "identity_confirmed": True,
            "artifact": collection["catalog"][exact_id],
            "candidates": [],
            "category_analysis": predict_category_image(collection, image, top_gallery_score=1.0),
            "reason": "Same bytes as a catalog reference; not evidence of novel-photo accuracy.",
        })
        return result
    corrected = None
    features = None
    if collection["encoder"] is None:
        collection["encoder"] = load_encoder(collection["root"])
    upright = encode_images(collection["encoder"], [image])
    max_upright = float((collection["embeddings"] @ upright[0]).max())
    if max_upright < 0.78:
        angles = [a for a in collection["config"]["query_rotations"] if a != 0]
        extra = encode_images(collection["encoder"], [image.rotate(a, expand=True) for a in angles]) if angles else None
        features = np.vstack([upright, extra]) if extra is not None else upright
    else:
        features = upright

    category_info = predict_category_image(collection, image, upright[0], top_gallery_score=max_upright)

    if collection["config"].get("metric_gallery") and not collection.get("rejection_gate"):
        if english_photo:
            key = same_reference_photo(collection, image, features[0])
            if key is not None:
                return dict(base, status="exact_reference", identity_confirmed=True, artifact=collection["catalog"][key],
                            candidates=[], category_analysis=category_info,
                            reason="The visible photograph matches a catalog reference after resizing or compression.",
                            reference_method="pixel_comparison")
        ranked, accepted = rank_with_gallery(collection, image, features)
        if english_photo:
            if accepted:
                if "photo_counts" not in collection:
                    distinct = defaultdict(set)
                    for row in collection["rows"]:
                        distinct[row["artifact_id"]].add(row["sha256"])
                    collection["photo_counts"] = {key: len(hashes) for key, hashes in distinct.items()}
                first = ranked[0][0]
                if collection["photo_counts"][first] == 1:
                    raw = rank_features(collection, features[:1])
                    accepted = raw[0][0] == first and raw[0][1] >= .88 and raw[0][1] - raw[1][1] >= .045
            corrected = encode_images(collection["encoder"], inspection_views(image))
            if accepted:
                competitors = [rank_features(collection, v[None, :])[:3] for v in corrected]
                if not any(any(key == ranked[0][0] for key, _, _ in view) for view in competitors):
                    accepted = False
            subject = visual_subject(collection, image, features[0], corrected)
            if subject:
                return dict(base, status="unknown", identity_confirmed=False, artifact=None, candidates=[],
                            category_analysis=category_info,
                            related_ids=[subject["catalog_id"]] if subject.get("catalog_id") else [], subject=subject,
                            reason="The pictured design resembles a documented work. The physical object is unconfirmed.")
    else:
        ranked = rank_features(collection, features)
        accepted = accept_visual_match(collection, ranked)
    visual_kind = None
    if corrected is not None and not accepted:
        recovered, visual_kind = inspect_unmatched(collection, corrected)
        if recovered:
            ranked, accepted = recovered, True
    if not accepted:
        category, related = related_views(collection, image, ranked)
        if category_info.get("status") == "predicted":
            category = {"label": category_info["short_label"], "confidence": category_info["confidence"]}
        if not visual_kind and category.get("label"):
            visual_kind = {"Statue": "kind_05", "Coffin": "kind_03", "Stela": "kind_11", "Document": "kind_13"}.get(category.get("label"))
        result = dict(base, suggested_category=category, related_ids=related[:top_k], visual_kind=visual_kind, category_analysis=category_info)
        result.update({
            "status": "unknown",
            "identity_confirmed": False,
            "artifact": None,
            "candidates": [],
            "reason": "No sufficiently similar catalog reference. This does not prove the image is not Egyptian.",
        })
        return result
    candidates = []
    for artifact_id, score, reference_id in ranked[:top_k]:
        candidate = {
            "artifact": collection["catalog"][artifact_id],
            "similarity": round(score, 6),
            "reference_image_id": reference_id,
            "relationship": "possible_same_object_not_confirmed",
        }
        candidates.append(candidate)
    result = base.copy()
    result.update({
        "status": "possible_match",
        "identity_confirmed": False,
        "artifact": None,
        "candidates": candidates,
        "category_analysis": category_info,
        "reason": "Candidate information belongs to the cited museum record; verify identity before treating it as information about the input photograph.",
    })
    return result

def load_recognizer(root=ROOT, rejection_mode="legacy"):
    if rejection_mode not in {"legacy", "experimental"}:
        raise ValueError("Choose legacy or experimental rejection.")
    root = Path(root).resolve()
    records = {}
    for row in read(root / "dataset/combined_catalog.json"):
        records[row["id"]] = row
    recognizer = {
        "root": root,
        "collection": load_collection(root),
        "stories": load_stories(root),
        "id_mapping": read(root / "dataset/id_mapping.json"),
        "records": records,
    }
    if rejection_mode == "experimental":
        load_rejection_trial(recognizer["collection"])
    return recognizer

def get_record(recognizer, artifact_id):
    canonical_id = recognizer["id_mapping"].get(artifact_id, artifact_id)
    return recognizer["records"].get(canonical_id)

def predict_bytes(recognizer, image_bytes, top_k=3, english_photo=True):
    matches = predict_match(recognizer["collection"], image_bytes, top_k, english_photo)
    category_analysis = matches.pop("category_analysis", {"status": "not_used", "candidates": []})
    not_found = matches["status"] == "unknown"
    collection_status = matches["status"]
    actions = []
    if not_found:
        collection_status = "not_found"
        actions.append({"type": "explore_museum", "label": "Explore Museum"})
    return {
        "schema_version": 7,
        "mode": "fully_local",
        "collection_status": collection_status,
        "visual_matches": matches,
        "story": build_story(recognizer["stories"], matches),
        "actions": actions,
        "category_analysis": category_analysis,
        "related_museum_records": [],
        "scope": {
            "visual_reference_identities": len(recognizer["collection"]["catalog"]),
            "metadata_records": len(recognizer["records"]),
            "universal_identity_guarantee": False,
        },
        "notice": "Stories describe collection matches only. A new photo gives a possible match, not authentication of an object.",
    }

def predict_file(recognizer, image_path, top_k=3, english_photo=True):
    with Path(image_path).open("rb") as stream:
        data = stream.read(10 * 1024 * 1024 + 1)
    return predict_bytes(recognizer, data, top_k, english_photo)
def check_rag_ids(root, engine):
    import csv
    root = Path(root)
    collection = engine["collection"]
    records = engine['records']
    visual_ids = set(collection['catalog'])
    orphan_ids = sorted(visual_ids - set(records))
    csv_path = root.parent / 'Dataset/Pharaonic_Artifacts_Raw.csv'
    csv_ids = set()
    if csv_path.is_file():
        with csv_path.open(encoding='utf-8-sig', newline='') as stream:
            csv_ids = {row.get('canonical_id') or row['id'] for row in csv.DictReader(stream)}
    rag_path = root.parent / 'RAG/Dataset.csv'
    rag_ids = set()
    if rag_path.is_file():
        with rag_path.open(encoding='utf-8-sig', newline='') as stream:
            rag_ids = {(row.get('id') or row.get('canonical_id') or row.get('Artifact ID'))
                       for row in csv.DictReader(stream)} - {None, ''}
    not_in_rag = sorted(visual_ids - rag_ids)
    return records, visual_ids, orphan_ids, csv_ids, rag_path, rag_ids, not_in_rag

def test_collection(root):
    import csv
    root = Path(root).resolve()
    from collections import Counter
    import time
    engine = load_recognizer(root)
    collection = engine['collection']
    mapping = engine['id_mapping']
    def canonical(value):
        return mapping.get(value, value) if value else None
    expected = {}
    reference_hashes = {row['sha256'] for row in collection['rows']}
    for row in collection['rows']:
        path = inside(root / 'dataset', 'manifests/' + row['image'])
        expected[path] = (canonical(row['artifact_id']), 'reference')
    for name in ['validation.json', 'test.json', 'tutankhamun_test.json']:
        path = root / 'dataset/manifests' / name
        if path.is_file():
            for row in read(path):
                image = inside(root / 'dataset', 'manifests/' + row['image'])
                if image not in expected:
                    expected[image] = (canonical(row.get('artifact_id')), 'held_out')

    paths = set(expected)
    paths.update(path.resolve() for path in (root / 'dataset/images').rglob('*')
                 if path.is_file() and path.suffix.lower() in {'.jpg','.jpeg','.png','.webp'})
    output = root / 'results'
    output.mkdir(exist_ok=True)
    fields = ['image','group','expected_id','predicted_id','status','passed','seconds','error']
    counts = Counter()
    results = []
    started = time.perf_counter()
    with (output / 'all_images_test.csv').open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for number, path in enumerate(sorted(paths), 1):
            truth, group = expected.get(path, (None, 'unlabelled'))
            row = dict.fromkeys(fields, '')
            row.update(image=str(path.relative_to(root)), group=group, expected_id=truth or '')
            start = time.perf_counter()
            try:

                if group != 'reference' and digest(path) in reference_hashes:
                    group = row['group'] = 'reference_copy'
                prediction = predict_file(engine, path)
                guessed = canonical(prediction['story'].get('artifact_id'))
                row.update(predicted_id=guessed or '', status=prediction['collection_status'])
                if group in {'reference','held_out'}:
                    row['passed'] = (guessed == truth) if truth else prediction['collection_status'] == 'not_found'
                    counts[group + ('_passed' if row['passed'] else '_failed')] += 1
            except Exception as error:
                row.update(status='error', error=str(error))
                counts['errors'] += 1
                if group in {'reference','held_out'}:
                    row['passed'] = False
                    counts[group + '_failed'] += 1
            row['seconds'] = round(time.perf_counter() - start, 3)
            counts[group + '_total'] += 1
            results.append(row)
            writer.writerow(row)
            stream.flush()
            if number % 25 == 0 or number == len(paths):
                print(f'Tested {number}/{len(paths)}', flush=True)

    records, visual_ids, orphan_ids, csv_ids, rag_path, rag_ids, not_in_rag = check_rag_ids(root, engine)
    report = {
        'total_images': len(paths), 'counts': dict(counts),
        'metadata_records':len(records), 'indexed_objects':len(visual_ids),
        'reference_images':len(collection['rows']),
        'objects_without_visual_reference':len(csv_ids - visual_ids),
        'orphan_visual_ids':orphan_ids,
        'visual_ids_outside_csv':sorted(visual_ids - csv_ids) if csv_ids else [],
        'rag_catalog_checked':rag_path.is_file(),
        'visual_ids_missing_from_rag':not_in_rag,
        'rag_id_coverage_complete':bool(rag_ids) and not not_in_rag and not orphan_ids,
        'seconds':round(time.perf_counter() - started, 2),
        'note':'Reference matches only check integrity. Held-out photos are a small previously used set. Unlabelled photos are not scored. RAG generation and retrieval need separate integration tests.'
    }
    save(output / 'all_images_test_summary.json', report)
    print('Reference checks:', counts['reference_passed'], '/', counts['reference_total'])
    print('Held-out checks:', counts['held_out_passed'], '/', counts['held_out_total'])
    print('Errors:', counts['errors'])
    print('Indexed IDs missing from current RAG:', len(not_in_rag))
    print('Saved:', output / 'all_images_test.csv')
    return report

def test_identity_cases(root=ROOT, engine=None):
    import csv
    import time
    root = Path(root).resolve()
    engine = load_recognizer(root) if engine is None else engine
    manifest = read(root / "dataset/manifests/identity_evaluation.json")
    if digest(root / "model/references.json") != manifest["reference_manifest_sha256"]:
        raise ValueError("The visual reference set changed. Review the evaluation manifest before testing.")
    reference_hashes = {row["sha256"] for row in engine["collection"]["rows"]}
    with (root.parent / "RAG/Dataset.csv").open(encoding="utf-8-sig", newline="") as stream:
        rag_ids = {row.get("canonical_id") or row["id"] for row in csv.DictReader(stream)}
    missing_ids = sorted(set(engine["collection"]["catalog"]) - rag_ids)
    results = []
    started = time.perf_counter()
    for index, sample in enumerate(manifest["samples"], 1):
        path = inside(root, sample["path"])
        if digest(path) != sample["sha256"] or sample["sha256"] in reference_hashes:
            raise ValueError("Evaluation image changed or overlaps the reference set: " + sample["path"])
        expected = sample["expected_id"]
        if expected and expected not in engine["collection"]["catalog"]:
            raise ValueError("Expected artifact no longer has a reference: " + expected)
        clock = time.perf_counter()
        try:
            prediction = predict_file(engine, path)
            decision = prediction["collection_status"]
            predicted = prediction["story"].get("artifact_id")
            correct = decision == "possible_match" and predicted == expected if expected else decision == "not_found"
            error = None
        except Exception as exception:
            decision, predicted, correct = "error", None, False
            error = type(exception).__name__ + ": " + str(exception)
        results.append({**sample, "decision": decision, "predicted_id": predicted,
                        "correct": correct, "error": error, "seconds": round(time.perf_counter() - clock, 3)})
        if index % 10 == 0 or index == len(manifest["samples"]):
            print("Tested", index, "/", len(manifest["samples"]), flush=True)
    metrics = {}
    for partition in ["validation", "test"]:
        known = [row for row in results if row["partition"] == partition and row["expected_id"]]
        unknown = [row for row in results if row["partition"] == partition and not row["expected_id"]]
        metrics[partition] = {
            "known_images": len(known), "known_correctly_accepted": sum(row["correct"] for row in known),
            "known_rejected": sum(row["decision"] == "not_found" for row in known),
            "known_wrongly_accepted": sum(row["decision"] == "possible_match" and not row["correct"] for row in known),
            "unknown_images": len(unknown), "unknown_correctly_rejected": sum(row["correct"] for row in unknown),
            "unknown_false_matches": sum(row["decision"] == "possible_match" for row in unknown)
        }
    failures = sum(not row["correct"] for row in results)
    summary = {"model_version": engine["collection"]["config"]["model_version"],
               "config_sha256": digest(root / "model/config.json"),
               "rejection_policy": "experimental" if engine["collection"].get("rejection_gate") else "legacy",
               "evaluation_manifest_sha256": digest(root / "dataset/manifests/identity_evaluation.json"),
               "metrics": metrics, "errors": sum(row["error"] is not None for row in results),
               "indexed_ids_missing_from_rag": missing_ids, "total_images": len(results),
               "failed_cases": failures, "seconds": round(time.perf_counter() - started, 3),
               "status": "needs_review" if failures or missing_ids else "passed_this_small_set",
               "scope": manifest["scope"], "rejection_tuned": engine["collection"]["config"]["rejection_tuned"]}
    save(root / "results/identity_test_cases.json", results)
    save(root / "results/identity_test_summary.json", summary)
    for partition, values in metrics.items():
        print(partition, "known accepted correctly:", values["known_correctly_accepted"], "/", values["known_images"],
              "| unknown rejected:", values["unknown_correctly_rejected"], "/", values["unknown_images"])
    print("Errors:", summary["errors"])
    print("Review needed:", summary["status"])
    print("Saved:", root / "results/identity_test_summary.json")
    return summary

def audit_reference_coverage(root=ROOT):
    import json
    import hashlib
    from pathlib import Path
    root = Path(root)
    reference_path = root / "model/references.json"
    references = json.loads(reference_path.read_text(encoding="utf-8"))
    by_object = {}
    by_image = {}
    for row in references:
        artifact_id = row.get("artifact_id", "")
        image_hash = row.get("sha256", "")
        if not isinstance(artifact_id, str) or not artifact_id.strip():
            raise ValueError("A reference image has no valid artifact ID.")
        if not isinstance(image_hash, str) or not image_hash.strip():
            raise ValueError("A reference image has no image checksum.")
        by_object.setdefault(artifact_id, set()).add(image_hash)
        by_image.setdefault(image_hash, set()).add(artifact_id)
    single_view = sorted(key for key, images in by_object.items() if len(images) == 1)
    conflicts = [sorted(ids) for ids in by_image.values() if len(ids) > 1]
    counts = {}
    for images in by_object.values():
        number = len(images)
        counts[number] = counts.get(number, 0) + 1
    report = {
        "reference_images": len(references),
        "indexed_identities": len(by_object),
        "single_view_identities": len(single_view),
        "single_view_fraction": len(single_view) / len(by_object) if by_object else 0.0,
        "multiview_identities": len(by_object) - len(single_view),
        "view_count_distribution": counts,
        "single_view_ids": single_view,
        "same_image_multiple_ids": conflicts,
        "references_sha256": hashlib.sha256(reference_path.read_bytes()).hexdigest(),
        "scope": "Reference-file coverage, not recognition accuracy. Different files can show the same angle. One view cannot verify recognition of unseen sides.",
    }
    output = root / "results/reference_coverage.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Indexed objects:", report["indexed_identities"])
    print("Objects with one reference image:", report["single_view_identities"])
    print("Objects with multiple reference images:", report["multiview_identities"])
    print("Images assigned to different IDs:", len(conflicts))
    print("Saved:", output)
    return report

def predict_category_file(recognizer, image_path):
    collection = recognizer["collection"]
    with Path(image_path).open("rb") as stream:
        image = decode(stream.read(10 * 1024 * 1024 + 1))
    if (collection["root"] / "model/category_fusion.pt").is_file():
        analysis = predict_category_image(collection, image, top_gallery_score=1.0)
        top = analysis["candidates"][0]
        return {
            "category": top["category"],
            "confidence": top["confidence"],
            "candidates": analysis["candidates"],
            "supported_categories": [item["category"] for item in analysis["candidates"]],
            "architecture": analysis["architecture"],
            "scope": "Classification among four catalog types",
            "identity_confirmed": False,
        }
    saved = torch.load(collection["root"] / "model/category_story.pt", map_location="cpu", weights_only=True)
    network = nn.Sequential(nn.Linear(384, 128), nn.ReLU(), nn.Dropout(.3), nn.Linear(128, 4))
    network.load_state_dict(saved["layers"])
    network.eval()
    if collection["encoder"] is None:
        collection["encoder"] = load_encoder(collection["root"])
    features = encode_images(collection["encoder"], [image])
    with torch.no_grad():
        normalized = (torch.from_numpy(features) - saved["mean"]) / saved["std"]
        index = network(normalized).argmax(dim=1).item()
    return {"category": saved["classes"][index], "supported_categories": saved["classes"],
            "scope": "Classification among four catalog types", "identity_confirmed": False}

from .common import canonical_id, check_current_data, file_hash, find_record, record_sources, team_result


def load_image_search(team):

    check_current_data(team)
    recognizer = load_recognizer(team["root"] / "CV")
    collection = recognizer["collection"]
    positions = defaultdict(list)
    by_image_id = {}
    for index, row in enumerate(collection["rows"]):
        identifier = canonical_id(row["artifact_id"], team["mapping"])
        positions[identifier].append(index)
        by_image_id[row["image_id"]] = row
    return {"source_fingerprint": team["fingerprint"], "collection": collection,
            "positions": positions, "by_image_id": by_image_id, "recognizer": recognizer}

def check_image_search(team, index, top_k):
    check_current_data(team)
    if index["source_fingerprint"] != team["fingerprint"]:
        raise ValueError("Reload the image index after changing the dataset.")
    if isinstance(top_k, bool) or not isinstance(top_k, int) or not 1 <= top_k <= 10:
        raise ValueError("top_k must be an integer from 1 to 10.")

def image_item(team, reference, similarity=None):
    identifier = canonical_id(reference["artifact_id"], team["mapping"])
    record = team["records"][identifier]
    path = (team["root"] / "CV/dataset/manifests" / reference["image"]).resolve()
    if not path.is_relative_to((team["root"] / "CV/dataset").resolve()):
        raise ValueError("Invalid reference image path.")
    return {"artifact_id": identifier, "title": record["name"], "similarity": similarity,
            "reference_image_id": reference["image_id"],
            "image_path": path.relative_to(team["root"]).as_posix(),
            "image_url": reference.get("url", ""), "sources": record_sources(record),
            "license": reference.get("license", ""),
            "reference_review_status": reference.get("review_status", "unknown")}

def similar_images(team, index, artifact_id, top_k=5):
    check_image_search(team, index, top_k)
    record = find_record(team, artifact_id)
    if record is None:
        return team_result(team, "image_search", "not_found", artifact_id, results=[])
    identifier = record["id"]
    seed_positions = index["positions"].get(identifier, [])
    if not seed_positions:
        return team_result(team, "image_search", "no_reference_images", identifier, results=[])
    collection = index["collection"]
    vectors = collection["embeddings"]
    scores = np.full(len(vectors), -2, dtype=np.float32)
    for start in range(0, len(seed_positions), 16):
        query_vectors = vectors[seed_positions[start:start + 16]]
        scores = np.maximum(scores, np.dot(vectors, query_vectors.T).max(axis=1))
    ranked = []
    for other, positions in index["positions"].items():
        if other == identifier:
            continue
        best_position = max(positions, key=lambda position: scores[position])
        ranked.append((float(scores[best_position]), other, best_position))
    ranked.sort(key=lambda item: (-item[0], item[1]))
    results = []
    for score, other, position in ranked[:top_k]:
        results.append(image_item(team, collection["rows"][position], round(score, 6)))
    return team_result(team, "image_search", "ok", identifier, results=results,
                       relationship="visual_similarity_only", score_meaning="Cosine similarity, not an identity probability.")

def search_photo(team, index, image_path, top_k=5):
    check_image_search(team, index, top_k)
    prediction = predict_file(index["recognizer"], image_path, top_k)
    status = prediction["collection_status"]
    results = []
    if status == "exact_reference":
        identifier = canonical_id(prediction["story"]["artifact_id"], team["mapping"])
        image_hash = file_hash(Path(image_path))
        for reference in index["collection"]["rows"]:
            if reference["sha256"] == image_hash:
                results.append(image_item(team, reference))
                break
    elif status == "possible_match":
        identifier = canonical_id(prediction["story"]["artifact_id"], team["mapping"])
        for candidate in prediction["visual_matches"]["candidates"]:
            reference = index["by_image_id"][candidate["reference_image_id"]]
            results.append(image_item(team, reference, candidate["similarity"]))
    else:
        identifier = None
    return team_result(team, "image_search", status, identifier, results=results,
                       notice=prediction["story"]["notice"],
                       actions=prediction["actions"], model_version=prediction["visual_matches"]["model_version"])


CLASSES = ["Coffins", "Documents and Texts", "Statues", "Stelae"]


class MatchGate(nn.Module):
    def __init__(self, hidden):
        super().__init__()
        self.network = nn.Sequential(nn.Linear(2, hidden), nn.ReLU(), nn.Linear(hidden, 1)) if hidden else nn.Sequential(nn.Linear(2, 1))

    def forward(self, values):
        return self.network(values).squeeze(1)

def prepare_expanded_gate_data(cv_root, data_folder):
    import hashlib
    import json
    from pathlib import Path
    import numpy as np

    root = Path(cv_root)
    folder = Path(data_folder)
    protocol = json.loads((folder / "protocol.json").read_text(encoding="utf-8"))
    candidates_path = folder / "reference_candidates.json"
    files = [(root / "model/references.json", protocol["reference_sha256"]),
             (root / "model/embeddings.npy", protocol["embeddings_sha256"]),
             (root / "assets/dinov2_vits14_pretrain.pth", protocol["encoder_sha256"]),
             (candidates_path, protocol["reference_candidates_sha256"])]
    for path, expected in files:
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError("Experiment input changed: " + str(path))
    samples = protocol["development"]
    train_ids = {row["artifact_id"] for row in samples if row["split"] == "train"}
    validation_ids = {row["artifact_id"] for row in samples if row["split"] == "validation"}
    if train_ids & validation_ids or (train_ids | validation_ids) & set(protocol["test_artifact_ids"]):
        raise ValueError("Artifact IDs must not overlap between splits.")
    if any(row["split"] not in {"train", "validation"} for row in samples):
        raise ValueError("Test photos must not enter feature preparation for training.")
    cache_path = folder / "image_features.npz"
    cache = {}
    if cache_path.exists():
        with np.load(cache_path, allow_pickle=False) as stored:
            if str(stored["encoder_sha256"]) != protocol["encoder_sha256"]:
                raise ValueError("Feature cache belongs to a different image encoder.")
            cache = {key: stored[key] for key in stored.files if key != "encoder_sha256"}
    cache_changed = False
    encoder = None

    def features_for(path, expected, rotations):
        nonlocal encoder, cache_changed
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("Photo changed: " + str(path))
        cache_key = expected + "_" + str(len(rotations))
        if cache_key in cache:
            values = cache[cache_key]
        else:
            if encoder is None:
                encoder = load_encoder(root)
            picture = decode(data)
            values = encode_images(encoder, [picture.rotate(angle, expand=True) for angle in rotations])
            cache[cache_key] = values
            cache_changed = True
        if values.shape != (len(rotations), 384) or not np.isfinite(values).all():
            raise ValueError("Invalid cached image features.")
        return values

    references = json.loads((root / "model/references.json").read_text(encoding="utf-8"))
    additions = json.loads(candidates_path.read_text(encoding="utf-8"))
    added = [features_for(root / "dataset/images/met_reviewed" / (row["image_id"] + ".jpg"), row["sha256"], [0]) for row in additions]
    vectors = np.vstack([np.load(root / "model/embeddings.npy", allow_pickle=False)] + added)
    labels = np.array([row["artifact_id"] for row in references + additions])
    hashes = np.array([row["sha256"] for row in references + additions])
    identifiers, codes = np.unique(labels, return_inverse=True)
    rows, excluded = [], []
    for number, sample in enumerate(samples, 1):
        path = root / sample["image"] if sample["origin"] == "old_gallery_holdout" else root / "dataset/images/met_holdout" / (sample["image_id"] + ".jpg")
        query = features_for(path, sample["sha256"], [0, 90, 180, 270])
        scores = (vectors @ query.T).max(axis=1)
        duplicates = (scores >= .985) | (hashes == sample["sha256"])
        scores[duplicates] = -2
        same = labels == sample["artifact_id"]
        for kind in ["known", "simulated_unknown"]:
            if kind == "known" and not np.any(same & ~duplicates):
                excluded.append({"artifact_id": sample["artifact_id"], "split": sample["split"], "reason": "No distinct same-identity reference after near-duplicate exclusion"})
                continue
            values = scores.copy()
            if kind == "simulated_unknown":
                values[same] = -2
            grouped = np.full(len(identifiers), -2., dtype=np.float32)
            np.maximum.at(grouped, codes, values)
            top = np.argsort(-grouped, kind="stable")[:2]
            correct = kind == "known" and str(identifiers[top[0]]) == sample["artifact_id"]
            rows.append({"artifact_id": sample["artifact_id"], "split": sample["split"], "image_sha256": sample["sha256"],
                         "origin": sample["origin"], "kind": kind, "top_id": str(identifiers[top[0]]),
                         "features": [float(grouped[top[0]]), float(grouped[top[0]] - grouped[top[1]])],
                         "correct_identity": bool(correct), "label": int(correct)})
        if number % 50 == 0:
            print("Prepared images:", number, "/", len(samples))
    protocol_hash = hashlib.sha256((folder / "protocol.json").read_bytes()).hexdigest()
    result = {"rows": rows, "excluded": excluded, "protocol_sha256": protocol_hash,
              "reference_sha256": protocol["reference_sha256"], "candidate_sha256": protocol["reference_candidates_sha256"], "future_test_not_scored": True}
    output = folder / "development_features.json"
    output.write_text(json.dumps(result, indent=2))
    extraction = {"protocol_sha256": protocol_hash, "development_sha256": hashlib.sha256(output.read_bytes()).hexdigest()}
    (folder / "extraction.json").write_text(json.dumps(extraction, indent=2))
    if cache_changed:
        np.savez_compressed(cache_path, encoder_sha256=np.array(protocol["encoder_sha256"]), **cache)
    return result


def train_rejection_gate(data_folder, output_folder, max_epochs=200):
    import copy
    import hashlib
    import json
    from pathlib import Path

    import numpy as np
    import torch
    from torch import nn

    stage = Path(data_folder)
    output = Path(output_folder)
    if type(max_epochs) is not int or max_epochs < 1:
        raise ValueError("max_epochs must be a positive integer")
    if output.exists():
        raise ValueError('Choose a new output folder for each training run.')
    extraction = json.loads((stage / "extraction.json").read_text(encoding="utf-8"))
    assert extraction["development_sha256"] == hashlib.sha256((stage / "development_features.json").read_bytes()).hexdigest()
    development = json.loads((stage / "development_features.json").read_text(encoding="utf-8"))
    rows = development["rows"]
    protocol = json.loads((stage / "protocol.json").read_text(encoding="utf-8")) if (stage / "protocol.json").exists() else {}
    expanded = protocol.get("schema") == "expanded_gallery_gate_v2"
    if expanded and hashlib.sha256((stage / "protocol.json").read_bytes()).hexdigest() != extraction["protocol_sha256"]:
        raise ValueError("Training protocol changed after feature extraction.")
    if not rows or any(row["split"] not in {"train", "validation"} for row in rows):
        raise ValueError("Training input must contain only training and validation rows.")
    training = [row for row in rows if row["split"] == "train"]
    validation = [row for row in rows if row["split"] == "validation"]
    train_ids = {row["artifact_id"] for row in training}
    validation_ids = {row["artifact_id"] for row in validation}
    if not training or not validation or train_ids & validation_ids:
        raise ValueError("Training and validation must contain different artifact IDs.")
    if (train_ids | validation_ids) & set(protocol.get("test_artifact_ids", [])):
        raise ValueError("Test artifacts must stay outside model fitting.")
    if any(row["label"] != int(row["kind"] == "known" and row["correct_identity"]) for row in rows):
        raise ValueError("Incorrect gate target labels.")
    if any(not any(row["kind"] == kind for row in items) for items in [training, validation] for kind in ["known", "simulated_unknown"]):
        raise ValueError("Each split needs known and simulated-unknown examples.")
    torch.set_num_threads(2)
    torch.manual_seed(42)
    x_train = np.array([row["features"] for row in training], dtype=np.float32)
    x_val = np.array([row["features"] for row in validation], dtype=np.float32)
    if x_train.shape[1:] != (2,) or x_val.shape[1:] != (2,) or not np.isfinite(x_train).all() or not np.isfinite(x_val).all():
        raise ValueError("Gate inputs must be two finite scores per example.")
    output.mkdir(parents=True)
    mean, scale = x_train.mean(axis=0), np.maximum(x_train.std(axis=0), 1e-6)
    train_x = torch.tensor((x_train - mean) / scale)
    val_x = torch.tensor((x_val - mean) / scale)
    train_y = torch.tensor([row["label"] for row in training], dtype=torch.float32)
    val_y = torch.tensor([row["label"] for row in validation], dtype=torch.float32)

    def metrics(items, accepted):
        known = [index for index, row in enumerate(items) if row["kind"] == "known"]
        unknown = [index for index, row in enumerate(items) if row["kind"] != "known"]
        good = sum(bool(accepted[index]) and items[index]["correct_identity"] for index in known)
        rejected = sum(not bool(accepted[index]) for index in unknown)
        total_accepted = sum(bool(value) for value in accepted)
        return {"known_images": len(known), "unknown_images": len(unknown),
                "known_top1_correct": sum(items[index]["correct_identity"] for index in known),
                "known_correctly_accepted": good, "known_acceptance": good / len(known),
                "unknown_correctly_rejected": rejected, "unknown_rejection": rejected / len(unknown),
                "known_wrongly_accepted": sum(bool(accepted[index]) and not items[index]["correct_identity"] for index in known),
                "accepted_precision": good / total_accepted if total_accepted else 0,
                "accepted_count": total_accepted,
                "known_coverage": sum(bool(accepted[index]) for index in known) / len(known)}

    def quality(values):
        return (min(values["known_acceptance"], values["unknown_rejection"]),
                (values["known_acceptance"] + values["unknown_rejection"]) / 2,
                -values["known_wrongly_accepted"])


    history = {}
    candidates = []
    selective_candidates = []
    for hidden in [0, 8]:
        torch.manual_seed(42)
        model = MatchGate(hidden)
        optimizer = torch.optim.Adam(model.parameters(), lr=0.01)
        loss_function = nn.BCEWithLogitsLoss()
        best_loss = float("inf")
        best_state = None
        stale = 0
        epochs = []
        for epoch in range(1, max_epochs + 1):
            model.train()
            permutation = torch.randperm(len(train_x))
            for batch in permutation.split(64):
                optimizer.zero_grad()
                loss = loss_function(model(train_x[batch]), train_y[batch])
                loss.backward()
                optimizer.step()
            model.eval()
            with torch.inference_mode():
                train_loss = float(loss_function(model(train_x), train_y))
                val_loss = float(loss_function(model(val_x), val_y))
            epochs.append({"epoch": epoch, "train_loss": train_loss, "validation_loss": val_loss})
            if val_loss < best_loss - 1e-5:
                best_loss, best_state, stale, best_epoch = val_loss, copy.deepcopy(model.state_dict()), 0, epoch
            else:
                stale += 1
            if stale >= 25:
                break
        model.load_state_dict(best_state)
        model.eval()
        with torch.inference_mode():
            scores = model(val_x).sigmoid().numpy()
        best = None
        selective = None
        for threshold in np.linspace(0.05, 0.95, 181):
            measured = metrics(validation, scores >= threshold)
            if best is None or quality(measured) > quality(best["validation"]):
                best = {"threshold": float(threshold), "validation": measured}
            if measured["accepted_precision"] >= 0.8 and measured["unknown_rejection"] >= 0.8:
                if selective is None or measured["known_correctly_accepted"] > selective["validation"]["known_correctly_accepted"]:
                    selective = {"threshold": float(threshold), "validation": measured}
        layers = [{"weight": layer.weight.detach().numpy().tolist(), "bias": layer.bias.detach().numpy().tolist()}
                  for layer in model.network if isinstance(layer, nn.Linear)]
        name = "linear" if hidden == 0 else "mlp_2_8_1"
        candidate = {"type": "neural", "name": name, "mean": mean.tolist(), "scale": scale.tolist(),
                     "layers": layers, "best_epoch": best_epoch, "epochs": len(epochs),
                     "parameters": sum(parameter.numel() for parameter in model.parameters()), **best}
        history[name] = epochs
        candidates.append(candidate)
        if selective:
            selective_candidates.append({**candidate, **selective, "operating_point": "precision_guarded_lower_coverage"})
        print(name, "validation", best["validation"], flush=True)
    if not expanded:
        best_rule = None
        selective_rule = None
        for minimum in np.arange(0.55, 0.951, 0.01):
            for gap in np.arange(0, 0.151, 0.005):
                measured = metrics(validation, (x_val[:, 0] >= minimum) & (x_val[:, 1] >= gap))
                if best_rule is None or quality(measured) > quality(best_rule["validation"]):
                    best_rule = {"type": "rule", "name": "similarity_and_margin", "minimum": float(minimum),
                                 "margin": float(gap), "validation": measured}
                if measured["accepted_precision"] >= 0.8 and measured["unknown_rejection"] >= 0.8:
                    if selective_rule is None or measured["known_correctly_accepted"] > selective_rule["validation"]["known_correctly_accepted"]:
                        selective_rule = {"type": "rule", "name": "similarity_and_margin", "minimum": float(minimum),
                                          "margin": float(gap), "validation": measured,
                                          "operating_point": "precision_guarded_lower_coverage"}
        candidates.append(best_rule)
        if selective_rule:
            selective_candidates.append(selective_rule)
    selected = max(candidates, key=lambda candidate: quality(candidate["validation"]))
    report = {"schema": "identity_gate_v1", "selected": selected, "candidates": candidates,
              "baseline_validation": metrics(validation, x_val[:, 0] >= 0.8139381408691406),
              "split_counts": {"train": len(training), "validation": len(validation)},
              "excluded_known": development["excluded"], "test_used_for_selection": False,
              "protocol_sha256": extraction["protocol_sha256"], "development_sha256": extraction["development_sha256"],
              "scope": "Decision gate trained on catalog gallery-holdout pairs. Output is a decision score, not a calibrated probability of identity.",
              "release": "pending_separate_test"}
    report["selective_candidates"] = selective_candidates
    report["selective_candidate"] = max(selective_candidates, key=lambda item: (item["validation"]["known_correctly_accepted"], item["validation"]["accepted_precision"])) if selective_candidates else None
    report["selection_amendment_before_test"] = "Development retrieval misses many opposite-side views. Also evaluate a separately labeled precision-guarded operating point: validation accepted precision >=0.80 and unknown rejection >=0.80, maximize correct acceptance. This does not meet the original >80% known-recall goal; coverage must be reported."
    if expanded:
        report["schema"] = "expanded_gallery_gate_v2"
        report["selected"] = report["selective_candidate"]
        report["selection_amendment_before_test"] = "Precision-guarded selection fixed in protocol before fitting; historical rule candidates excluded."
        report["future_test_artifact_ids"] = protocol["test_artifact_ids"]
        report["scope"] = protocol["scope"]
        report["reference_sha256"] = protocol["reference_sha256"]
        report["reference_candidates_sha256"] = protocol["reference_candidates_sha256"]
    (output / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")
    (output / "selection.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("Selected on validation:", report["selected"], flush=True)
    return report

class IdentityProjector(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(nn.Linear(384, 512), nn.ReLU(), nn.Linear(512, 384))
        nn.init.zeros_(self.layers[-1].weight)
        nn.init.zeros_(self.layers[-1].bias)

    def forward(self, values):
        return nn.functional.normalize(values + self.layers(values), dim=1)

def train_identity_projector(root, output_folder, epochs=100):
    import copy
    from threadpoolctl import threadpool_limits
    root = Path(root)
    output = Path(output_folder)
    if type(epochs) is not int or epochs < 1:
        raise ValueError("epochs must be a positive integer")
    if output.exists():
        raise ValueError("Choose a new run folder.")
    protocol = json.loads((root / "model/identity_projector_trial/protocol.json").read_text(encoding="utf-8"))
    reference_folder = root / protocol.get("reference_folder", "model")
    for filename, key in [("references.json", "reference_sha256"), ("embeddings.npy", "embedding_sha256")]:
        if hashlib.sha256((reference_folder / filename).read_bytes()).hexdigest() != protocol[key]:
            raise ValueError("The gallery changed. Review the training protocol first.")
    references = json.loads((reference_folder / "references.json").read_text(encoding="utf-8"))
    vectors = np.load(reference_folder / "embeddings.npy", allow_pickle=False)
    labels = np.array([row["artifact_id"] for row in references])
    groups = {key: np.flatnonzero(labels == key) for key in set(labels)}
    train_ids = protocol["training_ids"]
    validation_ids = protocol["validation_ids"]
    if set(train_ids) & set(validation_ids + protocol["test_ids"] + protocol.get("final_test_ids", [])):
        raise ValueError("Artifact identities overlap between splits.")
    queries = [min(groups[key], key=lambda index: hashlib.sha256(("query:" + references[index]["sha256"]).encode()).hexdigest()) for key in validation_ids]
    original = vectors @ vectors[queries].T
    duplicates = original >= 0.985
    for column, query in enumerate(queries):
        duplicates[query, column] = True

    def correct_count(scores):
        values = scores.copy()
        values[duplicates] = -2
        return int(sum(labels[values.argmax(axis=0)] == np.array(validation_ids)))

    torch.set_num_threads(2)
    torch.manual_seed(23)
    rng = np.random.default_rng(23)
    model = IdentityProjector()
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.0003, weight_decay=0.001)
    tensor = torch.tensor(vectors)
    baseline = correct_count(original)
    best = {"validation_correct": baseline, "epoch": 0, "blend": 0.0, "type": "residual512"}
    best_state = copy.deepcopy(model.state_dict())
    history = []
    with threadpool_limits(limits=2):
        for epoch in range(1, epochs + 1):
            model.train()
            order = rng.permutation(len(train_ids))
            losses = []
            for start in range(0, len(train_ids), 32):
                indices = []
                for number in order[start:start + 32]:
                    indices.extend(rng.choice(groups[train_ids[number]], 2, replace=False).tolist())
                features = model(tensor[indices])
                scores = features @ features.T / 0.1
                scores.fill_diagonal_(-1e9)
                targets = torch.arange(len(indices)) ^ 1
                loss = nn.functional.cross_entropy(scores, targets)
                optimizer.zero_grad()
                loss.backward()
                optimizer.step()
                losses.append(float(loss.detach()))
            row = {"epoch": epoch, "loss": float(np.mean(losses))}
            if epoch % 10 == 0 or epoch == epochs:
                model.eval()
                with torch.inference_mode():
                    projected = model(tensor).numpy()
                learned = projected @ projected[queries].T
                measurements = []
                for blend in [0.25, 0.5, 0.75, 1.0]:
                    correct = correct_count((1 - blend) * original + blend * learned)
                    measurements.append({"blend": blend, "correct": correct})
                    if correct > best["validation_correct"]:
                        best = {"validation_correct": correct, "epoch": epoch, "blend": blend, "type": "residual512"}
                        best_state = copy.deepcopy(model.state_dict())
                row["validation"] = measurements
                print("Epoch", epoch, "best validation:", best["validation_correct"], "/", len(validation_ids))
            history.append(row)
    output.mkdir(parents=True)
    torch.save(best_state, output / "best.pt")
    (output / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")
    selection = {"selected": best, "baseline_validation_correct": baseline, "epochs": epochs,
                 "parameters": sum(parameter.numel() for parameter in model.parameters()),
                 "test_used_for_selection": False, "deployment": "not_performed"}
    (output / "selection.json").write_text(json.dumps(selection, indent=2), encoding="utf-8")
    return selection

class ArtifactCNN(nn.Module):
    def __init__(self, number_of_classes):
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(3, 16, 3, padding=1), nn.BatchNorm2d(16), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(16, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(32, 64, 3, padding=1), nn.BatchNorm2d(64), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(64, 96, 3, padding=1), nn.BatchNorm2d(96), nn.ReLU(), nn.MaxPool2d(2),
            nn.AdaptiveAvgPool2d((2, 2))
        )
        self.classifier = nn.Sequential(nn.Flatten(), nn.Linear(96 * 2 * 2, 128),
                                        nn.ReLU(), nn.Dropout(0.25), nn.Linear(128, number_of_classes))

    def forward(self, images):
        return self.classifier(self.features(images))


class CategoryMLP(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(
            nn.Linear(384, 128),
            nn.ReLU(),
            nn.Dropout(0.3),
            nn.Linear(128, 4)
        )

    def forward(self, features):
        return self.layers(features)


class ChannelGate(nn.Module):
    def __init__(self, channels, reduction=4):
        super().__init__()
        hidden = max(8, channels // reduction)
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.layers = nn.Sequential(
            nn.Flatten(),
            nn.Linear(channels, hidden),
            nn.ReLU(),
            nn.Linear(hidden, channels),
            nn.Sigmoid(),
        )

    def forward(self, x):
        weights = self.layers(self.pool(x)).unsqueeze(-1).unsqueeze(-1)
        return x * weights


class ResidualConvBlock(nn.Module):
    def __init__(self, in_channels, out_channels, stride=1):
        super().__init__()
        self.conv1 = nn.Conv2d(in_channels, out_channels, 3, stride=stride, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(out_channels)
        self.conv2 = nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(out_channels)
        self.gate = ChannelGate(out_channels)
        self.act = nn.ReLU()
        if stride != 1 or in_channels != out_channels:
            self.shortcut = nn.Sequential(
                nn.Conv2d(in_channels, out_channels, 1, stride=stride, bias=False),
                nn.BatchNorm2d(out_channels),
            )
        else:
            self.shortcut = nn.Identity()

    def forward(self, x):
        out = self.act(self.bn1(self.conv1(x)))
        out = self.gate(self.bn2(self.conv2(out)))
        return self.act(out + self.shortcut(x))


class ArtifactResNet(nn.Module):
    def __init__(self, num_classes=4):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv2d(3, 32, 3, stride=2, padding=1, bias=False),
            nn.BatchNorm2d(32),
            nn.ReLU(),
            nn.MaxPool2d(2),
        )
        self.stage1 = ResidualConvBlock(32, 64, stride=1)
        self.stage2 = ResidualConvBlock(64, 96, stride=2)
        self.stage3 = ResidualConvBlock(96, 144, stride=2)
        self.stage4 = ResidualConvBlock(144, 192, stride=1)
        self.avg_pool = nn.AdaptiveAvgPool2d(1)
        self.max_pool = nn.AdaptiveMaxPool2d(1)
        self.head = nn.Sequential(
            nn.Linear(384, 128),
            nn.BatchNorm1d(128),
            nn.ReLU(),
            nn.Dropout(0.25),
            nn.Linear(128, num_classes),
        )

    def extract_features(self, images):
        x = self.stem(images)
        x = self.stage1(x)
        x = self.stage2(x)
        x = self.stage3(x)
        x = self.stage4(x)
        avg_feat = self.avg_pool(x).flatten(1)
        max_feat = self.max_pool(x).flatten(1)
        return torch.cat([avg_feat, max_feat], dim=1)

    def forward(self, images):
        return self.head(self.extract_features(images))


class CategoryFusionNet(nn.Module):
    def __init__(self, num_classes=4):
        super().__init__()
        self.vit_trunk = nn.Sequential(
            nn.Linear(384, 160),
            nn.LayerNorm(160),
            nn.GELU(),
            nn.Dropout(0.25),
        )
        self.cnn_branch = nn.Sequential(
            nn.Linear(384, 96),
            nn.LayerNorm(96),
            nn.GELU(),
            nn.Dropout(0.35),
            nn.Linear(96, 160),
        )
        nn.init.zeros_(self.cnn_branch[4].weight)
        nn.init.zeros_(self.cnn_branch[4].bias)
        self.gate = nn.Sequential(
            nn.Linear(320, 160),
            nn.Sigmoid(),
        )
        self.head = nn.Sequential(
            nn.LayerNorm(160),
            nn.Dropout(0.2),
            nn.Linear(160, num_classes),
        )

    def forward(self, vit_features, cnn_features):
        v = self.vit_trunk(vit_features)
        c = self.cnn_branch(cnn_features)
        g = self.gate(torch.cat([v, c], dim=1))
        fused = v + 0.5 * g * c
        return self.head(fused)


class FeatureChannelGate(nn.Module):
    def __init__(self, dim=384, reduction=4):
        super().__init__()
        self.layers = nn.Sequential(
            nn.LayerNorm(dim),
            nn.Linear(dim, dim // reduction),
            nn.GELU(),
            nn.Linear(dim // reduction, dim),
            nn.Sigmoid(),
        )
        nn.init.zeros_(self.layers[3].weight)
        nn.init.zeros_(self.layers[3].bias)

    def forward(self, x):
        return x * (0.5 + self.layers(x))


class ArtifactMetricNet(nn.Module):
    def __init__(self, dim=384, bottleneck=384, dropout=0.25):
        super().__init__()
        self.gate = FeatureChannelGate(dim, reduction=4)
        self.block = nn.Sequential(
            nn.LayerNorm(dim),
            nn.Linear(dim, bottleneck),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(bottleneck, dim),
        )
        nn.init.zeros_(self.block[4].weight)
        nn.init.zeros_(self.block[4].bias)

    def forward(self, values):
        gated = self.gate(values)
        out = gated + self.block(gated)
        return nn.functional.normalize(out, dim=1)


class OpenSetGateNet(nn.Module):
    def __init__(self, in_features=9, hidden=32):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Linear(in_features, hidden),
            nn.LayerNorm(hidden),
            nn.GELU(),
        )
        self.res = nn.Sequential(
            nn.Linear(hidden, hidden),
            nn.GELU(),
            nn.Dropout(0.15),
            nn.Linear(hidden, hidden),
        )
        self.out = nn.Linear(hidden, 1)

    def forward(self, x):
        h = self.stem(x)
        h = h + self.res(h)
        return self.out(h).squeeze(1)
