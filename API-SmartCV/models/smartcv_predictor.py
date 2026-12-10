"""SmartCV — prédicteur autonome (CV + offre -> No Fit / Potential Fit / Good Fit).
Reproduit exactement les features de PairFeatureSpace du notebook, mais pour du texte NOUVEAU."""
import re
import numpy as np
from scipy import sparse
from sklearn.preprocessing import normalize
from sklearn.linear_model import LogisticRegression

LABELS = ["No Fit", "Potential Fit", "Good Fit"]


def clean(t):
    t = re.sub(r"([a-z])([A-Z])", r"\1 \2", t)
    return re.sub(r"\s+", " ", t).strip()


class _Ent:
    """Features d'un ensemble de textes (CV ou offres)."""
    pass


class SmartCVPredictor:
    # ------------------------------------------------------------------ construction
    @classmethod
    def from_training(cls, fs, gbm, R_txt, J_txt, R_dom, J_dom, doms, tr_r, tr_j,
                      emb_R=None, emb_J=None, emb_name="sentence-transformers/all-MiniLM-L6-v2"):
        self = cls()
        self.gbm, self.doms = gbm, list(doms)
        self.vec, self.svd, self.cv = fs.vec, fs.svd, fs.cv
        self.use_emb = emb_R is not None
        self.emb_name, self._st = emb_name, None
        tr_r, tr_j = np.asarray(tr_r), np.asarray(tr_j)

        def build(idx, txts, X, Z, W, E):
            e = _Ent()
            e.X, e.Z, e.W = X[idx], Z[idx], W[idx]
            e.B = (e.W > 0).astype(np.float32)
            e.E = E[idx] if E is not None else None
            return e
        self.TR = build(tr_r, R_txt, fs.RX, fs.RZ, fs.Rw, emb_R)      # CV du train
        self.TJ = build(tr_j, J_txt, fs.JX, fs.JZ, fs.Jw, emb_J)      # offres du train

        # classifieurs de domaine (utilisés seulement si le domaine n'est pas fourni)
        self.dom_r = LogisticRegression(max_iter=2000).fit(fs.RX[tr_r], np.asarray(R_dom)[tr_r])
        self.dom_j = LogisticRegression(max_iter=2000).fit(fs.JX[tr_j], np.asarray(J_dom)[tr_j])
        return self

    def __getstate__(self):
        d = dict(self.__dict__)
        d["_st"] = None                      # le modèle d'embeddings n'est pas sauvegardé (rechargé à la demande)
        return d

    # ------------------------------------------------------------------ outils internes
    def _embed(self, text, chunk=1000, max_chunks=8):
        if self._st is None:
            from sentence_transformers import SentenceTransformer
            self._st = SentenceTransformer(self.emb_name)
        ch = [text[i:i + chunk] for i in range(0, len(text), chunk)][:max_chunks]
        e = self._st.encode(ch, batch_size=32, normalize_embeddings=True, show_progress_bar=False).mean(0)
        return (e / np.linalg.norm(e))[None, :]

    def _ent(self, raw):
        t = clean(raw)
        e = _Ent()
        e.X = self.vec.transform([t])
        e.Z = normalize(self.svd.transform(e.X))
        e.W = self.cv.transform([t])
        e.B = (e.W > 0).astype(np.float32)
        e.E = self._embed(t) if self.use_emb else None
        e.len = np.log1p(len(t))
        e.X_raw = e.X
        return e

    def _sims(self, A, B):                   # A = CV, B = offres  -> dict de matrices (nA x nB)
        S = {"tfidf":  (A.X @ B.X.T).toarray(),
             "lsa":    A.Z @ B.Z.T,
             "cov_jd": (A.B @ B.W.T).toarray() / np.maximum(np.asarray(B.W.sum(1)).T, 1e-9),
             "cov_cv": (A.W @ B.B.T).toarray() / np.maximum(np.asarray(A.W.sum(1)), 1e-9)}
        if self.use_emb:
            S["emb"] = A.E @ B.E.T
        return S

    def _dom_id(self, name, clf, ent):
        if name is None:
            return int(clf.predict(ent.X)[0])
        if name not in self.doms:
            raise ValueError(f"Domaine inconnu : {name!r}. Domaines possibles : {self.doms}")
        return self.doms.index(name)

    # ------------------------------------------------------------------ API publique
    def features(self, cv_text, offer_text, cv_domain=None, offer_domain=None):
        r, j = self._ent(cv_text), self._ent(offer_text)
        rd, jd = self._dom_id(cv_domain, self.dom_r, r), self._dom_id(offer_domain, self.dom_j, j)
        S_pair = self._sims(r, j)                 # (1,1)
        S_r_vs_trj = self._sims(r, self.TJ)       # ce CV contre les offres du train  (1 x nJ)
        S_tr_vs_j = self._sims(self.TR, j)        # les CV du train contre cette offre (nR x 1)
        cols = [rd, jd, int(rd == jd)]
        for n in S_pair:
            M = S_pair[n][0, 0]
            m_j, s_j = S_tr_vs_j[n].mean(), S_tr_vs_j[n].std() + 1e-9
            m_r, s_r = S_r_vs_trj[n].mean(), S_r_vs_trj[n].std() + 1e-9
            cols += [M, (M - m_j) / s_j, (M - m_r) / s_r]
        cols += [r.len, j.len]
        X = np.array(cols, dtype=float)[None, :]
        return np.hstack([X, r.Z * j.Z, np.abs(r.Z - j.Z)])

    def predict(self, cv_text, offer_text, cv_domain=None, offer_domain=None):
        p = self.gbm.predict_proba(self.features(cv_text, offer_text, cv_domain, offer_domain))[0]
        k = int(np.argmax(p))
        return {"label": LABELS[k], "probabilities": {l: round(float(v), 3) for l, v in zip(LABELS, p)}}
