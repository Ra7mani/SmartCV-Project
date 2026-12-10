"""Faux client Supabase (en mémoire) et faux prédicteur, pour tester sans réseau ni vrai modèle."""
import copy, uuid
from types import SimpleNamespace


class _Query:
    def __init__(self, db, table):
        self.db, self.table, self.filters, self.op, self.payload, self.conflict, self._limit, self._order = db, table, [], "select", None, None, None, None
    def select(self, *_a, **_k): self.op = "select"; return self
    def eq(self, col, val): self.filters.append((col, val)); return self
    def limit(self, n): self._limit = n; return self
    def order(self, col, desc=False): self._order = (col, desc); return self
    def update(self, payload): self.op, self.payload = "update", payload; return self
    def upsert(self, payload, on_conflict=None): self.op, self.payload, self.conflict = "upsert", payload, on_conflict; return self
    def _match(self, row): return all(row.get(c) == v for c, v in self.filters)
    def execute(self):
        rows = self.db.setdefault(self.table, [])
        if self.op == "select":
            out = [copy.deepcopy(r) for r in rows if self._match(r)]
            if self._order: out.sort(key=lambda r: r.get(self._order[0]) or "", reverse=self._order[1])
            return SimpleNamespace(data=out[: self._limit] if self._limit else out)
        if self.op == "update":
            for r in rows:
                if self._match(r): r.update(self.payload)
            return SimpleNamespace(data=[copy.deepcopy(r) for r in rows if self._match(r)])
        if self.op == "upsert":
            keys = self.conflict.split(",")
            for r in rows:
                if all(r.get(k) == self.payload[k] for k in keys):
                    r.update(self.payload); return SimpleNamespace(data=[copy.deepcopy(r)])
            new = {"id": str(uuid.uuid4()), "created_at": "2026-11-27T00:00:00Z", **self.payload}
            rows.append(new); return SimpleNamespace(data=[copy.deepcopy(new)])


class FakeSupabase:
    def __init__(self, files=None, users=None):
        self.db, self.files, self.users = {}, files or {}, users or {}
        self.storage = SimpleNamespace(from_=lambda bucket: SimpleNamespace(download=lambda path: self.files[path]))
        self.auth = SimpleNamespace(get_user=self._get_user)
    def _get_user(self, token):
        if token not in self.users: raise Exception("invalid JWT")
        return SimpleNamespace(user=SimpleNamespace(id=self.users[token], email="x@test.com"))
    def table(self, name): return _Query(self.db, name)


class FakePredictor:
    """Même interface que smartcv_predictor.SmartCVPredictor.predict(cv, offer) (modèle V1)."""
    def predict(self, cv_text, offer_text, cv_domain=None, offer_domain=None):
        hit = sum(w in cv_text.lower() for w in ["python", "nlp", "sql"])
        probs = [{"No Fit": .7, "Potential Fit": .2, "Good Fit": .1}, {"No Fit": .2, "Potential Fit": .5, "Good Fit": .3},
                 {"No Fit": .1, "Potential Fit": .3, "Good Fit": .6}, {"No Fit": .071, "Potential Fit": .326, "Good Fit": .604}][hit]   # somme 1,001 (arrondi à 3 déc.)
        label = max(probs, key=probs.get)
        return {"label": label, "probabilities": probs}
