from __future__ import annotations

import textwrap


def render_text_pdf(lines: list[str]) -> bytes:
    """Render a small, searchable, dependency-free PDF report using Helvetica."""
    wrapped: list[str] = []
    for line in lines:
        wrapped.extend(textwrap.wrap(str(line), width=88, break_long_words=True) or [""])
    pages = [wrapped[index:index + 46] for index in range(0, max(1, len(wrapped)), 46)]

    objects: list[bytes] = []

    def add(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog_id = add(b"")
    pages_id = add(b"")
    font_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    page_ids: list[int] = []
    content_ids: list[int] = []
    for page_lines in pages:
        content_parts = [b"BT", b"/F1 10 Tf", b"48 750 Td", b"14 TL"]
        for line in page_lines:
            safe = line.encode("cp1252", errors="replace").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")
            content_parts.extend((b"(" + safe + b") Tj", b"T*"))
        content_parts.append(b"ET")
        stream = b"\n".join(content_parts)
        content_ids.append(add(b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream"))
        page_ids.append(add(b""))

    kids = b" ".join(f"{page_id} 0 R".encode("ascii") for page_id in page_ids)
    objects[catalog_id - 1] = b"<< /Type /Catalog /Pages " + str(pages_id).encode("ascii") + b" 0 R >>"
    objects[pages_id - 1] = b"<< /Type /Pages /Kids [" + kids + b"] /Count " + str(len(page_ids)).encode("ascii") + b" >>"
    for page_id, content_id in zip(page_ids, content_ids, strict=True):
        objects[page_id - 1] = (
            b"<< /Type /Page /Parent " + str(pages_id).encode("ascii") +
            b" 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 " +
            str(font_id).encode("ascii") + b" 0 R >> >> /Contents " +
            str(content_id).encode("ascii") + b" 0 R >>"
        )

    output = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for number, body in enumerate(objects, start=1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n".encode("ascii"))
        output.extend(body)
        output.extend(b"\nendobj\n")
    xref_offset = len(output)
    output.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    output.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    output.extend(f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode("ascii"))
    return bytes(output)
