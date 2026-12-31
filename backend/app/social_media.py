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
from PIL import Image, ImageDraw, ImageFont, ImageOps, UnidentifiedImageError

MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_VIDEO_BYTES = 30 * 1024 * 1024
MAX_VIDEO_SECONDS = 60
WATERMARK = "FLOOD GATE"


def _watermark_font(size: int) -> ImageFont.ImageFont:
    try:
        return ImageFont.truetype("DejaVuSans-Bold.ttf", size=size)
    except OSError:
        return ImageFont.load_default()


def _image_with_watermark(data: bytes) -> bytes:
    try:
        with Image.open(io.BytesIO(data)) as source:
            if source.format not in {"JPEG", "PNG", "WEBP"}:
                raise HTTPException(status_code=415, detail="Choose a JPEG, PNG, or WebP image.")
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail((1080, 1920), Image.Resampling.LANCZOS)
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


def _video_with_watermark(data: bytes) -> bytes:
    ffmpeg = os.environ.get("FFMPEG_BIN", "ffmpeg")
    if not data[4:8] == b"ftyp" and not data.startswith(b"\x1aE\xdf\xa3"):
        raise HTTPException(status_code=415, detail="The selected video is not a supported MP4, MOV, or WebM file.")
    try:
        with tempfile.TemporaryDirectory(prefix="floodgate-social-") as temp:
            source = Path(temp) / "upload.bin"
            target = Path(temp) / "watermarked.mp4"
            source.write_bytes(data)
            fontfile = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
            video_filter = (
                "scale=w='min(1080,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,"
                f"drawtext=fontfile={fontfile}:text='{WATERMARK}':fontcolor=white@0.92:fontsize=24:"
                "box=1:boxcolor=black@0.42:boxborderw=10:x=w-tw-18:y=h-th-18"
            )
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
                         *, story: bool = False) -> tuple[bytes, str]:
    if media_kind == "image":
        if len(data) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="Images must be 15 MB or smaller before compression.")
        return _image_with_watermark(data), "image/jpeg"
    if claimed_mime not in {"video/mp4", "video/quicktime", "video/webm"}:
        raise HTTPException(status_code=415, detail="Choose an MP4, MOV, or WebM video.")
    if len(data) > MAX_VIDEO_BYTES:
        raise HTTPException(status_code=413, detail="Videos must be 30 MB or smaller before compression.")
    result = _video_with_watermark(data)
    return result, "video/mp4"
