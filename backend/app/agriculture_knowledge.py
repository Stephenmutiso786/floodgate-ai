from __future__ import annotations

import hashlib
import re
import codecs
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.integrations import validate_endpoint_url
from app.models import AgricultureKnowledgeSource, utcnow


MAX_SOURCE_BYTES = 1024 * 1024 * 1024
MAX_SOURCE_TEXT = 40_000
MAX_CONTEXT_SOURCES = 4
MAX_CONTEXT_CHARS = 1_800


class _VisiblePageText(HTMLParser):
    """Extract visible text and the document title from public HTML."""

    _skip_tags = {"script", "style", "noscript", "svg", "canvas", "iframe", "template"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.in_title = False
        self.title_parts: list[str] = []
        self.text_parts: list[str] = []
        self.text_length = 0
        self.title_length = 0

    def _append_visible_text(self, data: str) -> None:
        remaining = MAX_SOURCE_TEXT - self.text_length
        if remaining > 0 and data:
            clipped = data[:remaining]
            self.text_parts.append(clipped)
            self.text_length += len(clipped)

    def handle_starttag(self, tag: str, attrs) -> None:
        tag = tag.lower()
        if tag in self._skip_tags:
            self.skip_depth += 1
        elif tag == "title":
            self.in_title = True

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in self._skip_tags and self.skip_depth:
            self.skip_depth -= 1
        elif tag == "title":
            self.in_title = False
        elif tag in {"p", "div", "li", "article", "section", "br", "h1", "h2", "h3", "tr"}:
            self._append_visible_text("\n")

    def handle_data(self, data: str) -> None:
        if self.in_title:
            remaining = 200 - self.title_length
            if remaining > 0:
                clipped = data[:remaining]
                self.title_parts.append(clipped)
                self.title_length += len(clipped)
        if not self.skip_depth:
            self._append_visible_text(data)


def _safe_error_message(error: Exception) -> str:
    if isinstance(error, HTTPException):
        return str(error.detail)[:400]
    if isinstance(error, httpx.TimeoutException):
        return "The public page took too long to respond."
    if isinstance(error, httpx.HTTPStatusError):
        return f"The public page returned HTTP {error.response.status_code}."
    if isinstance(error, httpx.HTTPError):
        return "The public page could not be reached. Check the URL and try again."
    return f"The page could not be read ({type(error).__name__})."


async def fetch_public_source(url: str) -> dict[str, str]:
    """Fetch a bounded public HTTPS HTML/text page without forwarding credentials."""
    current_url = validate_endpoint_url(url.strip())
    parts = urlsplit(current_url)
    current_url = urlunsplit((parts.scheme, parts.netloc, parts.path or "/", parts.query, ""))
    headers = {
        "Accept": "text/html, text/plain;q=0.9",
        "User-Agent": "FLOOD-GATE agricultural knowledge fetcher/1.0",
    }

    async with httpx.AsyncClient(timeout=httpx.Timeout(60.0), follow_redirects=False) as client:
        for redirect_count in range(4):
            validate_endpoint_url(current_url)
            async with client.stream("GET", current_url, headers=headers) as response:
                if response.status_code in {301, 302, 303, 307, 308}:
                    location = response.headers.get("location")
                    if not location or redirect_count >= 3:
                        raise HTTPException(status_code=422, detail="The source redirected too many times.")
                    current_url = validate_endpoint_url(urljoin(current_url, location))
                    continue
                response.raise_for_status()
                content_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                if content_type not in {"text/html", "application/xhtml+xml", "text/plain"}:
                    raise HTTPException(status_code=415, detail="Only public HTML and plain-text pages are supported.")
                content_length = response.headers.get("content-length")
                if content_length and content_length.isdigit() and int(content_length) > MAX_SOURCE_BYTES:
                    raise HTTPException(status_code=413, detail="The source page is larger than the 1 GB limit.")
                encoding = response.encoding or "utf-8"
                try:
                    decoder = codecs.getincrementaldecoder(encoding)(errors="replace")
                except LookupError:
                    decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
                page_bytes = 0
                plain_parts: list[str] = []
                plain_length = 0
                parser = _VisiblePageText() if content_type != "text/plain" else None
                async for chunk in response.aiter_bytes(chunk_size=64 * 1024):
                    page_bytes += len(chunk)
                    if page_bytes > MAX_SOURCE_BYTES:
                        raise HTTPException(status_code=413, detail="The source page is larger than the 1 GB limit.")
                    decoded = decoder.decode(chunk)
                    if parser is not None:
                        if parser.text_length < MAX_SOURCE_TEXT:
                            parser.feed(decoded)
                    else:
                        remaining = MAX_SOURCE_TEXT - plain_length
                        if remaining > 0:
                            clipped = decoded[:remaining]
                            plain_parts.append(clipped)
                            plain_length += len(clipped)
                tail = decoder.decode(b"", final=True)
                if parser is not None:
                    if parser.text_length < MAX_SOURCE_TEXT:
                        parser.feed(tail)
                    parser.close()
                else:
                    remaining = MAX_SOURCE_TEXT - plain_length
                    if remaining > 0 and tail:
                        plain_parts.append(tail[:remaining])
                    raw_text = "".join(plain_parts)
                if content_type == "text/plain":
                    title = urlsplit(current_url).hostname or "Public source"
                    extracted = raw_text
                else:
                    title = " ".join(" ".join(parser.title_parts).split())[:200]
                    extracted = "\n".join(line.strip() for line in "".join(parser.text_parts).splitlines()
                                           if line.strip())
                extracted = re.sub(r"[ \t]+", " ", extracted)
                extracted = extracted[:MAX_SOURCE_TEXT]
                if len(extracted.strip()) < 80:
                    raise HTTPException(status_code=422, detail="The page did not contain enough readable text to index.")
                return {"url": str(response.url), "title": title or (urlsplit(current_url).hostname or "Public source"),
                        "text": extracted, "sha256": hashlib.sha256(extracted.encode("utf-8")).hexdigest()}
    raise HTTPException(status_code=422, detail="The source page could not be fetched.")


async def refresh_knowledge_source(db: Session, source: AgricultureKnowledgeSource) -> bool:
    source.last_checked_at = utcnow()
    try:
        fetched = await fetch_public_source(source.url)
    except Exception as error:
        source.status = "failed"
        source.last_error = _safe_error_message(error)
        source.updated_at = utcnow()
        return False
    source.title = fetched["title"][:200]
    source.text_content = fetched["text"]
    source.content_sha256 = fetched["sha256"]
    source.fetched_url = fetched["url"][:2000]
    source.last_fetched_at = utcnow()
    source.last_error = None
    source.status = "ready"
    source.updated_at = utcnow()
    return True


def relevant_knowledge_sources(db: Session, category: str) -> list[dict[str, str]]:
    rows = db.scalars(select(AgricultureKnowledgeSource).where(
        AgricultureKnowledgeSource.enabled.is_(True),
        AgricultureKnowledgeSource.status == "ready",
        AgricultureKnowledgeSource.category.in_([category, "general"]),
    ).order_by(AgricultureKnowledgeSource.last_fetched_at.desc(),
               AgricultureKnowledgeSource.id.desc()).limit(MAX_CONTEXT_SOURCES)).all()
    return [{"title": row.title, "url": row.fetched_url or row.url,
             "content": row.text_content[:MAX_CONTEXT_CHARS]} for row in rows]


def knowledge_source_public(source: AgricultureKnowledgeSource) -> dict[str, object]:
    return {
        "id": source.id,
        "title": source.title,
        "url": source.url,
        "fetched_url": source.fetched_url,
        "category": source.category,
        "status": source.status,
        "enabled": source.enabled,
        "text_length": len(source.text_content or ""),
        "preview": (source.text_content or "")[:600],
        "last_checked_at": source.last_checked_at,
        "last_fetched_at": source.last_fetched_at,
        "last_error": source.last_error,
        "created_at": source.created_at,
    }
