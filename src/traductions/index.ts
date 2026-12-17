// ============================================================================
// MOTEUR D'INTERNATIONALISATION (i18n) MULTI-LANGUES — CLAIRLIVRE
// Supporte Français (fr), English (en), Kreyòl Ayisyen (ht), Español (es).
// ============================================================================

import { useEffect, useState } from 'react';
import type { CodeLangue } from '../types/comptabilite';
import { EN } from './en';
import { ES } from './es';
import { FR, type DictionnaireTraduction } from './fr';
import { HT } from './ht';

export const LANGUES_SUPPORTEES: { code: CodeLangue; label: string; shortLabel: string }[] = [
  { code: 'fr', label: 'Français', shortLabel: 'FR' },
  { code: 'en', label: 'English', shortLabel: 'EN' },
  { code: 'ht', label: 'Kreyòl Ayisyen', shortLabel: 'HT' },
  { code: 'es', label: 'Español', shortLabel: 'ES' },
];

const DICTIONNAIRES: Record<CodeLangue, DictionnaireTraduction> = {
  fr: FR,
  en: EN,
  ht: HT,
  es: ES,
};

const COOKIE_LANGUE_INTERFACE = 'clairlivre_lang';
const COOKIE_LANGUE_PUBLIQUE = 'clairlivre_lang_publique';

export function normaliserCodeLangue(langue?: string | null): CodeLangue | null {
  const norm = (langue || '').trim().toLowerCase();
  if (norm === 'fr' || norm === 'en' || norm === 'ht' || norm === 'es') {
    return norm;
  }
  return null;
}

function lireLangueCookie(nom: string): CodeLangue | null {
  if (typeof document === 'undefined') return null;
  try {
    const paires = (document.cookie || '').split(';');
    for (const paire of paires) {
      const idx = paire.indexOf('=');
      if (idx <= 0) continue;
      if (paire.slice(0, idx).trim() === nom) {
        return normaliserCodeLangue(decodeURIComponent(paire.slice(idx + 1).trim()));
      }
    }
  } catch {
    // Ignore cookie access errors in restricted frames
  }
  return null;
}

function ecrireLangueCookie(nom: string, langue: CodeLangue | null): void {
  if (typeof document === 'undefined') return;
  try {
    const estHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
    const attributsSecurite = estHttps ? '; SameSite=None; Secure' : '; SameSite=Lax';
    if (langue) {
      document.cookie = `${nom}=${encodeURIComponent(langue)}; Path=/; Max-Age=31536000${attributsSecurite}`;
    } else {
      document.cookie = `${nom}=; Path=/; Max-Age=0${attributsSecurite}`;
    }
  } catch {
    // Ignore cookie write errors in restricted frames
  }
}

export function detecterLangueNavigateur(): CodeLangue {
  if (typeof navigator !== 'undefined') {
    const langues = navigator.languages && navigator.languages.length > 0 ? navigator.languages : [navigator.language];
    for (const loc of langues) {
      if (!loc) continue;
      const base = normaliserCodeLangue(loc.split(/[-_]/)[0]);
      if (base) {
        return base;
      }
    }
  }
  return 'fr';
}

let languePubliqueEnAttente: CodeLangue | null = lireLangueCookie(COOKIE_LANGUE_PUBLIQUE);
let langueActive: CodeLangue =
  languePubliqueEnAttente || lireLangueCookie(COOKIE_LANGUE_INTERFACE) || detecterLangueNavigateur();
if (typeof document !== 'undefined') {
  document.documentElement.lang = langueActive;
}
const ecouteurs = new Set<(langue: CodeLangue) => void>();

export function obtenirLangueActive(): CodeLangue {
  return langueActive;
}

export function obtenirDictionnaire(langue: CodeLangue = langueActive): DictionnaireTraduction {
  return DICTIONNAIRES[langue] || FR;
}

export function definirLangueActive(langue?: string | null): void {
  const valide: CodeLangue = normaliserCodeLangue(langue) || 'fr';
  if (typeof document !== 'undefined') {
    document.documentElement.lang = valide;
  }
  if (valide === langueActive) return;
  langueActive = valide;
  for (const fn of ecouteurs) {
    fn(langueActive);
  }
}

export function enregistrerPreferenceLangue(
  langue: CodeLangue,
  depuisPagePublique = false
): void {
  const valide: CodeLangue = normaliserCodeLangue(langue) || 'fr';
  definirLangueActive(valide);
  ecrireLangueCookie(COOKIE_LANGUE_INTERFACE, valide);
  if (depuisPagePublique) {
    languePubliqueEnAttente = valide;
    ecrireLangueCookie(COOKIE_LANGUE_PUBLIQUE, valide);
  } else {
    languePubliqueEnAttente = null;
    ecrireLangueCookie(COOKIE_LANGUE_PUBLIQUE, null);
  }
}

export function consommerLanguePubliqueEnAttente(): CodeLangue | null {
  const choix = languePubliqueEnAttente || lireLangueCookie(COOKIE_LANGUE_PUBLIQUE);
  languePubliqueEnAttente = null;
  ecrireLangueCookie(COOKIE_LANGUE_PUBLIQUE, null);
  return choix;
}

export type { DictionnaireTraduction };

export function traduire(
  cle: string,
  fallbackOuVariables?: string | Record<string, string | number>,
  variables?: Record<string, string | number>,
  langue: CodeLangue = langueActive
): string {
  const fallback = typeof fallbackOuVariables === 'string' ? fallbackOuVariables : undefined;
  const vars =
    fallbackOuVariables && typeof fallbackOuVariables === 'object'
      ? fallbackOuVariables
      : variables;

  const resoudre = (obj: unknown, chemin: string): unknown => {
    return chemin.split('.').reduce<unknown>((acc, part) => {
      if (acc && typeof acc === 'object' && part in (acc as Record<string, unknown>)) {
        return (acc as Record<string, unknown>)[part];
      }
      return undefined;
    }, obj);
  };

  const valeur = resoudre(obtenirDictionnaire(langue), cle) ?? resoudre(FR, cle);
  let texte = typeof valeur === 'string' ? valeur : fallback || cle;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      texte = texte.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'g'), String(v));
    }
  }
  return texte;
}

export function utiliserTraduction() {
  const [langue, setEtatLangue] = useState<CodeLangue>(langueActive);

  useEffect(() => {
    const onChange = (nouvelle: CodeLangue) => setEtatLangue(nouvelle);
    ecouteurs.add(onChange);
    setEtatLangue((prev) => (prev === langueActive ? prev : langueActive));
    return () => {
      ecouteurs.delete(onChange);
    };
  }, []);

  return {
    langue,
    dict: obtenirDictionnaire(langue),
    setLangue: definirLangueActive,
    t: (
      cle: string,
      fallbackOuVariables?: string | Record<string, string | number>,
      variables?: Record<string, string | number>
    ) => traduire(cle, fallbackOuVariables, variables, langue),
  };
}
