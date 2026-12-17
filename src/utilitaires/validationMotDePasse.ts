// ============================================================================
// VALIDATION, ROBUSTESSE & GÉNÉRATION DE MOTS DE PASSE — CLAIRLIVRE
// Aligné sur les règles serveur (8+ caractères, non numérique, non trivial)
// ============================================================================

import { obtenirDictionnaire } from '../traductions';

export interface EvaluationMotDePasse {
  valide: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  libelle: string;
  erreurs: string[];
  criteres: {
    longueurMin: boolean;
    minuscule: boolean;
    majuscule: boolean;
    chiffre: boolean;
    special: boolean;
    nonNumerique: boolean;
    nonCommun: boolean;
    distinctIdentifiant: boolean;
  };
}

const MOTS_DE_PASSE_COMMUNS = new Set([
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'motdepasse',
  'motdepasse1',
  'clairlivre',
  'clairlivre123',
  'azertyui',
  'qwertyui',
  'admin123',
  'admin1234',
  'welcome1',
  'bienvenue',
  '00000000',
  '11111111',
  'aaaaaaaa',
]);

export function evaluerRobustesseMotDePasse(
  motDePasse: string,
  contexte?: { email?: string; username?: string; fullName?: string }
): EvaluationMotDePasse {
  const mdp = motDePasse || '';
  const mdpMin = mdp.toLowerCase();
  const dictMdp = obtenirDictionnaire().motDePasse;

  const longueurMin = mdp.length >= 8;
  const minuscule = /[a-zà-öø-ÿ]/.test(mdp);
  const majuscule = /[A-ZÀ-ÖØ-Þ]/.test(mdp);
  const chiffre = /\d/.test(mdp);
  const special = /[^A-Za-z0-9À-ÖØ-öø-ÿ\s]/.test(mdp);
  const nonNumerique = mdp.length === 0 || !/^\d+$/.test(mdp);
  const nonCommun = mdp.length === 0 || !MOTS_DE_PASSE_COMMUNS.has(mdpMin);

  const morceauxIdentifiant: string[] = [];
  if (contexte?.email) {
    const localPart = contexte.email.split('@')[0]?.trim().toLowerCase();
    if (localPart && localPart.length >= 3) morceauxIdentifiant.push(localPart);
  }
  if (contexte?.username) {
    const u = contexte.username.trim().toLowerCase();
    if (u.length >= 3) morceauxIdentifiant.push(u);
  }
  if (contexte?.fullName) {
    for (const part of contexte.fullName.toLowerCase().split(/[\s._-]+/)) {
      if (part.length >= 4) morceauxIdentifiant.push(part);
    }
  }
  const distinctIdentifiant =
    mdp.length === 0 || !morceauxIdentifiant.some((m) => mdpMin.includes(m));

  const erreurs: string[] = [];
  if (!longueurMin) {
    erreurs.push(dictMdp.errLongueur);
  }
  if (mdp.length > 0 && !nonNumerique) {
    erreurs.push(dictMdp.errNumerique);
  }
  if (mdp.length > 0 && !nonCommun) {
    erreurs.push(dictMdp.errCommun);
  }
  if (mdp.length > 0 && !distinctIdentifiant) {
    erreurs.push(dictMdp.errIdentifiant);
  }

  let points = 0;
  if (mdp.length >= 8) points += 1;
  if (mdp.length >= 12) points += 1;
  if (minuscule && majuscule) points += 1;
  if (chiffre) points += 0.5;
  if (special) points += 0.5;

  if (!longueurMin || !nonNumerique || !nonCommun || !distinctIdentifiant) {
    points = Math.min(points, 1);
  }

  const score = Math.max(0, Math.min(4, Math.floor(points))) as 0 | 1 | 2 | 3 | 4;
  const libelles: Record<0 | 1 | 2 | 3 | 4, string> = {
    0: dictMdp.niveau0,
    1: dictMdp.niveau1,
    2: dictMdp.niveau2,
    3: dictMdp.niveau3,
    4: dictMdp.niveau4,
  };

  return {
    valide: erreurs.length === 0,
    score,
    libelle: libelles[score],
    erreurs,
    criteres: {
      longueurMin,
      minuscule,
      majuscule,
      chiffre,
      special,
      nonNumerique,
      nonCommun,
      distinctIdentifiant,
    },
  };
}

export function genererMotDePasseSecurise(longueur = 14): string {
  const maj = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const min = 'abcdefghijkmnpqrstuvwxyz';
  const chf = '23456789';
  const sym = '!@#$%&*-_';
  const tous = `${maj}${min}${chf}${sym}`;

  const alea = (max: number): number => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  };

  const chars = [
    maj[alea(maj.length)],
    min[alea(min.length)],
    chf[alea(chf.length)],
    sym[alea(sym.length)],
  ];
  while (chars.length < Math.max(10, longueur)) {
    chars.push(tous[alea(tous.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = alea(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}
