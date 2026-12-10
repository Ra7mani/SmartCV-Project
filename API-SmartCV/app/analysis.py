"""Analyse d'un CV (français ou anglais) : sections, contact, compétences, profil,
estimation de qualité et recommandations.

L'estimation de qualité est une HEURISTIQUE de complétude et de clarté sur 100 (règles explicites),
pas un score de machine learning et pas un score ATS.
"""
import re
import unicodedata
from datetime import date

from .textutils import clean_text, extract_skills


def norm(s: str) -> str:
    """Minuscules sans accents : 'ÉDUCATION' -> 'education'."""
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c)).lower().strip()


# ------------------------------------------------------------------ sections
# Ordre important : les titres les plus précis d'abord ("competences linguistiques" avant "competences").
HEADINGS = [
    ("languages", ["competences linguistiques", "langues", "languages", "language skills"]),
    ("soft_skills", ["competences transversales", "savoir-etre", "qualites", "soft skills", "interpersonal skills"]),
    ("contact", ["informations personnelles", "coordonnees", "contact", "personal information", "personal details"]),
    ("summary", ["profil professionnel", "profil", "resume", "a propos", "objectif", "summary", "professional summary",
                 "profile", "about me", "objective"]),
    ("experience", ["experiences professionnelles", "experience professionnelle", "experiences", "experience",
                    "parcours professionnel", "stages", "work experience", "professional experience", "employment",
                    "work history"]),
    ("education", ["education et formation", "education", "formations", "formation", "etudes", "diplomes", "cursus",
                   "academic background"]),
    ("certifications", ["certifications", "certification", "certificats", "certificates", "licenses"]),
    ("projects", ["projets", "projet", "projects", "academic projects", "realisations techniques"]),
    ("skills", ["competences techniques", "competences", "savoir-faire", "outils", "technical skills", "skills",
                "competencies", "tools"]),
    ("achievements", ["realisations", "distinctions", "prix", "achievements", "awards", "honors"]),
    ("interests", ["centres d'interet", "centres d’interet", "loisirs", "interests", "hobbies"]),
]
BULLET = re.compile(r"^\s*[•\-\*•▪●]")
SPACED = re.compile(r"^(?:\S ){2,}\S(?:\s{2,}(?:\S ){0,}\S)*$")


def unspace(line: str) -> str:
    """'E X P É R I E N C E  P R O F E S S I O N N E L L E' -> 'EXPÉRIENCE PROFESSIONNELLE' (titres Canva)."""
    raw = line.strip()
    if not SPACED.match(raw):
        return line
    return " ".join(w.replace(" ", "") for w in re.split(r"\s{2,}", raw))



def heading_of(line: str) -> str | None:
    """Une ligne est un titre si elle est courte et (en MAJUSCULES, ou ≤ 3 mots, ou se termine par ':')."""
    raw = line.strip()
    if not raw or BULLET.match(raw) or len(raw) > 60:
        return None
    words = raw.rstrip(":").split()
    is_title = (raw.isupper() and len(words) <= 6) or len(words) <= 3 or (raw.endswith(":") and len(words) <= 5)
    if not is_title:
        return None
    n = singular(norm(raw.rstrip(":").strip()))
    for key, names in HEADINGS:
        if any(n == singular(x) or n.startswith(singular(x) + " ") for x in names):
            return key
    return None


def singular(s: str) -> str:
    """'competence transversales' et 'competences transversale' -> 'competence transversale'."""
    return " ".join(w[:-1] if len(w) > 3 and w.endswith("s") else w for w in s.split())


def split_sections(text: str) -> tuple[dict[str, str], set[str]]:
    """Retourne (sections, titres trouvés). Les titres trouvés servent même si le texte
    d'une section est mal ordonné (PDF en colonnes)."""
    sections, current, buf, found = {}, "header", [], set()

    def flush():
        if buf:
            sections[current] = (sections.get(current, "") + "\n" + "\n".join(buf)).strip()

    for line in text.splitlines():
        line = unspace(line)
        key = heading_of(line)
        if key:
            flush(); current, buf = key, []
            found.add(key)
        else:
            buf.append(line)
    flush()
    return {k: v for k, v in sections.items() if v.strip()}, found


