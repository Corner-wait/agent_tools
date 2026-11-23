"""Export supplied reference metadata to a link DOCX and individual RIS files.

Usage: python export_reference_links_and_ris.py references.json --out-dir export

This helper works offline. Link verification must be supplied explicitly with
verified=true, verification_status="verified", or a per-link *_verified field.
Absent verification is recorded as unverified; it is never inferred from a DOI
or URL. Unverified links remain blank in the review document, while supplied
URLs are preserved in the RIS and manifest with their verification status.
"""
from __future__ import annotations

import argparse
import csv
import html
import json
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile


TYPE_MAP = {
    "journal": "JOUR", "article": "JOUR", "期刊": "JOUR", "期刊论文": "JOUR",
    "book": "BOOK", "专著": "BOOK", "著作": "BOOK", "chapter": "CHAP",
    "book chapter": "CHAP", "专著章节": "CHAP", "thesis": "THES",
    "dissertation": "THES", "学位论文": "THES", "conference": "CONF",
    "conference paper": "CPAPER", "会议论文": "CPAPER", "proceedings": "CONF",
    "会议论文集": "CONF", "report": "RPRT", "报告": "RPRT", "patent": "PAT",
    "专利": "PAT", "standard": "STAND", "标准": "STAND", "web": "ELEC",
    "website": "ELEC", "网络文献": "ELEC",
}
RIS_TYPES = {"JOUR", "BOOK", "CHAP", "THES", "CONF", "CPAPER", "RPRT", "PAT", "STAND", "ELEC", "GEN"}
LINK_FIELDS = ("doi_url", "url", "fulltext_url")
FIELD_NAMES = ["number", "authors", "year", "title", "ris_file", "doi", "doi_url",
               "doi_url_status", "url", "url_status", "fulltext_url", "fulltext_url_status"]


def text(value: Any) -> str:
    """Keep each bibliographic value on one RIS/CSV line."""
    return " ".join(str(value if value is not None else "").split())


def authors(value: Any) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError("authors must be a list of names or a single author string")
    result = []
    for person in value:
        if isinstance(person, dict):
            family = text(person.get("family") or person.get("lastName"))
            given = text(person.get("given") or person.get("firstName") or person.get("initials"))
            name = ", ".join(part for part in (family, given) if part)
            name = name or text(person.get("name") or person.get("fullName"))
        elif isinstance(person, str):
            name = text(person)
        else:
            raise ValueError("each author must be a string or a name object")
        if name:
            result.append(name)
    return result


def normalize_doi(value: Any) -> str:
    doi = str(value or "").strip()
    doi = re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", doi, flags=re.I)
    if doi and not re.fullmatch(r"10\.\d{4,9}/\S+", doi):
        raise ValueError(f"invalid DOI: {doi!r}")
    return doi


def url(value: Any) -> str:
    candidate = str(value or "").strip()
    if not candidate:
        return ""
    parsed = urlsplit(candidate)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc or re.search(r"\s", candidate):
        raise ValueError(f"expected an absolute HTTP(S) URL: {candidate!r}")
    return candidate


def is_verified(value: Any) -> bool:
    return value is True or (isinstance(value, str) and value.strip().lower() in {"verified", "已核实", "已核验"})


def verification(record: dict[str, Any], field: str, present: bool) -> str:
    if not present:
        return "未提供"
    key = "doi" if field == "doi_url" else field
    if f"{key}_verified" in record:
        verified = is_verified(record[f"{key}_verified"])
    else:
        verified = is_verified(record.get("verified")) or is_verified(record.get("verification_status"))
    return "已核实（输入声明）" if verified else "未核实"


def prepare(records: Any) -> list[dict[str, Any]]:
    if not isinstance(records, list) or any(not isinstance(row, dict) for row in records):
        raise ValueError("input JSON must be an array of reference objects")
    prepared, numbers = [], set()
    for index, original in enumerate(records, 1):
        record = dict(original)
        number = record.get("number", index)
        if isinstance(number, bool) or not re.fullmatch(r"[1-9]\d*", str(number)):
            raise ValueError("reference number must be a positive integer")
        number = int(number)
        if number in numbers:
            raise ValueError(f"duplicate reference number: {number}")
        numbers.add(number)
        record["number"] = number
        record["authors"] = authors(record.get("authors"))
        record["doi"] = normalize_doi(record.get("doi"))
        record["doi_url"] = "https://doi.org/" + quote(record["doi"], safe="/():;._-") if record["doi"] else ""
        for field in ("url", "fulltext_url"):
            record[field] = url(record.get(field))
        for field in LINK_FIELDS:
            record[field + "_status"] = verification(record, field, bool(record[field]))
        name = "_".join((record["authors"][:1] or ["reference"]) + [text(record.get("year"))])
        name = re.sub(r'[^\w.-]+', "_", name, flags=re.UNICODE).strip("._")[:90] or "reference"
        record["ris_file"] = f"{number:03d}_{name}.ris"
        prepared.append(record)
    return sorted(prepared, key=lambda row: row["number"])


