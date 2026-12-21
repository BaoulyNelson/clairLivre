// ============================================================================
// PERMISSIONS PAR RÔLE, ANALYSE DE ROUTE ET GESTION URL MULTI-ENTREPRISES
// ============================================================================

import type { RouteApplication, TypeRole } from '../types/comptabilite';

export const ROUTES_APPLICATION_VALIDES: RouteApplication[] = [
  'tableau-de-bord',
  'banque',
  'ventes',
  'caisse-pos',
  'depenses',
  'comptabilite',
  'multi-devises',
  'taxes',
  'paie',
  'projets',
  'rapports',
  'automatisation',
  'documents',
  'integrations',
  'espace-comptable',
  'abonnement',
  'profil',
  'utilisateurs',
  'parametres',
  'admin-plateforme',
  'creer-entreprise',
  'aide',
];

const ROLES_TOUS: TypeRole[] = [
  'Propriétaire',
  'Administrateur',
  'Comptable',
  'Gestionnaire de ventes',
  "Gestionnaire d'achats",
  'Caissier',
  'Employé',
  'Lecture seule',
  'Comptable externe',
];

const PERMISSIONS_ROUTES: Record<RouteApplication, TypeRole[]> = {
  'tableau-de-bord': ROLES_TOUS,
  profil: ROLES_TOUS,
  aide: ROLES_TOUS,
  documents: ROLES_TOUS,
  'creer-entreprise': ROLES_TOUS,
  'admin-plateforme': [], // Géré exclusivement via isSuperuser ou platformRole
  utilisateurs: ['Propriétaire', 'Administrateur'],
  parametres: ['Propriétaire', 'Administrateur'],
  abonnement: ['Propriétaire', 'Administrateur'],
  integrations: ['Propriétaire', 'Administrateur'],
  automatisation: ['Propriétaire', 'Administrateur'],
  paie: ['Propriétaire', 'Administrateur', 'Comptable', 'Employé'],
  comptabilite: ['Propriétaire', 'Administrateur', 'Comptable', 'Comptable externe', 'Lecture seule'],
  taxes: ['Propriétaire', 'Administrateur', 'Comptable', 'Comptable externe', 'Lecture seule'],
  'multi-devises': ['Propriétaire', 'Administrateur', 'Comptable', 'Comptable externe', 'Lecture seule'],
  'espace-comptable': ['Propriétaire', 'Administrateur', 'Comptable', 'Comptable externe', 'Lecture seule'],
  banque: ['Propriétaire', 'Administrateur', 'Comptable', 'Comptable externe', 'Caissier', 'Lecture seule'],
  ventes: [
    'Propriétaire',
    'Administrateur',
    'Comptable',
    'Comptable externe',
    'Gestionnaire de ventes',
    'Caissier',
    'Lecture seule',
  ],
  'caisse-pos': [
    'Propriétaire',
    'Administrateur',
    'Comptable',
    'Gestionnaire de ventes',
    'Caissier',
  ],
  depenses: [
    'Propriétaire',
    'Administrateur',
    'Comptable',
    'Comptable externe',
    "Gestionnaire d'achats",
    'Employé',
    'Lecture seule',
  ],
  projets: [
    'Propriétaire',
    'Administrateur',
    'Comptable',
    'Gestionnaire de ventes',
    "Gestionnaire d'achats",
    'Employé',
    'Lecture seule',
  ],
  rapports: [
    'Propriétaire',
    'Administrateur',
    'Comptable',
    'Comptable externe',
    'Gestionnaire de ventes',
    "Gestionnaire d'achats",
    'Lecture seule',
  ],
};

