"""Tests de bout en bout du service (sans réseau) : parsing, analyse, droits d'accès, matching."""
import io

from anyio import Path
import pytest
from docx import Document
from fastapi.testclient import TestClient
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from app.analysis import analyze_text
from fakes import FakeSupabase

CV_LINES = """Amira Khelifi
amira.demo@example.com | +216 22 333 444 | github.com/amira
Summary
AI and Data Science engineering student building NLP systems that match CVs to job descriptions with Python and SQL.
Experience
Data Science Intern - Tessaro Analytics (Jun 2024 - Sep 2024)
Built a churn model with LightGBM, improving macro F1 by 6% over the baseline.
Automated 12 weekly KPI reports in Power BI, saving 5 hours per week.
Benchmarked TF-IDF vs sentence embeddings on 80000 CV-job pairs.
Education
Engineering degree, AI and Data Science - Demo School of Engineering (2022 - 2025)
Skills
Python, SQL, Pandas, NumPy, Scikit-learn, Machine Learning, NLP, Statistics, Git, FastAPI, Power BI
Projects
SmartCV AI: CV to job matching with pair features, sentence embeddings and gradient boosting.
Languages
Arabic, French, English""".splitlines()

JD = "Junior ML Engineer. Requirements: Python, NLP, SQL, Docker. 1+ years of experience."


def make_pdf(lines):
    buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=A4); y = 800
    for ln in lines:
        c.drawString(40, y, ln); y -= 16
    c.save(); return buf.getvalue()


def make_docx(lines):
    d = Document()
    for ln in lines:
        d.add_paragraph(ln)
    buf = io.BytesIO(); d.save(buf); return buf.getvalue()


PDF = "application/pdf"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@pytest.fixture
def env():
    from app.main import app
    from app.deps import get_supabase
    sb = FakeSupabase(files={"u1/cv1.pdf": make_pdf(CV_LINES), "u1/cv2.docx": make_docx(CV_LINES), "u1/scan.pdf": make_pdf(["x"])},
                      users={"tok-u1": "u1", "tok-u2": "u2", "tok-rec": "rec"})
    sb.db = {
        "profiles": [{"id": "u1", "role": "candidate"}, {"id": "u2", "role": "candidate"}, {"id": "rec", "role": "recruiter"}],
        "resumes": [
            {"id": "cv1", "user_id": "u1", "file_path": "u1/cv1.pdf", "mime_type": PDF, "status": "uploaded"},
            {"id": "cv2", "user_id": "u1", "file_path": "u1/cv2.docx", "mime_type": DOCX, "status": "uploaded"},
            {"id": "scan", "user_id": "u1", "file_path": "u1/scan.pdf", "mime_type": PDF, "status": "uploaded"}],
        "jobs": [
            {"id": "pub", "created_by": "rec", "origin": "posted", "status": "published", "title": "Junior ML Engineer", "description": JD,
             "company": "Nimbra", "required_skills": ["Python", "NLP", "SQL", "Docker"], "preferred_skills": [], "min_years_experience": 1},
            {"id": "draft", "created_by": "rec", "origin": "posted", "status": "draft", "title": "Secret", "description": JD,
             "required_skills": [], "preferred_skills": []},
            {"id": "pasted-u2", "created_by": "u2", "origin": "pasted", "status": "draft", "title": "Other", "description": JD,
             "required_skills": [], "preferred_skills": []}],
        "applications": [],
    }
    app.dependency_overrides[get_supabase] = lambda: sb
    with TestClient(app) as client:
        yield client, sb
    app.dependency_overrides.clear()


H = lambda tok: {"Authorization": f"Bearer {tok}"}


def test_health(env):
    client, _ = env
    r = client.get("/health").json()
    assert r["status"] == "ok" and r["model_loaded"] is True


def test_auth_required(env):
    client, _ = env
    assert client.post("/resumes/cv1/analyze").status_code == 401
    assert client.post("/resumes/cv1/analyze", headers=H("bad")).status_code == 401


@pytest.mark.parametrize("rid", ["cv1", "cv2"])
def test_analyze_pdf_and_docx(env, rid):
    client, sb = env
    r = client.post(f"/resumes/{rid}/analyze", headers=H("tok-u1"))
    assert r.status_code == 200, r.text
    a = r.json()
    assert "raw_text" not in a
    assert {"experience", "education", "skills", "projects", "summary"} <= set(a["sections"])
    assert a["parsed"]["contact"]["email"] == "amira.demo@example.com"
    assert {"python", "sql", "nlp"} <= set(a["skills_technical"])
    assert 70 <= a["quality_score"] <= 100
    assert next(x for x in sb.db["resumes"] if x["id"] == rid)["status"] == "analyzed"
    # ré-analyse : upsert (pas de doublon)
    client.post(f"/resumes/{rid}/analyze", headers=H("tok-u1"))
    assert sum(1 for x in sb.db["resume_analyses"] if x["resume_id"] == rid) == 1


def test_scanned_pdf_fails_cleanly(env):
    client, sb = env
    r = client.post("/resumes/scan/analyze", headers=H("tok-u1"))
    assert r.status_code == 422
    assert next(x for x in sb.db["resumes"] if x["id"] == "scan")["status"] == "failed"


def test_cannot_analyze_someone_elses_cv(env):
    client, _ = env
    assert client.post("/resumes/cv1/analyze", headers=H("tok-u2")).status_code == 404


