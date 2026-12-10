"""Client Supabase (service_role) et authentification des requêtes.

ATTENTION : le client service_role CONTOURNE la RLS. Chaque route doit donc vérifier
elle-même que l'utilisateur a le droit d'accéder à la ressource (voir app/repo.py).
"""
from dataclasses import dataclass
from functools import lru_cache

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client

from .config import get_settings

bearer = HTTPBearer(auto_error=False, description="Jeton d'accès Supabase (access_token)")


@lru_cache
def get_supabase() -> Client:
    s = get_settings()
    return create_client(s.supabase_url, s.supabase_service_role_key)


@dataclass
class CurrentUser:
    id: str
    email: str | None
    role: str          # 'candidate' | 'recruiter' (lu dans public.profiles, jamais dans le token)


def get_current_user(creds: HTTPAuthorizationCredentials | None = Depends(bearer),
                     sb: Client = Depends(get_supabase)) -> CurrentUser:
    """Vérifie le jeton Supabase envoyé par Angular : `Authorization: Bearer <access_token>`."""
    if creds is None or not creds.credentials:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Jeton manquant")
    try:
        res = sb.auth.get_user(creds.credentials)      # Supabase vérifie signature et expiration
    except Exception:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Jeton invalide ou expiré")
    user = getattr(res, "user", None)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Jeton invalide ou expiré")
    prof = sb.table("profiles").select("role").eq("id", user.id).limit(1).execute().data
    role = prof[0]["role"] if prof else "candidate"
    return CurrentUser(id=user.id, email=user.email, role=role)