// Alias de routes et sous-routes vers la liste parente correspondante
const ALIAS_ROUTES: Record<string, { route: RouteApplication; subTab?: string }> = {
  dashboard: { route: 'tableau-de-bord' },
  factures: { route: 'ventes', subTab: 'factures' },
  devis: { route: 'ventes', subTab: 'devis' },
  clients: { route: 'ventes', subTab: 'clients' },
  fournisseurs: { route: 'depenses', subTab: 'fournisseurs' },
  factures_fournisseurs: { route: 'depenses', subTab: 'factures_fournisseurs' },
  'factures-fournisseurs': { route: 'depenses', subTab: 'factures_fournisseurs' },
  stocks: { route: 'comptabilite', subTab: 'stocks' },
  produits: { route: 'comptabilite', subTab: 'stocks' },
  ecritures: { route: 'comptabilite', subTab: 'ecritures' },
  pos: { route: 'caisse-pos' },
  caisse: { route: 'caisse-pos' },
};

export function estRouteAutoriseeSiAbonnementExpire(
  route: RouteApplication,
  role: TypeRole,
  isSuperuser = false
): boolean {
  if (route === 'profil' || route === 'aide') return true;
  if (route === 'admin-plateforme' && isSuperuser) return true;
  if (route === 'abonnement' && (role === 'Propriétaire' || role === 'Administrateur' || isSuperuser)) {
    return true;
  }
  return false;
}

export function peutAccederRoute(
  role: TypeRole,
  route: RouteApplication,
  isSuperuser = false
): boolean {
  if (route === 'admin-plateforme') {
    return Boolean(isSuperuser);
  }
  const rolesAutorises = PERMISSIONS_ROUTES[route];
  if (!rolesAutorises) return false;
  return rolesAutorises.includes(role);
}

export function obtenirRouteParDefautRole(
  _role: TypeRole,
  _isSuperuser = false,
  estSuperuserSansDossier = false,
  estUtilisateurSansDossier = false
): RouteApplication {
  if (estSuperuserSansDossier) return 'admin-plateforme';
  if (estUtilisateurSansDossier) return 'creer-entreprise';
  return 'tableau-de-bord';
}

export const SECTIONS_ADMIN_PLATEFORME = [
  'vue-ensemble',
  'entreprises',
  'utilisateurs',
  'paiements',
  'forfaits',
  'coupons',
  'support',
  'annonces',
  'dons',
  'audit',
  'sante',
  'configuration',
] as const;

export type SectionAdminPlateforme = (typeof SECTIONS_ADMIN_PLATEFORME)[number];

const ALIAS_SECTIONS_ADMIN: Record<string, SectionAdminPlateforme> = {
  overview: 'vue-ensemble',
  accueil: 'vue-ensemble',
  dashboard: 'vue-ensemble',
  companies: 'entreprises',
  abonnements: 'entreprises',
  users: 'utilisateurs',
  payments: 'paiements',
  validation: 'paiements',
  plans: 'forfaits',
  tarifs: 'forfaits',
  tickets: 'support',
  announcements: 'annonces',
  donations: 'dons',
  logs: 'audit',
  health: 'sante',
  plateforme: 'configuration',
  config: 'configuration',
  parametres: 'configuration',
  'feature-flags': 'configuration',
};

export function normaliserSectionAdminPlateforme(
  raw?: string | null
): SectionAdminPlateforme | null {
  const val = (raw || '').trim().toLowerCase();
  if (!val) return null;
  if ((SECTIONS_ADMIN_PLATEFORME as readonly string[]).includes(val)) {
    return val as SectionAdminPlateforme;
  }
  return ALIAS_SECTIONS_ADMIN[val] || null;
}

export function peutAccederSectionAdminPlateforme(
  actorRole: string | null | undefined,
  section: SectionAdminPlateforme
): boolean {
  const role = (actorRole || '').trim().toLowerCase();
  if (role === 'superutilisateur') return true;
  if (role === 'support') {
    return (
      section === 'vue-ensemble' ||
      section === 'entreprises' ||
      section === 'support' ||
      section === 'annonces' ||
      section === 'dons'
    );
  }
  if (role === 'finance') {
    return (
      section === 'vue-ensemble' ||
      section === 'entreprises' ||
      section === 'paiements' ||
      section === 'forfaits' ||
      section === 'coupons' ||
      section === 'dons'
    );
  }
  if (role === 'technique') {
    return (
      section === 'vue-ensemble' ||
      section === 'entreprises' ||
      section === 'utilisateurs' ||
      section === 'forfaits' ||
      section === 'audit' ||
      section === 'sante' ||
      section === 'configuration'
    );
  }
  return false;
}

