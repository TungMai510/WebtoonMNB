#!/usr/bin/env python3
"""One-time, resumable migration of the current Luân Giới chapter to Cloudflare.

Requires Python 3.10+ and Pillow:
    python -m pip install -r scripts/requirements-migrate.txt

Set WEBTOON_API_URL and WEBTOON_ADMIN_EMAIL. The password is prompted securely
unless WEBTOON_ADMIN_PASSWORD is set. Run from the repository root.
"""
from __future__ import annotations

import argparse
import getpass
import hashlib
import io
import json
import mimetypes
import os
import re
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from PIL import Image, ImageOps

TITLE = "Luân Giới: Mặt Nạ Bạc"
DESCRIPTION = """Hắn giết người với tốc độ nhanh như cắt, mạnh mẽ và quyết đoán như đại bàng, lẩn trốn và ẩn thân còn hơn cả sói.

Hắn lạnh lùng và tàn độc với lũ quan ăn trên ngồi trốc, khinh miệt những kẻ dùng tiền bạc để chà đạp mạng sống, nhưng lại chưa bao giờ lạm sát người vô tội.

Mỗi lần xuất hiện, hắn đều mang chiếc mặt nạ cười trắng toát che kín gương mặt, chỉ để lộ mái tóc bạc nổi bật giữa màn đêm.

Người đầu tiên gọi hắn là "Mặt Nạ Bạc" chính là thám tử lừng danh Nguyễn Minh Khang. Từ đó, cái tên ấy trở thành nỗi ám ảnh của cả Đông Thành.

Ít ai ngờ rằng, dưới chiếc mặt nạ ấy... lại chỉ là một học sinh bình thường.

— Trích Nhật Báo Đại Nam, số 25, phát hành ngày 29 tháng 5 năm Luân Lịch 880."""
CHAPTER_TITLE = "Chương 1"
CHAPTER_DESCRIPTION = "Khởi đầu của Luân Giới"
MAX_FILE_BYTES = 15 * 1024 * 1024
MAX_BATCH_BYTES = 70 * 1024 * 1024


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def optimize_webp(source: bytes, max_width: int) -> bytes:
    with Image.open(io.BytesIO(source)) as opened:
        image = ImageOps.exif_transpose(opened)
        image.load()
        if image.width > max_width:
            new_height = max(1, round(image.height * max_width / image.width))
            image = image.resize((max_width, new_height), Image.Resampling.LANCZOS)
        # WebP supports dimensions up to 16383 pixels.
        if image.height > 16000:
            new_width = max(1, round(image.width * 16000 / image.height))
            image = image.resize((new_width, 16000), Image.Resampling.LANCZOS)
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGBA" if "transparency" in image.info else "RGB")
        output = io.BytesIO()
        image.save(output, format="WEBP", quality=88, method=6)
        result = output.getvalue()
        if not result:
            raise RuntimeError("Không tạo được ảnh WebP.")
        if len(result) > MAX_FILE_BYTES:
            raise RuntimeError("Ảnh WebP sau tối ưu vẫn vượt quá giới hạn 15 MB.")
        return result


def request_bytes(url: str, data: bytes, headers: dict[str, str], method: str = "POST") -> bytes:
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=180) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"API trả về HTTP {exc.code}: {detail}") from exc


