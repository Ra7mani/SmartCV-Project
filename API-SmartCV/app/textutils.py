"""SmartCV — nettoyage de texte, lexique de compétences et extraction d'informations structurées.

Ce module ne contient AUCUN élément appris : il est déterministe, donc identique
à l'entraînement et en production (pas de fuite possible).
"""
import re
import unicodedata

import numpy as np

# --------------------------------------------------------------------------- nettoyage
_CAMEL = re.compile(r"([a-z])([A-Z])")          # 'SummarySelf' -> 'Summary Self'
_WS = re.compile(r"\s+")
_BULLETS = re.compile(r"[•●▪■◦•]")


def clean_text(text):
    """Nettoyage *léger* : on garde chiffres, ponctuation utile (C++, C#, .NET) et la casse
    est gérée plus tard par les vectoriseurs. Objectif : réparer, pas appauvrir."""
    if text is None or (isinstance(text, float) and np.isnan(text)):
        return ""
    t = unicodedata.normalize("NFKC", str(text))
    t = _BULLETS.sub(" ", t)
    t = _CAMEL.sub(r"\1 \2", t)                  # mots collés lors de l'extraction PDF
    return _WS.sub(" ", t).strip()


# --------------------------------------------------------------------------- compétences
# Lexique volontairement compact et multi-domaines (les 12 domaines du dataset).
# Il sert à des features *interprétables* (« combien de compétences demandées sont couvertes ? »).
SKILLS = sorted(set("""
python|java|javascript|typescript|c\\+\\+|c#|\\.net|golang|rust|scala|kotlin|swift|php|ruby|r programming|matlab|sql|nosql|
mysql|postgresql|mongodb|oracle|redis|elasticsearch|spark|hadoop|kafka|airflow|dbt|snowflake|databricks|bigquery|etl|
data warehouse|data pipeline|tableau|power bi|looker|excel|vba|statistics|a/b testing|data analysis|data visualization|
machine learning|deep learning|nlp|natural language processing|computer vision|tensorflow|pytorch|keras|scikit-learn|
pandas|numpy|llm|generative ai|mlops|reinforcement learning|time series|forecasting|
aws|azure|gcp|google cloud|docker|kubernetes|terraform|ansible|jenkins|ci/cd|devops|linux|git|microservices|rest api|graphql|
react|angular|vue|node\\.js|django|flask|spring|html|css|mobile development|android|ios|unit testing|qa|selenium|agile|scrum|jira|
cybersecurity|network security|penetration testing|
figma|sketch|adobe xd|photoshop|illustrator|indesign|ui design|ux design|user research|wireframing|prototyping|typography|branding|
autocad|solidworks|catia|cad|matlab simulink|plc|embedded systems|electrical engineering|mechanical engineering|civil engineering|
six sigma|lean|quality control|manufacturing|supply chain|logistics|procurement|
accounting|gaap|ifrs|financial analysis|financial modeling|budgeting|forecasting|audit|tax|accounts payable|accounts receivable|
quickbooks|sap|erp|valuation|risk management|investment|cfa|cpa|banking|treasury|
recruiting|talent acquisition|onboarding|payroll|employee relations|compensation|benefits|hris|workday|performance management|
training and development|labor law|
litigation|contract|compliance|legal research|corporate law|intellectual property|regulatory|gdpr|paralegal|due diligence|
nursing|patient care|clinical|hipaa|emr|ehr|pharmacy|medical coding|healthcare administration|cpr|phlebotomy|
project management|program management|stakeholder management|strategic planning|operations management|team leadership|
pmp|prince2|change management|business analysis|kpi|
seo|sem|google analytics|content marketing|social media|email marketing|digital marketing|market research|copywriting|
campaign management|hubspot|marketing automation|brand management|
sales|b2b|b2c|crm|salesforce|lead generation|account management|negotiation|business development|cold calling|customer success|
customer service|communication|presentation|
flutter|dart|bootstrap|tailwind|sass|jquery|next\\.js|express|nestjs|spring boot|hibernate|laravel|symfony|
asp\\.net|\\.net core|entity framework|signalr|blazor|jwt|oauth|keycloak|firebase|sql server|sqlite|
xunit|junit|pytest|cypress|jest|postman|github actions|gitlab|iis|nginx|apache|clean architecture|uml|
ocr|opencv|ccna|cisco|networking|power apps|sharepoint
""".replace("\n", "").split("|")) - {""})