def ris(record: dict[str, Any]) -> str:
    source_type = text(record.get("type"))
    kind = source_type.upper() if source_type.upper() in RIS_TYPES else TYPE_MAP.get(source_type.lower(), "GEN")
    lines = [f"TY  - {kind}"]
    lines.extend(f"AU  - {name}" for name in record["authors"])
    for tag, key in (("TI", "title"), ("JO" if kind == "JOUR" else "T2", "journal"),
                     ("PY", "year"), ("DA", "date"), ("VL", "volume"), ("IS", "issue"),
                     ("AB", "abstract"), ("DO", "doi")):
        if value := text(record.get(key)):
            lines.append(f"{tag}  - {value}")
    pages = text(record.get("pages"))
    if pages:
        parts = re.split(r"\s*[-–—]\s*", pages, maxsplit=1)
        lines.append(f"SP  - {parts[0]}")
        if len(parts) == 2 and parts[1]:
            lines.append(f"EP  - {parts[1]}")
    seen = set()
    for field in LINK_FIELDS:
        if record[field] and record[field] not in seen:
            seen.add(record[field])
            lines.append(f"UR  - {record[field]}")
    lines.append("N1  - " + "; ".join(f"{field}: {record[field + '_status']}" for field in LINK_FIELDS))
    lines.append("ER  -")
    return "\n".join(lines) + "\n"


def build_docx(records: list[dict[str, Any]], output: Path) -> bool:
    try:
        from docx import Document
        from docx.oxml import OxmlElement
        from docx.oxml.ns import qn
        from docx.shared import Cm, Pt
    except ModuleNotFoundError as exc:
        if exc.name != "docx":
            raise
        return False
    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.top_margin = section.bottom_margin = section.right_margin = Cm(2.5)
    section.left_margin = Cm(3.2)
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Times New Roman", Pt(10.5)
    normal.element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:eastAsia"), "宋体")
    doc.add_heading("参考文献原文链接", level=0)
    doc.add_paragraph("本清单按输入元数据导出，脚本未联网核验。只有输入明确声明已核实的链接可点击，其他链接留空并注明核验状态。DOI 落地页不等同于开放全文。")
    for record in records:
        doc.add_heading(f"[{record['number']}] {text(record.get('title')) or '（未提供题名）'}", level=1)
        doc.add_paragraph("；".join(filter(None, (", ".join(record["authors"]), text(record.get("year")), text(record.get("journal"))))))
        doc.add_paragraph("DOI：" + (record["doi"] or "未提供"))
        for field, label in zip(LINK_FIELDS, ("DOI 落地页", "出版社或数据库页面", "开放全文链接")):
            paragraph = doc.add_paragraph(f"{label}：")
            status = record[field + "_status"]
            if record[field] and status.startswith("已核实"):
                hyperlink = OxmlElement("w:hyperlink")
                hyperlink.set(qn("r:id"), paragraph.part.relate_to(record[field], "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", is_external=True))
                run = OxmlElement("w:r")
                properties = OxmlElement("w:rPr")
                style = OxmlElement("w:rStyle")
                style.set(qn("w:val"), "Hyperlink")
                properties.append(style)
                run.append(properties)
                content = OxmlElement("w:t")
                content.text = record[field]
                run.append(content)
                hyperlink.append(run)
                paragraph._p.append(hyperlink)
                paragraph.add_run(f"（{status}）")
            else:
                paragraph.add_run(status)
    doc.save(output)
    return True


def build_html(records: list[dict[str, Any]], output: Path) -> None:
    sections = ['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>参考文献原文链接</title><body><h1>参考文献原文链接</h1><p>脚本未联网核验，核验状态来自输入。未核实的链接留空。</p>']
    for record in records:
        sections.append(f"<h2>[{record['number']}] {html.escape(text(record.get('title')) or '（未提供题名）')}</h2>")
        sections.append("<p>" + html.escape(", ".join(record["authors"]) + " " + text(record.get("year"))) + "</p>")
        for field in LINK_FIELDS:
            status = record[field + "_status"]
            content = html.escape(status)
            if record[field] and status.startswith("已核实"):
                escaped_url = html.escape(record[field], quote=True)
                content = f'<a href="{escaped_url}">{escaped_url}</a> ({content})'
            sections.append(f"<p>{field}: {content}</p>")
    sections.append("</body></html>")
    output.write_text("\n".join(sections), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("references", type=Path, help="UTF-8 JSON array of references")
    parser.add_argument("--out-dir", required=True, type=Path)
    args = parser.parse_args()
    records = prepare(json.loads(args.references.read_text(encoding="utf-8-sig")))
    args.out_dir.mkdir(parents=True, exist_ok=True)
    ris_dir = args.out_dir / "ris"
    ris_dir.mkdir(exist_ok=True)
    ris_files = []
    for record in records:
        path = ris_dir / record["ris_file"]
        path.write_text(ris(record), encoding="utf-8", newline="\n")
        ris_files.append(path)
    manifest = args.out_dir / "manifest.csv"
    with manifest.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELD_NAMES, extrasaction="ignore")
        writer.writeheader()
        for record in records:
            writer.writerow({**record, "authors": "; ".join(record["authors"])})
    archive = args.out_dir / "references_ris.zip"
    with ZipFile(archive, "w", ZIP_DEFLATED) as zipped:
        for path in ris_files:
            zipped.write(path, path.name)
        zipped.write(manifest, manifest.name)
    document = args.out_dir / "references_original_links.docx"
    if not build_docx(records, document):
        document = args.out_dir / "references_original_links.html"
        build_html(records, document)
        print("未安装 python-docx；已导出 HTML、CSV 和 RIS ZIP，未生成 Word。", file=sys.stderr)
    print(json.dumps({"count": len(records), "links": str(document), "manifest": str(manifest), "ris_zip": str(archive)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