def list_items(section: str) -> list[str]:
    """Éléments d'une liste (puces, ou séparés par des virgules / points-virgules)."""
    items = []
    for line in section.splitlines():
        line = BULLET.sub("", line).strip()
        if not line:
            continue
        parts = re.split(r"[;,|]", line) if len(line) < 200 and line.count(",") >= 2 else [line]
        items += [p.strip() for p in parts if len(p.strip()) > 1]
    return items


# ------------------------------------------------------------------ contact
EMAIL = re.compile(r"[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[a-z]{2,6}(?![a-z])")
PHONE = re.compile(r"\(?\+?\d{1,3}\)?[\s.-]?(?:\d{2,4}[\s.-]?){2,5}\d{2,4}")
LINKS = {"linkedin": re.compile(r"linkedin\.com/[\w/-]+", re.I), "github": re.compile(r"github\.com/[\w-]+", re.I)}


def _clean_email(m, text: str, phone: str | None) -> str | None:
    """Retire les chiffres collés devant l'email par le PDF (fin du numéro de téléphone)."""
    if not m:
        return None
    email = m.group(0)
    lead = re.match(r"\d+(?=[A-Za-z])", email)
    if lead:
        digits = lead.group(0)
        phone_digits = re.sub(r"\D", "", phone or "")
        before = text[:m.start()]
        if (phone_digits and phone_digits.endswith(digits)) or re.search(r"\d[\s.-]?$", before):
            email = email[len(digits):]
    return email


def extract_contact(text: str) -> dict:
    head = text[:2000]
    phone = next((p.strip() for p in PHONE.findall(head)
                  if 8 <= len(re.sub(r"\D", "", p)) <= 15 and "/" not in p), None)
    email = _clean_email(EMAIL.search(text), text, phone)
    return {"email": email, "phone": phone,
            **{k: (m.group(0) if (m := r.search(text)) else None) for k, r in LINKS.items()}}


# ------------------------------------------------------------------ expérience, diplôme, chiffres
YEAR = re.compile(r"\b(19[89]\d|20[0-4]\d)\b")
PRESENT = re.compile(r"\b(present|présent|actuel(?:lement)?|aujourd'hui|à ce jour|a ce jour|now|current|today)\b", re.I)
EXPLICIT_YEARS = re.compile(r"(\d{1,2})\s*\+?\s*(?:ans|années|annees|years?|yrs)\s+(?:d['’]\s*)?(?:expérience|experience|of experience)", re.I)
BIRTH = re.compile(r"naissance|né le|née le|birth|born", re.I)


MONTHS = {
    1: r"janv(?:ier)?|jan(?:uary)?", 2: r"f[ée]v(?:r(?:ier)?)?|feb(?:ruary)?", 3: r"mars|mar(?:ch)?",
    4: r"avr(?:il)?|apr(?:il)?", 5: r"mai|may", 6: r"juin|june?", 7: r"juil(?:let)?|july?",
    8: r"ao[uû]t|aug(?:ust)?", 9: r"sept(?:embre)?|sep(?:tember)?", 10: r"oct(?:obre|ober)?",
    11: r"nov(?:embre|ember)?", 12: r"d[ée]c(?:embre)?|dec(?:ember)?"}
_MONTH = "(?:" + "|".join(f"(?P<m{k}>{v})" for k, v in MONTHS.items()) + r")\.?"          # avec groupes nommés
_MONTH_ANY = "(?:" + "|".join(MONTHS.values()) + r")\.?"                                     # sans groupes
_NUMDATE = r"(?:\d{1,2}\s*[/.-]\s*)?\d{1,2}\s*[/.-]\s*(?:19|20)\d{2}"                       # 10/07/2023, 07/2023
_POINT = rf"(?:{_NUMDATE}|(?:\b{_MONTH_ANY}\s*)?(?:19|20)\d{{2}})"
_PRESENT_ANY = PRESENT.pattern.replace("(", "(?:", 1)
RANGE = re.compile(rf"(?P<a>{_POINT})\s*(?:-|–|—|à|to|au)\s*(?P<b>{_POINT}|{_PRESENT_ANY})", re.I)
_MONTH_RE = re.compile(r"\b" + _MONTH, re.I)