def api_json(base: str, path: str, token: str, payload: dict | None = None, method: str = "GET") -> dict | list:
    data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {"Accept": "application/json", "Authorization": f"Bearer {token}"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    raw = request_bytes(base + path, data, headers, method)
    return json.loads(raw.decode("utf-8")) if raw else {}


def multipart(base: str, path: str, token: str, parts: list[tuple[str, str, str, bytes]]) -> dict | list:
    boundary = "----WebtoonMNB" + uuid.uuid4().hex
    body = bytearray()
    for field, filename, content_type, payload in parts:
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(
            f'Content-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'.encode()
        )
        body.extend(f"Content-Type: {content_type}\r\n\r\n".encode())
        body.extend(payload)
        body.extend(b"\r\n")
    body.extend(f"--{boundary}--\r\n".encode())
    raw = request_bytes(
        base + path,
        bytes(body),
        {
            "Authorization": f"Bearer {token}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Accept": "application/json",
        },
    )
    return json.loads(raw.decode("utf-8")) if raw else {}


def save_manifest(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def image_part(field: str, path: Path, data: bytes, mime: str | None = None):
    return (field, path.name, mime or mimetypes.guess_type(path.name)[0] or "application/octet-stream", data)


def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate Luân Giới: Mặt Nạ Bạc to Cloudflare D1/R2.")
    parser.add_argument("--source-root", type=Path, default=Path.cwd())
    parser.add_argument("--manifest", type=Path, default=Path(".data/cloudflare-migration.json"))
    parser.add_argument("--dry-run", action="store_true", help="Check and optimize source images without uploading.")
    args = parser.parse_args()

    root = args.source_root.resolve()
    cover_path = root / "Bìa Chính thức.png"
    chapter_dir = root / "Chương 1"
    page_paths = sorted(
        chapter_dir.glob("MNB_c1_t*.png"),
        key=lambda item: int(re.search(r"_t(\d+)\.png$", item.name).group(1)),
    ) if chapter_dir.exists() else []

    if not cover_path.is_file() or len(page_paths) != 32:
        raise RuntimeError(
            "Không tìm thấy đủ dữ liệu gốc: cần 'Bìa Chính thức.png' và đúng 32 ảnh "
            "Chương 1/MNB_c1_t1.png ... MNB_c1_t32.png."
        )

    print(f"Đã tìm thấy ảnh bìa và {len(page_paths)} trang truyện.")
    for path in [cover_path, *page_paths]:
        if path.stat().st_size > MAX_FILE_BYTES:
            raise RuntimeError(f"{path} vượt giới hạn 15 MB của Worker.")
    if args.dry_run:
        total_original = 0
        total_webp = 0
        for index, path in enumerate([cover_path, *page_paths]):
            original = path.read_bytes()
            webp = optimize_webp(original, 1600 if index == 0 else 2400)
            total_original += len(original)
            total_webp += len(webp)
            print(f"  {path.name}: {len(original):,} -> {len(webp):,} bytes WebP")
        print(f"Tổng: {total_original:,} bytes gốc; {total_webp:,} bytes WebP.")
        print("Dry-run hoàn tất. Không có dữ liệu nào được tải lên.")
        return 0

    base = os.environ.get("WEBTOON_API_URL", "").rstrip("/")
    email = os.environ.get("WEBTOON_ADMIN_EMAIL", "").strip()
    password = os.environ.get("WEBTOON_ADMIN_PASSWORD") or getpass.getpass("Cloudflare Studio password: ")
    if not base.startswith("https://") or not email or not password:
        raise RuntimeError("Cần WEBTOON_API_URL (https://...) và WEBTOON_ADMIN_EMAIL; mật khẩu được nhập khi chạy.")

    manifest_path = args.manifest.resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    if manifest and manifest.get("apiUrl") != base:
        raise RuntimeError("Manifest thuộc Worker URL khác. Không tiếp tục để tránh ghi nhầm dữ liệu.")
    manifest.setdefault("apiUrl", base)

    login_data = json.loads(request_bytes(
        base + "/api/auth/login",
        json.dumps({"email": email, "password": password}).encode(),
        {"Content-Type": "application/json", "Accept": "application/json"},
    ).decode("utf-8"))
    token = login_data["token"]

    if not manifest.get("comicId"):
        catalog = api_json(base, "/api/comics", token)
        if any(item.get("title") == TITLE for item in catalog):
            raise RuntimeError(
                "Đã có truyện cùng tên trên Worker nhưng chưa có manifest. "
                "Hãy kiểm tra Studio trước khi tiếp tục để tránh tạo bản trùng."
            )
        comic = api_json(base, "/api/comics", token, {
            "title": TITLE, "description": DESCRIPTION, "status": "draft",
        }, "POST")
        manifest["comicId"] = comic["id"]
        save_manifest(manifest_path, manifest)

    comic_id = manifest["comicId"]
    if not manifest.get("chapterId"):
        comic = api_json(base, f"/api/comics/{comic_id}", token)
        existing = next((item for item in comic.get("chapters", []) if item.get("title") == CHAPTER_TITLE), None)
        chapter = existing or api_json(base, f"/api/comics/{comic_id}/chapters", token, {
            "title": CHAPTER_TITLE, "description": CHAPTER_DESCRIPTION,
        }, "POST")
        manifest["chapterId"] = chapter["id"]
        save_manifest(manifest_path, manifest)

    chapter_id = manifest["chapterId"]
    cover_original = cover_path.read_bytes()
    cover_webp = optimize_webp(cover_original, 1600)
    if not manifest.get("coverUploaded"):
        comic = api_json(base, f"/api/comics/{comic_id}", token)
        if not comic.get("coverUrl"):
            multipart(base, f"/api/comics/{comic_id}/cover", token, [
                image_part("cover", cover_path, cover_original),
                image_part("coverWebp", cover_path.with_suffix(".webp"), cover_webp, "image/webp"),
            ])
        manifest["coverUploaded"] = True
        manifest["cover"] = {
            "originalSha256": digest(cover_original),
            "webpSha256": digest(cover_webp),
        }
        save_manifest(manifest_path, manifest)

    chapter = api_json(base, f"/api/comics/{comic_id}/chapters/{chapter_id}", token)
    existing_names = [page["originalName"] for page in chapter.get("pages", [])]
    expected_prefix = [path.name for path in page_paths[:len(existing_names)]]
    if existing_names != expected_prefix:
        raise RuntimeError(
            "Thứ tự ảnh đã có trên Worker không khớp với thứ tự nguồn. "
            "Dừng để tránh làm sai thứ tự chương."
        )

    manifest_pages = {item["originalName"]: item for item in manifest.get("pages", [])}
    batch: list[tuple[str, str, str, bytes]] = []
    batch_bytes = 0
    pending_metadata = []

    def upload_batch():
        nonlocal batch, batch_bytes, pending_metadata
        if not batch:
            return
        multipart(
            base,
            f"/api/comics/{comic_id}/chapters/{chapter_id}/pages",
            token,
            batch,
        )
        for item in pending_metadata:
            manifest_pages[item["originalName"]] = item
        manifest["pages"] = [manifest_pages[path.name] for path in page_paths if path.name in manifest_pages]
        save_manifest(manifest_path, manifest)
        batch = []
        batch_bytes = 0
        pending_metadata = []

    for index, path in enumerate(page_paths):
        original = path.read_bytes()
        webp = optimize_webp(original, 2400)
        metadata = {
            "chapterId": chapter_id,
            "originalName": path.name,
            "originalSha256": digest(original),
            "webpSha256": digest(webp),
        }
        if index < len(existing_names):
            manifest_pages[path.name] = metadata
            continue

        pair_size = len(original) + len(webp)
        if pair_size > MAX_BATCH_BYTES:
            raise RuntimeError(f"Ảnh {path.name} vượt giới hạn batch.")
        if batch and (len(pending_metadata) >= 20 or batch_bytes + pair_size > MAX_BATCH_BYTES):
            upload_batch()
        batch.extend([
            image_part("images", path, original),
            image_part("imagesWebp", path.with_suffix(".webp"), webp, "image/webp"),
        ])
        batch_bytes += pair_size
        pending_metadata.append(metadata)

    upload_batch()
    manifest["pages"] = [manifest_pages[path.name] for path in page_paths]
    save_manifest(manifest_path, manifest)

    verification = api_json(
        base,
        f"/api/admin/comics/{comic_id}/verify",
        token,
        {"cover": manifest["cover"], "pages": manifest["pages"]},
        "POST",
    )
    if not verification.get("ok"):
        raise RuntimeError("Kiểm tra R2 thất bại: " + "; ".join(verification.get("issues", [])))

    api_json(base, f"/api/comics/{comic_id}", token, {
        "title": TITLE, "description": DESCRIPTION, "status": "published",
    }, "PATCH")
    manifest["verified"] = True
    save_manifest(manifest_path, manifest)
    print(f"Migrate thành công: 1 truyện, 1 chương, {verification['verifiedPages']} trang.")
    print("Đã xác minh SHA-256 của ảnh gốc và WebP trên R2. Ảnh nguồn trong Git không bị thay đổi.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"LỖI: {exc}", file=sys.stderr)
        raise SystemExit(1)
