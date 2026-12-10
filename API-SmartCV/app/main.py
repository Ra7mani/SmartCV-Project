"""SmartCV AI — service ML (FastAPI).

Routes :
  GET  /health                       état du service et du modèle (public)
  POST /resumes/{resume_id}/analyze  extrait le texte du CV, l'analyse, écrit resume_analyses
  POST /match                        CV × offre -> prédiction du modèle, écrit matches
  GET  /recommendations              (candidat) offres publiées classées pour un CV
  GET  /jobs/{job_id}/candidates     (recruteur) candidatures d'une offre classées par le modèle

Toutes les routes sauf /health exigent `Authorization: Bearer <access_token Supabase>`.
"""
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from supabase import Client

from .analysis import analyze_text
from .config import get_settings
from .deps import CurrentUser, get_current_user, get_supabase
from .matching import get_predictor, predict_match
from .parsing import ExtractionError, extract_text
from .repo import (applications_for_job, default_resume, existing_match, get_profile, get_resume, job_owned_by,
                   job_text, job_visible_to, latest_analysis, published_jobs, resume_owned_by)

log = logging.getLogger("smartcv")
MODEL_STATE = {"loaded": False, "error": None}


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:                                   # charge le modèle au démarrage (le 1er appel sera rapide)
        get_predictor()
        MODEL_STATE["loaded"] = True
    except Exception as e:                 # le service démarre quand même : /analyze fonctionne sans modèle
        MODEL_STATE["error"] = str(e)
        log.warning("Modèle non chargé : %s", e)
    yield


app = FastAPI(title="SmartCV AI — ML service", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_list, allow_credentials=True,
                   allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])


@app.get("/health")
def health():
    s = get_settings()
    return {"status": "ok", "model_loaded": MODEL_STATE["loaded"], "model_error": MODEL_STATE["error"],
            "model_version": s.model_version, "parser_version": s.parser_version}


# ------------------------------------------------------------------ analyse de CV
def run_analysis(sb: Client, resume: dict) -> dict:
    s = get_settings()
    sb.table("resumes").update({"status": "analyzing"}).eq("id", resume["id"]).execute()
    try:
        data = sb.storage.from_(s.resumes_bucket).download(resume["file_path"])
        text = extract_text(data, resume["mime_type"])
        row = {"resume_id": resume["id"], "parser_version": s.parser_version, **analyze_text(text)}
        saved = sb.table("resume_analyses").upsert(row, on_conflict="resume_id,parser_version").execute().data[0]
        sb.table("resumes").update({"status": "analyzed"}).eq("id", resume["id"]).execute()
        return saved
    except ExtractionError as e:
        sb.table("resumes").update({"status": "failed"}).eq("id", resume["id"]).execute()
        raise HTTPException(422, str(e))
    except Exception:
        sb.table("resumes").update({"status": "failed"}).eq("id", resume["id"]).execute()
        log.exception("Analyse échouée pour %s", resume["id"])
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "L'analyse du CV a échoué")


@app.post("/resumes/{resume_id}/analyze")
def analyze_resume(resume_id: str, user: CurrentUser = Depends(get_current_user), sb: Client = Depends(get_supabase)):
    resume = resume_owned_by(sb, resume_id, user)
    a = run_analysis(sb, resume)
    a.pop("raw_text", None)                # inutile de renvoyer tout le texte au navigateur
    return a


# ------------------------------------------------------------------ matching
class MatchRequest(BaseModel):
    resume_id: str
    job_id: str


def require_model():
    if not MODEL_STATE["loaded"]:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Le modèle n'est pas chargé (voir /health)")


def compute_match(sb: Client, resume: dict, job: dict, analysis: dict | None = None, reuse: bool = False) -> dict:
    """Calcule (ou réutilise si reuse=True et déjà calculé avec ce modèle) le match CV × offre."""
    if reuse:
        cached = existing_match(sb, resume["id"], job["id"], get_settings().model_version)
        if cached:
            return cached
    analysis = analysis or latest_analysis(sb, resume["id"]) or run_analysis(sb, resume)
    result = predict_match(analysis["raw_text"], job_text(job), job.get("required_skills"))
    row = {"resume_id": resume["id"], "job_id": job["id"], **result}
    return sb.table("matches").upsert(row, on_conflict="resume_id,job_id,model_version").execute().data[0]