_SKILL_PATTERNS = [(s, re.compile(r"(?<![a-z0-9])" + s + r"(?![a-z0-9])")) for s in SKILLS]


# Expressions qui contiennent un nom de compétence sans désigner la compétence.
_MISLEADING = re.compile(r"tableau de bord|tableaux de bord|oracle university|oracle academy", re.I)


def extract_skills(text):
    """Ensemble des compétences du lexique présentes dans le texte (insensible à la casse).
    Appeler sur le texte BRUT (pas après clean_text, qui coupe 'TypeScript' en 'Type Script')."""
    low = _MISLEADING.sub(" ", text).lower()
    return {s.replace("\\", "") for s, p in _SKILL_PATTERNS if p.search(low)}


# --------------------------------------------------------------------------- expérience
_YEARS_EXPLICIT = re.compile(r"(\d{1,2})\s*\+?\s*(?:-|to|–)?\s*(?:\d{1,2})?\s*\+?\s*(?:years?|yrs?)", re.I)
_YEAR = re.compile(r"\b(19[7-9]\d|20[0-3]\d)\b")
_PRESENT = re.compile(r"\b(present|current|now|today)\b", re.I)


def years_mentioned(text, cap=40):
    """Plus grand « N years » écrit dans le texte (0 si absent)."""
    vals = [int(m.group(1)) for m in _YEARS_EXPLICIT.finditer(text)]
    vals = [v for v in vals if 0 < v <= cap]
    return float(max(vals)) if vals else 0.0


def cv_experience_years(text, ref_year=2025):
    """Estimation de l'expérience d'un CV : max(« N years », étendue des années citées)."""
    years = [int(y) for y in _YEAR.findall(text)]
    if _PRESENT.search(text):
        years.append(ref_year)
    span = float(min(max(years) - min(years), 40)) if len(years) >= 2 else 0.0
    return max(years_mentioned(text), span)


def jd_required_years(text):
    """Années d'expérience exigées par l'offre : plus petit « N years » cité (le minimum requis)."""
    vals = [int(m.group(1)) for m in _YEARS_EXPLICIT.finditer(text)]
    vals = [v for v in vals if 0 < v <= 20]
    return float(min(vals)) if vals else 0.0


# --------------------------------------------------------------------------- diplôme & séniorité
_EDU = [
    (3, re.compile(r"\b(ph\.?d|doctorate|doctoral)\b", re.I)),
    (2, re.compile(r"\b(master'?s?|msc|m\.sc|mba|m\.s\.|meng)\b", re.I)),
    (1, re.compile(r"\b(bachelor'?s?|bsc|b\.sc|b\.s\.|b\.a\.|beng|undergraduate degree|degree in)\b", re.I)),
]
_SENIOR = re.compile(r"\b(senior|sr\.?|lead|principal|head of|director|manager|staff)\b", re.I)
_JUNIOR = re.compile(r"\b(junior|jr\.?|intern|internship|entry[- ]level|graduate|trainee)\b", re.I)


def education_level(text):
    """0 = non mentionné, 1 = licence/bachelor, 2 = master/MBA, 3 = doctorat (niveau max cité)."""
    for lvl, p in _EDU:
        if p.search(text):
            return float(lvl)
    return 0.0


def seniority(text):
    """+1 si vocabulaire senior dominant, -1 si junior dominant, 0 sinon."""
    s, j = len(_SENIOR.findall(text)), len(_JUNIOR.findall(text))
    return float(np.sign(s - j))


def structured_profile(text, kind):
    """Profil structuré d'un document (kind = 'cv' ou 'jd')."""
    years = cv_experience_years(text) if kind == "cv" else jd_required_years(text)
    return {"years": years, "edu": education_level(text), "senior": seniority(text),
            "skills": extract_skills(text)}
