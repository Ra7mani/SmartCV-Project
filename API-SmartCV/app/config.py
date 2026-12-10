"""Configuration lue depuis les variables d'environnement / le fichier .env."""
import sys
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = BASE_DIR / "models"

# Le code du modèle (smartcv_predictor.py) vit dans models/ : il doit être importable
# pour que joblib puisse recharger le prédicteur (le .joblib ne contient pas le code des classes).
if str(MODELS_DIR) not in sys.path:
    sys.path.insert(0, str(MODELS_DIR))


class Settings(BaseSettings):
    supabase_url: str
    supabase_service_role_key: str
    cors_origins: str = "http://localhost:4200"
    model_path: str = "models/smartcv_model.joblib"
    model_version: str = "smartcv-v1-gbm"
    score_version: str = "expected-v1"     # formule probabilités -> score (voir app/matching.py)
    parser_version: str = "parser-v3"
    resumes_bucket: str = "resumes"

    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def model_file(self) -> Path:
        p = Path(self.model_path)
        return p if p.is_absolute() else BASE_DIR / p


@lru_cache
def get_settings() -> Settings:
    return Settings()