def _to_month_index(s: str, default_month: int) -> int | None:
    s = s.strip()
    if PRESENT.fullmatch(s):
        t = date.today(); return t.year * 12 + t.month
    y = YEAR.search(s)
    if not y:
        return None
    num = re.fullmatch(r"(?:\d{1,2}\s*[/.-]\s*)?(\d{1,2})\s*[/.-]\s*(?:19|20)\d{2}", s)
    if num and 1 <= int(num.group(1)) <= 12:
        month = int(num.group(1))
    else:
        m = _MONTH_RE.search(s)
        month = next((int(k[1:]) for k, v in m.groupdict().items() if v), default_month) if m else default_month
    return int(y.group(0)) * 12 + month


def dated_periods(text: str, months_only: bool) -> list[tuple[int, int]]:
    """Périodes « mois année – mois année » (ou « – présent »). months_only : ignore « 2018 – 2022 »."""
    out = []
    for m in RANGE.finditer(text):
        a, b = m.group("a"), m.group("b")
        precise = lambda x: _MONTH_RE.search(x) or re.search(r"\d\s*[/.-]\s*(?:19|20)\d{2}", x) or PRESENT.search(x)
        if months_only and not (precise(a) and precise(b)):
            continue
        start, end = _to_month_index(a, 1), _to_month_index(b, 12)
        if start and end and 0 <= end - start <= 45 * 12:
            out.append((start, end))
    return out


def years_of_experience(text: str, experience_section: str) -> float:
    """1) « N ans d'expérience » écrit dans le CV ; 2) somme des périodes datées au mois (stages, emplois),
    chevauchements fusionnés ; 3) étendue des années de la section expérience. Les années de naissance,
    de formation (« 2018 – 2022 ») et de certification ne sont pas comptées."""
    explicit = [int(x) for x in EXPLICIT_YEARS.findall(text) if 0 < int(x) <= 45]
    if explicit:
        return float(max(explicit))
    periods = sorted(dated_periods(text, months_only=True))
    if periods:
        merged = [list(periods[0])]
        for a, b in periods[1:]:
            if a <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a, b])
        months = sum(b - a + 1 for a, b in merged)
        return round(months / 12, 1)
    years = [int(y) for y in YEAR.findall(experience_section)]
    if PRESENT.search(experience_section):
        years.append(date.today().year)
    return float(min(max(years) - min(years), 45)) if len(years) >= 2 else 0.0


EDU_LEVELS = [   # 0 = non détecté, 1 = bac+2/3, 2 = bac+5, 3 = doctorat
    (3, r"\b(ph\.?d|doctorat|doctorate|doctoral)\b"),
    (2, r"\b(master|mast[eè]re|msc|m\.sc|mba|ing[ée]nieur|engineering degree|dipl[oô]me d'ing[ée]nieur|bac\s*\+\s*5)\b"),
    (1, r"\b(licence|bachelor|bsc|b\.sc|bts|dut|brevet de technicien sup[ée]rieur|bac\s*\+\s*[23]|associate degree)\b"),
]


def education_level(text: str) -> int:
    for lvl, pat in EDU_LEVELS:
        if re.search(pat, text, re.I):
            return lvl
    return 0


METRIC = re.compile(r"\d+(?:[.,]\d+)?\s*(?:%|k€|m€|€|\$|k\b|x\b|fois|users|utilisateurs|clients|heures|hours|jours|days|"
                    r"personnes|people|techniciens|projets|projects)|\b(?!(?:19|20)\d{2}\b)\d{2,}\b", re.I)


DATES = re.compile(rf"{_NUMDATE}|\b(?:{_MONTH_ANY})\s*(?:19|20)\d{{2}}", re.I)


def count_metrics(text: str) -> int:
    """Résultats chiffrés : pourcentages, montants, volumes… (les dates et les années ne comptent pas)."""
    return len(METRIC.findall(DATES.sub(" ", text)))


