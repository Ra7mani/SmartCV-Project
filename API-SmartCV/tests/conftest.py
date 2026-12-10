import os, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / "tests"))
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test-key")
os.environ["MODEL_PATH"] = str(ROOT / "tests" / "fake_predictor.joblib")
import joblib
from fakes import FakePredictor
joblib.dump(FakePredictor(), os.environ["MODEL_PATH"])