export interface ResultatAnalyseHash {
  route: RouteApplication;
  subTab: string | null;
  detailId: string | null;
  isDetail: boolean;
  companyIdFromUrl: string | null;
}

export function analyserNavigationUrl(
  rawHash?: string,
  rawSearch?: string
): ResultatAnalyseHash {
  const hashStr =
    rawHash ?? (typeof window !== 'undefined' ? window.location.hash : '');
  const searchStr =
    rawSearch ?? (typeof window !== 'undefined' ? window.location.search : '');

  const sansDiese = hashStr.replace(/^#\/?/, '');
  const [cheminBrut, queryHashBrute = ''] = sansDiese.split('?');
  const segments = cheminBrut
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  const paramsSearch = new URLSearchParams(searchStr);
  const paramsHash = new URLSearchParams(queryHashBrute);

  const companyIdFromUrl =
    (
      paramsHash.get('entreprise') ||
      paramsHash.get('company') ||
      paramsSearch.get('entreprise') ||
      paramsSearch.get('company') ||
      ''
    ).trim() || null;

  const detailParam =
    (
      paramsHash.get('detail') ||
      paramsHash.get('id') ||
      paramsSearch.get('detail') ||
      paramsSearch.get('id') ||
      ''
    ).trim() || null;

  const sousOngletParam =
    (paramsHash.get('onglet') || paramsHash.get('tab') || '').trim() || null;

  const seg0 = (segments[0] || '').toLowerCase();
  const seg1 = segments[1] ? decodeURIComponent(segments[1]) : null;
  const seg2 = segments[2] ? decodeURIComponent(segments[2]) : null;

  let route: RouteApplication = 'tableau-de-bord';
  let subTab: string | null = sousOngletParam;
  let detailId: string | null = detailParam;

  if (seg0 && ROUTES_APPLICATION_VALIDES.includes(seg0 as RouteApplication)) {
    route = seg0 as RouteApplication;
    if (route === 'admin-plateforme') {
      const sectionSeg = normaliserSectionAdminPlateforme(seg1);
      const sectionQuery = normaliserSectionAdminPlateforme(sousOngletParam);
      if (sectionSeg) {
        subTab = sectionSeg;
        detailId = seg2 || detailParam;
      } else if (sectionQuery) {
        subTab = sectionQuery;
        detailId = seg1 || detailParam;
      } else if (seg1) {
        detailId = seg2 || seg1;
      }
    } else if (seg1) {
      detailId = seg2 || seg1;
    }
  } else if (seg0 && ALIAS_ROUTES[seg0]) {
    route = ALIAS_ROUTES[seg0].route;
    subTab = subTab || ALIAS_ROUTES[seg0].subTab || null;
    if (seg1) {
      detailId = seg2 || seg1;
    }
  }

  return {
    route,
    subTab,
    detailId,
    isDetail: Boolean(detailId),
    companyIdFromUrl,
  };
}

export function construireHashNavigation(
  route: RouteApplication,
  companyId?: string | null,
  subTab?: string | null
): string {
  if (route === 'admin-plateforme') {
    const section = normaliserSectionAdminPlateforme(subTab);
    return section ? `#/admin-plateforme/${section}` : '#/admin-plateforme';
  }
  const params = new URLSearchParams();
  if (companyId) {
    params.set('entreprise', companyId);
  }
  if (subTab) {
    params.set('onglet', subTab);
  }
  const qs = params.toString();
  return `#/${route}${qs ? `?${qs}` : ''}`;
}