SOFT_SKILLS = ["communication", "teamwork", "leadership", "problem solving", "autonomy", "adaptability", "creativity",
               "time management", "travail en équipe", "autonomie", "rigueur", "esprit d'équipe", "organisation",
               "adaptation", "gestion des priorités", "esprit d'analyse", "résolution de problèmes", "sens du service"]


# ------------------------------------------------------------------ analyse
def analyze_text(raw_text: str) -> dict:
    """Retourne un dict prêt à être inséré dans public.resume_analyses (sans resume_id / parser_version)."""
    text = clean_text(raw_text)
    sections, found = split_sections(raw_text)
    contact = extract_contact(raw_text)
    low = text.lower()

    lexicon_skills = sorted(extract_skills(raw_text))            # texte brut : garde « TypeScript », « MySQL »
    skill_items = list_items(sections.get("skills", "")) + list_items(sections.get("soft_skills", ""))
    soft = sorted({s for s in SOFT_SKILLS if s in low})
    exp_text = sections.get("experience", "")
    metrics = count_metrics(exp_text + "\n" + sections.get("projects", "") + "\n" + sections.get("achievements", ""))
    words = len(text.split())
    edu_text = sections.get("education", "") or text
    years = years_of_experience(raw_text, exp_text)
    n_skills = max(len(lexicon_skills), len(skill_items))
    has_dated_jobs = bool(dated_periods(raw_text, months_only=True))
    has_summary = len(sections.get("summary", "")) >= 80 or "summary" in found
    has_experience = len(exp_text) >= 150 or ("experience" in found and has_dated_jobs)
    has_education = len(sections.get("education", "")) >= 40 or "education" in found
    has_projects = len(sections.get("projects", "") + sections.get("achievements", "")) >= 80 or bool({"projects", "achievements"} & found)

    checks = [  # (clé, libellé, poids, réussi, priorité si échec, recommandation)
        ("contact", "Coordonnées (email + téléphone)", 15, bool(contact["email"] and contact["phone"]), "high",
         "Ajoute un email et un numéro de téléphone en haut du CV."),
        ("summary", "Résumé / profil", 10, has_summary, "medium",
         "Ajoute un résumé de 2–3 lignes : le poste visé, 2–3 compétences clés et un résultat."),
        ("experience", "Section expérience", 20, has_experience, "high",
         "Ajoute une section Expérience (stages, emplois) avec dates, entreprise et réalisations."),
        ("education", "Section formation", 15, has_education, "high",
         "Ajoute une section Formation avec diplôme, établissement et années."),
        ("skills", "Compétences listées (8+)", 15, n_skills >= 8, "medium",
         "Liste au moins 8 compétences précises, regroupées par catégorie."),
        ("projects", "Projets ou réalisations", 10, has_projects, "low", "Ajoute 1–3 projets ou réalisations marquantes avec le résultat obtenu."),
        ("metrics", "Résultats chiffrés (3+)", 10, metrics >= 3, "high",
         "Chiffre au moins 3 réalisations (%, temps gagné, nombre d'équipements, taille d'équipe, budget…)."),
        ("length", "Longueur adaptée (250–1200 mots)", 5, 250 <= words <= 1200, "low",
         "Vise une à deux pages : 250 à 1200 mots." if words < 250 else "Raccourcis le CV : 1200 mots maximum."),
    ]
    score = sum(w for _, _, w, ok, _, _ in checks if ok)
    details = {k: {"label": label, "weight": w, "passed": ok} for k, label, w, ok, _, _ in checks}
    order = {"high": 0, "medium": 1, "low": 2}
    recs = sorted(({"key": k, "priority": p, "title": label, "text": rec} for k, label, _, ok, p, rec in checks if not ok),
                  key=lambda r: order[r["priority"]])

    return {
        "raw_text": raw_text,
        "sections": sections,
        "parsed": {"contact": contact, "years_experience": years, "education_level": education_level(edu_text),
                   "word_count": words, "metrics_found": metrics, "skills_listed": skill_items,
                   "sections_found": sorted(found),
                   "language": "fr" if re.search(r"\b(expérience|compétences|formation|langues)\b", low) else "en"},
        "skills_technical": lexicon_skills,
        "skills_soft": soft,
        "quality_score": score,
        "quality_details": details,
        "recommendations": recs,
    }
