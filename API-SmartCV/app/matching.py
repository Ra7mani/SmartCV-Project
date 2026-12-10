"""Chargement du prédicteur SmartCV (joblib) et calcul du match CV ↔ offre.

Compatible avec :
- le modèle V1 : smartcv_predictor.SmartCVPredictor.predict(cv, offer) -> {label, probabilities}
- les prédicteurs qui acceptent predict(cv, offer, explain=True) (ils renvoient en plus une explication)
Les compétences trouvées / manquantes sont calculées ici avec le lexique de app/textutils.py,
donc disponibles quel que soit le modèle.
"""
import inspect
import threading
from functools import lru_cache

import joblib

from .config import get_settings
from .textutils import extract_skills

LABEL_TO_ENUM = {"No Fit": "no_fit", "Potential Fit": "potential_fit", "Good Fit": "good_fit"}
_lock = threading.Lock()          # le modèle d'embeddings n'est pas garanti thread-safe


@lru_cache
def get_predictor():
    """Charge le prédicteur une seule fois (au démarrage du service)."""
    path = get_settings().model_file
    if not path.exists():
        raise FileNotFoundError(f"Modèle introuvable : {path}. Copie le .joblib dans models/ (voir README).")
    return joblib.load(path)


def score_from_probs(p_no: float, p_pot: float, p_good: float) -> int:
    """score_version 'expected-v1' : espérance de la classe ordinale ramenée sur 0–100.
    No = 0, Potential = 50, Good = 100. Indicateur de compatibilité, PAS une probabilité d'embauche."""
    return int(round(100 * (0.5 * p_pot + p_good)))


def _round_probs(p_no: float, p_pot: float, p_good: float) -> tuple[float, float, float]:
    """Normalise puis arrondit à 4 décimales avec une somme exacte de 1 (contrainte matches_probs_sum).
    Nécessaire car certains modèles renvoient des probabilités déjà arrondies (somme 0,999 ou 1,001)."""
    total = (p_no + p_pot + p_good) or 1.0
    g, p = round(p_good / total, 4), round(p_pot / total, 4)
    return round(1 - g - p, 4), p, g


def skill_overlap(cv_text: str, jd_text: str, required: list[str] | None = None) -> tuple[list[str], list[str]]:
    """Compétences de l'offre présentes / absentes dans le CV (lexique + compétences déclarées de l'offre)."""
    cv_sk = extract_skills(cv_text)
    jd_sk = extract_skills(jd_text) | {s.lower() for s in (required or [])}
    cv_low = cv_text.lower()
    matched = sorted(s for s in jd_sk if s in cv_sk or s in cv_low)
    missing = sorted(s for s in jd_sk if s not in matched)
    return matched, missing


def _call(predictor, cv_text: str, jd_text: str) -> dict:
    params = inspect.signature(predictor.predict).parameters
    if "explain" in params:
        return predictor.predict(cv_text, jd_text, explain=True)
    return predictor.predict(cv_text, jd_text)          # le domaine est déduit du texte par le modèle


def predict_match(cv_text: str, jd_text: str, required_skills: list[str] | None = None) -> dict:
    predictor = get_predictor()
    with _lock:
        out = _call(predictor, cv_text, jd_text)
    probs = out["probabilities"]
    p_no, p_pot, p_good = _round_probs(probs["No Fit"], probs["Potential Fit"], probs["Good Fit"])
    matched, missing = skill_overlap(cv_text, jd_text, required_skills)
    s = get_settings()
    return {
        "model_version": s.model_version,
        "score_version": s.score_version,
        "predicted_class": LABEL_TO_ENUM[out["label"]],
        "prob_no": p_no, "prob_potential": p_pot, "prob_good": p_good,
        "score": score_from_probs(p_no, p_pot, p_good),
        "matched_skills": matched,
        "missing_skills": missing,
        "explanation": {**(out.get("explanation") or {}),
                        "note": "Estimation du modèle SmartCV, pas une probabilité d'embauche."},
    }