def test_match_published_job(env):
    client, sb = env
    r = client.post("/match", json={"resume_id": "cv1", "job_id": "pub"}, headers=H("tok-u1"))
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["predicted_class"] == "good_fit"
    assert "python" in m["matched_skills"] and "docker" in m["missing_skills"]
    assert abs(m["prob_no"] + m["prob_potential"] + m["prob_good"] - 1) <= 0.001
    assert m["score"] == round(100 * (0.5 * m["prob_potential"] + m["prob_good"]))
    assert m["job"]["title"] == "Junior ML Engineer"
    assert len(sb.db["resume_analyses"]) == 1          # analyse lancée automatiquement
    client.post("/match", json={"resume_id": "cv1", "job_id": "pub"}, headers=H("tok-u1"))
    assert len(sb.db["matches"]) == 1                  # upsert


def test_match_access_rules(env):
    client, _ = env
    assert client.post("/match", json={"resume_id": "cv1", "job_id": "draft"}, headers=H("tok-u1")).status_code == 404
    assert client.post("/match", json={"resume_id": "cv1", "job_id": "pasted-u2"}, headers=H("tok-u1")).status_code == 404
    assert client.post("/match", json={"resume_id": "cv1", "job_id": "pub"}, headers=H("tok-u2")).status_code == 404


def test_probability_rounding():
    from app.matching import _round_probs
    for probs in [(0.033333, 0.166667, 0.8), (0.071, 0.326, 0.604), (0.333, 0.333, 0.333)]:
        no, pot, good = _round_probs(*probs)
        assert abs(no + pot + good - 1) < 1e-9


def test_skill_overlap():
    from app.matching import skill_overlap
    matched, missing = skill_overlap("Python, SQL and NLP projects", "Need Python, Docker and SQL", ["Kubernetes"])
    assert {"python", "sql"} <= set(matched) and {"docker", "kubernetes"} <= set(missing)


def test_french_cv_analysis():
    """CV français (technicien CVC, données anonymisées) : sections FR, années, BTS, pas d'années comptées comme chiffres."""
    from pathlib import Path
    from app.analysis import analyze_text
    a = analyze_text((Path(__file__).parent / "cv_fr_cvc.txt").read_text(encoding="utf-8"))
    assert {"contact", "summary", "skills", "soft_skills", "languages", "experience", "education"} <= set(a["sections"])
    assert a["parsed"]["years_experience"] == 3            # "3 ans d'expérience", pas 2002 -> aujourd'hui
    assert a["parsed"]["education_level"] == 1             # BTS
    assert a["parsed"]["metrics_found"] == 0               # les années ne sont pas des résultats chiffrés
    assert a["parsed"]["contact"]["phone"].startswith("(+216)")
    assert a["parsed"]["language"] == "fr"
    d = a["quality_details"]
    assert d["summary"]["passed"] and d["education"]["passed"] and d["skills"]["passed"]
    assert not d["metrics"]["passed"]
    assert a["quality_score"] == 80


def test_two_column_canva_style_pdf():
    """PDF fictif en 2 colonnes, titres en lettres espacées, ordre de dessin mélangé (comme Canva)."""
    from pathlib import Path
    from app.analysis import analyze_text
    from app.parsing import extract_text
    data = (Path(__file__).parent / "cv_2col_scrambled.pdf").read_bytes()
    a = analyze_text(extract_text(data, "application/pdf"))
    p = a["parsed"]
    assert {"contact", "summary", "experience", "projects", "education", "skills", "languages"} <= set(p["sections_found"])
    assert p["years_experience"] == 0.6                    # 2 stages (5 + 2 mois) ; pas 2018 -> 2026
    assert p["education_level"] == 1                       # licence
    assert {"typescript", "mysql", "flutter", "jwt", "keycloak", "angular"} <= set(a["skills_technical"])
    assert "tableau" not in a["skills_technical"]          # « tableau de bord » n'est pas le logiciel Tableau
    assert a["quality_score"] == 90


def test_french_cv_numeric_dates():
    """CV français (données anonymisées) : dates jj/mm/aaaa, titre au singulier, dates non comptées comme chiffres."""
    from pathlib import Path
    from app.analysis import analyze_text, years_of_experience
    txt = (Path(__file__).parent / "cv_fr_sav.txt").read_text(encoding="utf-8")
    a = analyze_text(txt)
    p = a["parsed"]
    assert {"contact", "summary", "experience", "education", "skills", "soft_skills", "languages"} <= set(p["sections_found"])
    assert p["years_experience"] == 3                       # « plus de 3 ans d'expérience »
    assert p["metrics_found"] == 0                          # 10/07/2023 etc. ne sont pas des résultats chiffrés
    assert p["contact"]["phone"].startswith("(+216)")
    # sans la phrase explicite : calcul à partir des périodes jj/mm/aaaa (chevauchements fusionnés, jusqu'à aujourd'hui)
    no_explicit = txt.replace("plus de 3 ans d'expérience", "une solide expérience")
    exp = analyze_text(no_explicit)["sections"]["experience"]
    yrs = years_of_experience(no_explicit, exp)
    assert 3.5 <= yrs <= 6                                  # stages 2022 + emploi depuis 07/2023
    assert a["quality_score"] == 80                        # manquent : résultats chiffrés, projets
