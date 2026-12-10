"""Accès aux données avec contrôle des droits.

Le client service_role contourne la RLS : ces fonctions refont explicitement les contrôles
d'accès (mêmes règles que les policies SQL) et renvoient 404 plutôt que 403 pour ne pas
révéler l'existence d'une ressource.
"""
from fastapi import HTTPException, status
from supabase import Client

from .deps import CurrentUser


def _one(sb: Client, table: str, id_: str) -> dict | None:
    rows = sb.table(table).select("*").eq("id", id_).limit(1).execute().data
    return rows[0] if rows else None


def resume_owned_by(sb: Client, resume_id: str, user: CurrentUser) -> dict:
    r = _one(sb, "resumes", resume_id)
    if not r or r["user_id"] != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "CV introuvable")
    return r


def job_visible_to(sb: Client, job_id: str, user: CurrentUser) -> dict:
    j = _one(sb, "jobs", job_id)
    if not j:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Offre introuvable")
    if (j["status"] == "published" and j["origin"] == "posted") or j["created_by"] == user.id:
        return j
    applied = sb.table("applications").select("id").eq("job_id", job_id).eq("candidate_id", user.id).limit(1).execute().data
    if applied:
        return j
    raise HTTPException(status.HTTP_404_NOT_FOUND, "Offre introuvable")


def job_owned_by(sb: Client, job_id: str, user: CurrentUser) -> dict:
    j = _one(sb, "jobs", job_id)
    if not j or j["created_by"] != user.id or user.role != "recruiter":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Offre introuvable")
    return j


def default_resume(sb: Client, user: CurrentUser) -> dict:
    rows = sb.table("resumes").select("*").eq("user_id", user.id).execute().data
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Aucun CV : ajoute un CV d'abord")
    return next((r for r in rows if r.get("is_default")), sorted(rows, key=lambda r: r.get("created_at") or "")[-1])


def get_resume(sb: Client, resume_id: str | None) -> dict | None:
    return _one(sb, "resumes", resume_id) if resume_id else None


def get_profile(sb: Client, user_id: str) -> dict | None:
    return _one(sb, "profiles", user_id)


def published_jobs(sb: Client) -> list[dict]:
    rows = sb.table("jobs").select("*").eq("status", "published").eq("origin", "posted").execute().data
    return sorted(rows, key=lambda j: j.get("published_at") or "", reverse=True)


def applications_for_job(sb: Client, job_id: str) -> list[dict]:
    rows = sb.table("applications").select("*").eq("job_id", job_id).execute().data
    return [a for a in rows if a.get("status") != "withdrawn"]


def existing_match(sb: Client, resume_id: str, job_id: str, model_version: str) -> dict | None:
    rows = (sb.table("matches").select("*").eq("resume_id", resume_id).eq("job_id", job_id)
              .eq("model_version", model_version).limit(1).execute().data)
    return rows[0] if rows else None


def latest_analysis(sb: Client, resume_id: str) -> dict | None:
    rows = (sb.table("resume_analyses").select("*").eq("resume_id", resume_id)
              .order("created_at", desc=True).limit(1).execute().data)
    return rows[0] if rows else None


def job_text(job: dict) -> str:
    """Texte de l'offre envoyé au modèle : titre + description + compétences déclarées."""
    parts = [job.get("title") or "", job.get("description") or ""]
    if job.get("required_skills"):
        parts.append("Required skills: " + ", ".join(job["required_skills"]))
    if job.get("preferred_skills"):
        parts.append("Nice to have: " + ", ".join(job["preferred_skills"]))
    if job.get("min_years_experience"):
        parts.append(f"{job['min_years_experience']}+ years of experience")
    return "\n".join(p for p in parts if p)
