"""Extraction du texte d'un CV (PDF ou DOCX).

PDF : pdfminer.six reconstruit l'ordre de lecture à partir de la position des blocs de texte
(gère les CV en deux colonnes faits avec Canva, Word, etc.). pypdf sert de solution de secours.
"""
import io

from docx import Document
from pdfminer.high_level import extract_text as pdfminer_extract
from pdfminer.layout import LAParams
from pypdf import PdfReader

PDF = "application/pdf"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
MIN_CHARS = 200          # en dessous : probablement un PDF scanné (image), illisible sans OCR


class ExtractionError(Exception):
    """Le fichier ne contient pas de texte exploitable."""


def _pdf_text(data: bytes) -> str:
    try:
        text = pdfminer_extract(io.BytesIO(data), laparams=LAParams(line_margin=0.5, boxes_flow=0.5))
        if len(text.strip()) >= MIN_CHARS:
            return text
    except Exception:
        pass
    reader = PdfReader(io.BytesIO(data))                       # secours
    return "\n".join((page.extract_text() or "") for page in reader.pages)


def _docx_text(data: bytes) -> str:
    doc = Document(io.BytesIO(data))
    parts = [p.text for p in doc.paragraphs]
    for table in doc.tables:                                    # beaucoup de CV DOCX utilisent des tableaux
        for row in table.rows:
            seen = []
            for cell in row.cells:                              # les cellules fusionnées se répètent
                if cell.text not in seen:
                    seen.append(cell.text)
            parts.append("\n".join(seen))
    return "\n".join(parts)


def extract_text(data: bytes, mime_type: str) -> str:
    if mime_type == PDF:
        text = _pdf_text(data)
    elif mime_type == DOCX:
        text = _docx_text(data)
    else:
        raise ExtractionError(f"Type de fichier non supporté : {mime_type}")

    text = text.replace("\x0c", "\n")                           # sauts de page pdfminer
    text = "\n".join(line.rstrip() for line in text.splitlines())
    if len(text.strip()) < MIN_CHARS:
        raise ExtractionError("Texte illisible ou trop court (PDF scanné ?). Exporte le CV en PDF texte.")
    return text
