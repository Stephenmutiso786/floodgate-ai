from __future__ import annotations

import io
import os
import secrets
import subprocess
import tempfile
from datetime import timedelta
from pathlib import Path
from typing import Literal

from fastapi import HTTPException
from PIL import Image, ImageDraw, ImageEnhance, ImageFont, ImageOps, UnidentifiedImageError

MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_VIDEO_BYTES = 30 * 1024 * 1024
MAX_AUDIO_BYTES = 8 * 1024 * 1024
MAX_VIDEO_SECONDS = 60
WATERMARK = "FLOOD GATE"
PHOTO_FILTERS = {"original", "warm", "cool", "vivid", "mono", "soft"}
PHOTO_THEMES = {"classic", "sunset", "ocean", "earth", "rose"}
IMAGE_THEME_TINTS = {
    "classic": None,
    "sunset": (244, 119, 57),
    "ocean": (35, 127, 174),
    "earth": (91, 128, 71),
    "rose": (190, 78, 108),
}
VIDEO_FILTERS = {
    "original": None,
    "warm": "colorbalance=rs=0.06:gs=0.01:bs=-0.06",
    "cool": "colorbalance=rs=-0.04:gs=0.015:bs=0.07",
    "vivid": "eq=saturation=1.30:contrast=1.07",
    "mono": "hue=s=0",
    "soft": "eq=contrast=0.92:saturation=0.90",
}
VIDEO_THEMES = {
    "classic": None,
    "sunset": "colorbalance=rs=0.04:gs=0.01:bs=-0.04",
    "ocean": "colorbalance=rs=-0.035:gs=0.01:bs=0.055",
    "earth": "colorbalance=rs=0.015:gs=0.035:bs=-0.025",
    "rose": "colorbalance=rs=0.045:gs=-0.005:bs=0.025",
}


def _watermark_font(size: int) -> ImageFont.ImageFont:
    try:
        return ImageFont.truetype("DejaVuSans-Bold.ttf", size=size)
    except OSError:
        return ImageFont.load_default()


def _style_image(image: Image.Image, photo_filter: str, photo_theme: str) -> Image.Image:
    if photo_filter == "warm":
        image = Image.blend(image, Image.new("RGB", image.size, (255, 165, 82)), 0.12)
    elif photo_filter == "cool":
        image = Image.blend(image, Image.new("RGB", image.size, (84, 163, 220)), 0.10)
    elif photo_filter == "vivid":
        image = ImageEnhance.Color(image).enhance(1.32)
        image = ImageEnhance.Contrast(image).enhance(1.07)
    elif photo_filter == "mono":
        image = ImageOps.grayscale(image).convert("RGB")
    elif photo_filter == "soft":
        image = ImageEnhance.Color(image).enhance(0.88)
        image = ImageEnhance.Contrast(image).enhance(0.92)
    tint = IMAGE_THEME_TINTS[photo_theme]
    if tint:
        image = Image.blend(image, Image.new("RGB", image.size, tint), 0.08)
    return image


def _image_with_watermark(data: bytes, photo_filter: str, photo_theme: str) -> bytes:
    try:
        with Image.open(io.BytesIO(data)) as source:
            if source.format not in {"JPEG", "PNG", "WEBP"}:
                raise HTTPException(status_code=415, detail="Choose a JPEG, PNG, or WebP image.")
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail((1080, 1920), Image.Resampling.LANCZOS)
            image = _style_image(image, photo_filter, photo_theme)
            draw = ImageDraw.Draw(image, "RGBA")
            font = _watermark_font(max(18, image.width // 30))
            margin = max(12, image.width // 48)
            box = draw.textbbox((0, 0), WATERMARK, font=font, stroke_width=0)
            width, height = box[2] - box[0], box[3] - box[1]
            x, y = image.width - width - margin * 2, image.height - height - margin * 2
            draw.rounded_rectangle((x, y, x + width + margin * 2, y + height + margin * 2),
                                   radius=7, fill=(0, 0, 0, 145))
            draw.text((x + margin, y + margin), WATERMARK, fill=(255, 255, 255, 235), font=font)
            output = io.BytesIO()
            image.save(output, format="JPEG", quality=82, optimize=True, progressive=True)
            return output.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        if isinstance(error, HTTPException):
            raise error
        raise HTTPException(status_code=415, detail="The uploaded image could not be decoded safely.") from error


def _video_with_watermark(data: bytes, photo_filter: str, photo_theme: str) -> bytes:
    ffmpeg = os.environ.get("FFMPEG_BIN", "ffmpeg")
    if not data[4:8] == b"ftyp" and not data.startswith(b"\x1aE\xdf\xa3"):
        raise HTTPException(status_code=415, detail="The selected video is not a supported MP4, MOV, or WebM file.")
    try:
        with tempfile.TemporaryDirectory(prefix="floodgate-social-") as temp:
            source = Path(temp) / "upload.bin"
            target = Path(temp) / "watermarked.mp4"
            source.write_bytes(data)
            fontfile = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
            filters = [
                "scale=w='min(1080,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
            ]
            for style in (VIDEO_FILTERS[photo_filter], VIDEO_THEMES[photo_theme]):
                if style:
                    filters.append(style)
            filters.append(
                f"drawtext=fontfile={fontfile}:text='{WATERMARK}':fontcolor=white@0.92:fontsize=24:"
                "box=1:boxcolor=black@0.42:boxborderw=10:x=w-tw-18:y=h-th-18"
            )
            video_filter = ",".join(filters)
            subprocess.run([
                ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                "-t", str(MAX_VIDEO_SECONDS), "-vf", video_filter, "-c:v", "libx264",
                "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(target),
            ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=150)
            if not target.exists() or target.stat().st_size < 32:
                raise HTTPException(status_code=415, detail="The uploaded video could not be transcoded.")
            result = target.read_bytes()
            if len(result) > MAX_VIDEO_BYTES:
                raise HTTPException(status_code=413, detail="This video is too large after compression. Try a shorter clip.")
            return result
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail="Video processing is not installed on this server.") from error
    except subprocess.TimeoutExpired as error:
        raise HTTPException(status_code=422, detail="Video processing took too long. Try a shorter clip.") from error
    except subprocess.CalledProcessError as error:
        raise HTTPException(status_code=415, detail="The uploaded video could not be decoded or watermarked.") from error


def prepare_social_media(data: bytes, claimed_mime: str, media_kind: Literal["image", "video"],
                         *, photo_filter: str = "original", photo_theme: str = "classic",
                         story: bool = False) -> tuple[bytes, str]:
    if photo_filter not in PHOTO_FILTERS or photo_theme not in PHOTO_THEMES:
        raise HTTPException(status_code=422, detail="Choose an available photo filter and post theme.")
    if story and (photo_filter != "original" or photo_theme != "classic"):
        raise HTTPException(status_code=422, detail="Story photo effects are not available yet.")
    if media_kind == "image":
        if len(data) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="Images must be 15 MB or smaller before compression.")
        return _image_with_watermark(data, photo_filter, photo_theme), "image/jpeg"
    if claimed_mime not in {"video/mp4", "video/quicktime", "video/webm"}:
        raise HTTPException(status_code=415, detail="Choose an MP4, MOV, or WebM video.")
    if len(data) > MAX_VIDEO_BYTES:
        raise HTTPException(status_code=413, detail="Videos must be 30 MB or smaller before compression.")
    result = _video_with_watermark(data, photo_filter, photo_theme)
    return result, "video/mp4"
