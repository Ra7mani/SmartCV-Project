/**
 * Le champ "score" de l'API (/match, /recommendations, /jobs/{id}/candidates) et la colonne
 * matches.score sont DÉJÀ des entiers de 0 à 100 : ne jamais les multiplier par 100.
 */
export function formatScore(score: number): number {
  return Number.isFinite(score) ? Math.round(score) : 0;
}

/** Les probabilités (prob_good, prob_potential, prob_no) sont entre 0 et 1 : seules elles passent en %. */
export function formatProbability(probability: number): number {
  return Number.isFinite(probability) ? Math.round(probability * 100) : 0;
}