def job_summary(job: dict) -> dict:
    return {k: job.get(k) for k in ("id", "title", "company", "location", "employment_type", "required_skills", "published_at")}


@app.post("/match")
def match(req: MatchRequest, user: CurrentUser = Depends(get_current_user), sb: Client = Depends(get_supabase)):
    require_model()
    resume = resume_owned_by(sb, req.resume_id, user)
    job = job_visible_to(sb, req.job_id, user)
    saved = compute_match(sb, resume, job)                       # toujours recalculé (bouton "Analyser")
    return {**saved, "job": {"id": job["id"], "title": job["title"], "company": job.get("company")},
            "required_skills": job.get("required_skills", [])}


# ------------------------------------------------------------------ recommandations (candidat)
MAX_NEW_MATCHES = 40          # nombre max de nouveaux calculs par appel (le modèle prend ~0,2–1 s par paire)


@app.get("/recommendations")
def recommendations(resume_id: str | None = None, limit: int = 20,
                    user: CurrentUser = Depends(get_current_user), sb: Client = Depends(get_supabase)):
    """Offres publiées classées par indice de compatibilité pour un CV (par défaut : le CV par défaut).
    Les matchs déjà calculés avec ce modèle sont réutilisés ; seuls les nouveaux sont calculés."""
    require_model()
    resume = resume_owned_by(sb, resume_id, user) if resume_id else default_resume(sb, user)
    analysis = latest_analysis(sb, resume["id"]) or run_analysis(sb, resume)
    jobs = published_jobs(sb)
    out, computed = [], 0
    for job in jobs:
        cached = existing_match(sb, resume["id"], job["id"], get_settings().model_version)
        if not cached:
            if computed >= MAX_NEW_MATCHES:
                continue
            computed += 1
        m = cached or compute_match(sb, resume, job, analysis)
        out.append({"job": job_summary(job), "match": m})
    order = {"good_fit": 0, "potential_fit": 1, "no_fit": 2}
    out.sort(key=lambda r: (-r["match"]["score"], order[r["match"]["predicted_class"]]))
    return {"resume_id": resume["id"], "total_jobs": len(jobs), "newly_computed": computed,
            "pending": max(0, len(jobs) - len(out)), "items": out[: max(1, min(limit, 100))]}


# ------------------------------------------------------------------ classement des candidats (recruteur)
@app.get("/jobs/{job_id}/candidates")
def rank_candidates(job_id: str, user: CurrentUser = Depends(get_current_user), sb: Client = Depends(get_supabase)):
    """Candidatures (non retirées) d'une offre du recruteur, classées par indice de compatibilité.
    Sert à prioriser la lecture des dossiers, pas à décider à la place du recruteur."""
    require_model()
    job = job_owned_by(sb, job_id, user)
    items, skipped = [], 0
    for app_ in applications_for_job(sb, job["id"]):
        resume = get_resume(sb, app_.get("resume_id"))
        if not resume:                                        # CV supprimé par le candidat
            skipped += 1
            continue
        try:
            m = compute_match(sb, resume, job, reuse=True)
        except HTTPException:                                 # CV illisible (PDF scanné…)
            skipped += 1
            continue
        prof = get_profile(sb, app_["candidate_id"]) or {}
        items.append({"application": {k: app_.get(k) for k in ("id", "status", "created_at", "candidate_id", "resume_id")},
                      "candidate": {"id": app_["candidate_id"], "full_name": prof.get("full_name"), "headline": prof.get("headline")},
                      "match": m})
    items.sort(key=lambda r: -r["match"]["score"])
    for rank, it in enumerate(items, 1):
        it["rank"] = rank
    return {"job": job_summary(job), "count": len(items), "skipped": skipped, "items": items,
            "note": "Indice du modèle SmartCV pour prioriser la lecture des dossiers, pas une décision d'embauche."}
