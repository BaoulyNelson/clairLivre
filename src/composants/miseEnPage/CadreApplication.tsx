// ============================================================================
// CADRE PRINCIPAL DE L'APPLICATION — BARRE LATÉRALE + BARRE SUPÉRIEURE + MOBILE
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BadgePercent,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  Calculator,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronsUpDown,
  CircleHelp,
  Clock,
  Coins,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Grid2x2,
  Heart,
  Landmark,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  MailPlus,
  Megaphone,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Receipt,
  Repeat,
  RotateCcw,
  ScanBarcode,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Sun,
  Ticket,
  TrendingUp,
  User,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { clientApi, obtenirUrlAdminDjango } from '../../services/clientApi';
import { BoutonInstallerPwa } from '../pwa/ComposantsPwa';
import { ModaleDonPlateforme } from '../paiement/ModaleDonPlateforme';
import { CompteAReboursExpiration } from '../abonnement/CompteAReboursExpiration';
import { SelecteurForfaitSouscription } from '../abonnement/SelecteurForfaitSouscription';
import {
  estAbonnementVerrouille,
  obtenirAlertePreExpiration,
  obtenirDateEcheanceEffective,
} from '../../services/serviceAbonnement';
import {
  obtenirInfoQuotaStockage,
  sauvegardeHebdomadaireRequise,
  serviceDonnees,
} from '../../services/serviceDonnees';
import { listerDevises } from '../../configuration/devises';
import { listerPacksPays, obtenirPackPays, type CodePackPays } from '../../configuration/packsPays';
import { LANGUES_SUPPORTEES, utiliserTraduction } from '../../traductions';
import type {
  AnnonceGlobalePlateforme,
  CodeDevise,
  CodeLangue,
  FrequenceFacturation,
  ModaliteSouscription,
  ParametresEntreprise,
  PlanAbonnement,
  RouteApplication,
} from '../../types/comptabilite';
import { telechargerBlob } from '../../utilitaires/exportations';
import {
  estRouteAutoriseeSiAbonnementExpire,
  normaliserSectionAdminPlateforme,
  peutAccederRoute,
  peutAccederSectionAdminPlateforme,
  type SectionAdminPlateforme,
} from '../../utilitaires/permissionsRoutes';
import {
  calculerValorisationStocksEtFefo,
  normaliserPreferencesNotifications,
} from '../../utilitaires/posEnterprise';
import { detecterPaysParDefautNavigateur } from '../../utilitaires/telephone';
import {
  AvatarUtilisateur,
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
} from '../interface/ComposantsCommuns';

const AUCUN_PLAN: PlanAbonnement[] = [];

interface GroupeNavigation {
  label: string;
  items: { id: RouteApplication; label: string; icon: React.ComponentType<{ className?: string }> }[];
}

interface ItemNavigationConsole {
  id: SectionAdminPlateforme;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  statusDot?: 'ok' | 'warn' | 'unknown';
}

interface GroupeNavigationConsole {
  label: string;
  items: ItemNavigationConsole[];
  includeDjangoAdmin?: boolean;
}

export function CadreApplication({ children }: { children: React.ReactNode }) {
  const { langue, dict, t } = utiliserTraduction();
  const groupesNavigation: GroupeNavigation[] = [
    {
      label: dict.groupesNavigation.principal,
      items: [
        { id: 'tableau-de-bord', label: dict.navigation.tableauDeBord, icon: LayoutDashboard },
        { id: 'banque', label: dict.navigation.banque, icon: Landmark },
      ],
    },
    {
      label: dict.groupesNavigation.operations,
      items: [
        { id: 'ventes', label: dict.navigation.ventes, icon: TrendingUp },
        { id: 'caisse-pos', label: dict.navigation.caissePos, icon: ScanBarcode },
        { id: 'depenses', label: dict.navigation.depenses, icon: Receipt },
        { id: 'projets', label: dict.navigation.projets, icon: Clock },
        { id: 'paie', label: dict.navigation.paie, icon: Users },
      ],
    },
    {
      label: dict.groupesNavigation.finance,
      items: [
        { id: 'comptabilite', label: dict.navigation.comptabilite, icon: Calculator },
        { id: 'taxes', label: dict.navigation.taxes, icon: BadgePercent },
        { id: 'multi-devises', label: dict.navigation.multiDevises, icon: Coins },
        { id: 'rapports', label: dict.navigation.rapports, icon: BarChart3 },
        { id: 'automatisation', label: dict.navigation.automatisation, icon: Zap },
        { id: 'documents', label: dict.navigation.documents, icon: FolderOpen },
      ],
    },
    {
      label: dict.groupesNavigation.organisation,
      items: [
        { id: 'espace-comptable', label: dict.navigation.espaceComptable, icon: Briefcase },
        { id: 'integrations', label: dict.navigation.integrations, icon: Grid2x2 },
        { id: 'abonnement', label: dict.navigation.abonnement, icon: CreditCard },
        { id: 'profil', label: dict.navigation.profil, icon: User },
        { id: 'utilisateurs', label: dict.navigation.utilisateurs, icon: ShieldCheck },
        { id: 'parametres', label: dict.navigation.parametres, icon: Settings },
        { id: 'aide', label: dict.navigation.aide, icon: CircleHelp },
      ],
    },
  ];

  const {
    workspace,
    subscriptionSummary,
    activeRoute,
    activeSubTab,
    sidebarCollapsed,
    definirRoute,
    platformAdminOverview,
    definirLangueInterface,
    basculerBarreLaterale,
    basculerModeSombre,
    definirRechercheOuverte,
    definirAssistantOuvert,
    definirModaleRapide,
    definirDemarrageOuvert,
    changerEntreprise,
    creerEntreprise,
    chargerPlansPublics,
    marquerSauvegardeTelechargee,
    afficherNotification,
    obtenirUtilisateurConnecte,
    obtenirConfigPlateforme,
    definirModaleDeconnexionOuverte,
    afficherAccueilPublic,
    currentUserId,
    currentUserName,
    currentUserAvatarDataUrl,
    currentUserGooglePictureUrl,
    currentUserRole,
    isSuperuser,
    platformRole,
    require2faSetup,
    attachedCompaniesCount,
    pendingInvitations,
    readNotificationKeys,
    pendingPaymentAlerts,
    rafraichirNotificationsServeur,
    rafraichirMonAbonnement,
    marquerNotificationsLues,
    repondreInvitation,
    newCompanyModalOpen,
    definirModaleNouvelleEntrepriseOuverte,
    saveError,
    effacerErreurSauvegarde,
    initialiserDepuisApi,
  } = utiliserMagasinApplication();

  const aAccesPlateforme = isSuperuser || Boolean(platformRole);
  const estSuperuserSansDossier = aAccesPlateforme && attachedCompaniesCount === 0;
  const enModeConsolePlateforme =
    aAccesPlateforme && (estSuperuserSansDossier || activeRoute === 'admin-plateforme');
  const actorRolePlateforme =
    platformAdminOverview?.currentActorRole ||
    platformRole ||
    (isSuperuser ? 'superutilisateur' : '');
  const sectionConsoleActive: SectionAdminPlateforme =
    normaliserSectionAdminPlateforme(activeSubTab) || 'vue-ensemble';
  const paiementsEnAttenteConsole =
    platformAdminOverview?.paymentQueue?.length ??
    (pendingPaymentAlerts?.platformPendingCount ?? 0) +
      (pendingPaymentAlerts?.platformVerificationCount ?? 0);
  const ticketsOuvertsConsole = (platformAdminOverview?.tickets || []).filter(
    (tk) => tk.status === 'ouvert' || tk.status === 'en_cours'
  ).length;
  const santePlateformeStatus: 'ok' | 'warn' | 'unknown' =
    platformAdminOverview?.health?.status === 'ok'
      ? 'ok'
      : platformAdminOverview?.health
        ? 'warn'
        : 'unknown';

  const groupesConsolePlateforme: GroupeNavigationConsole[] = [
    {
      label: 'Pilotage',
      items: [
        { id: 'vue-ensemble', label: "Vue d'ensemble", icon: LayoutDashboard },
        { id: 'entreprises', label: 'Entreprises & abonnements', icon: Building2 },
        { id: 'utilisateurs', label: 'Utilisateurs globaux', icon: Users },
      ],
    },
    {
      label: 'Facturation',
      items: [
        {
          id: 'paiements',
          label: 'Validation paiements',
          icon: CreditCard,
          badge: paiementsEnAttenteConsole,
        },
        { id: 'forfaits', label: 'Forfaits & tarifs', icon: Layers },
        { id: 'coupons', label: 'Coupons', icon: BadgePercent },
      ],
    },
    {
      label: 'Support',
      items: [
        {
          id: 'support',
          label: 'Tickets & demandes',
          icon: Ticket,
          badge: ticketsOuvertsConsole,
        },
        { id: 'annonces', label: 'Annonces globales', icon: Megaphone },
        { id: 'dons', label: 'Dons', icon: Heart },
      ],
    },
    {
      label: 'Système',
      items: [
        { id: 'audit', label: "Journal d'audit", icon: ScrollText },
        {
          id: 'sante',
          label: 'Santé technique',
          icon: Activity,
          statusDot: santePlateformeStatus,
        },
        {
          id: 'configuration',
          label: 'Configuration & Feature flags',
          icon: Settings,
        },
      ],
      includeDjangoAdmin: true,
    },
  ];
  const entreprise = workspace.companies[workspace.activeCompanyId];
  const estUtilisateurSansDossier = !estSuperuserSansDossier && !entreprise;
  const abonnementActif = !estSuperuserSansDossier
    ? subscriptionSummary?.subscription || entreprise?.subscription
    : undefined;
  const abonnementVerrouille = Boolean(
    !estSuperuserSansDossier && entreprise && estAbonnementVerrouille(abonnementActif)
  );
  const afficherEcranAbonnementExpire =
    abonnementVerrouille &&
    !estRouteAutoriseeSiAbonnementExpire(activeRoute, currentUserRole, aAccesPlateforme);
  const alerteEssai =
    !estSuperuserSansDossier && abonnementActif
      ? subscriptionSummary?.trialAlert || obtenirAlertePreExpiration(abonnementActif)
      : { isWarning: false, daysRemaining: null, message: null };
  const utilisateurConnecte = estSuperuserSansDossier ? undefined : obtenirUtilisateurConnecte();
  const utilisateurSuperuser = aAccesPlateforme
    ? (workspace.platformSuperusers || []).find((u) => u.id === currentUserId)
    : undefined;
  const nomUtilisateurActif = utilisateurConnecte?.name || utilisateurSuperuser?.name || currentUserName;
  const avatarUtilisateurActif =
    currentUserAvatarDataUrl ||
    utilisateurConnecte?.avatarDataUrl ||
    utilisateurSuperuser?.avatarDataUrl ||
    currentUserGooglePictureUrl;
  const emailActifNorm = (
    utilisateurConnecte?.email ||
    utilisateurSuperuser?.email ||
    ''
  )
    .trim()
    .toLowerCase();
  const plateforme = obtenirConfigPlateforme();
  const [modaleDonOuverte, setModaleDonOuverte] = useState(false);
  const listeEntreprises = estSuperuserSansDossier
    ? []
    : Object.values(workspace.companies).filter((c) =>
        (c.users || []).some(
          (u) =>
            u.isActive &&
            (u.id === currentUserId ||
              (emailActifNorm !== '' && (u.email || '').trim().toLowerCase() === emailActifNorm))
        )
      );

  const classeCouleurMarque =
    plateforme.accentColor === '#2563EB'
      ? 'bg-blue-600'
      : plateforme.accentColor === '#0F172A'
        ? 'bg-slate-900 dark:bg-slate-700'
        : plateforme.accentColor === '#4F46E5'
          ? 'bg-indigo-600'
          : plateforme.accentColor === '#D97706'
            ? 'bg-amber-600'
            : plateforme.accentColor === '#E11D48'
              ? 'bg-rose-600'
              : 'bg-emerald-600';

  const monogrammePlateforme =
    plateforme.platformName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((m) => m[0])
      .join('')
      .toUpperCase() || 'CL';

  const [menuNouveauOuvert, setMenuNouveauOuvert] = useState(false);
  const [menuEntrepriseOuvert, setMenuEntrepriseOuvert] = useState(false);
  const [menuContexteOuvert, setMenuContexteOuvert] = useState(false);
  const [notifOuvertes, setNotifOuvertes] = useState(false);
  const [menuProfilOuvert, setMenuProfilOuvert] = useState(false);
  const [menuMobileOuvert, setMenuMobileOuvert] = useState(false);

  const basculerVersConsole = (section: SectionAdminPlateforme = 'vue-ensemble') => {
    setMenuContexteOuvert(false);
    setMenuMobileOuvert(false);
    definirRoute('admin-plateforme', section);
  };

  const basculerVersEntreprise = (companyId: string) => {
    setMenuContexteOuvert(false);
    setMenuMobileOuvert(false);
    changerEntreprise(companyId);
    if (activeRoute === 'admin-plateforme') {
      definirRoute('tableau-de-bord');
    }
  };
  const [creationEntrepriseEnCours, setCreationEntrepriseEnCours] = useState(false);
  const [banniereSauvegardeMasquee, setBanniereSauvegardeMasquee] = useState(false);
  const [actionInvitationEnCours, setActionInvitationEnCours] = useState<string | null>(null);
  const [annoncesActives, setAnnoncesActives] = useState<AnnonceGlobalePlateforme[]>([]);
  const [annoncesMasquees, setAnnoncesMasquees] = useState<Record<string, boolean>>({});
  const [maintenanceServeur, setMaintenanceServeur] = useState<{ mode: boolean; notice: string }>({
    mode: false,
    notice: '',
  });

  useEffect(() => {
    let annule = false;
    void clientApi.obtenirAnnoncesActivesPubliques().then((res) => {
      if (annule || !res.ok) return;
      setAnnoncesActives(res.announcements || []);
      setMaintenanceServeur({
        mode: res.maintenanceMode,
        notice: res.maintenanceNotice || '',
      });
    });
    return () => {
      annule = true;
    };
  }, [
    activeRoute,
    workspace.platform?.maintenanceMode,
    workspace.platform?.maintenanceNotice,
    platformAdminOverview?.announcements,
  ]);

  const infoQuota = obtenirInfoQuotaStockage(workspace);
  const sauvegardeHebdoDue = sauvegardeHebdomadaireRequise(workspace);

  const gererSauvegardeRapide = () => {
    const json = serviceDonnees.exporterSauvegardeJson(workspace);
    const blob = new Blob([json], { type: 'application/json' });
    telechargerBlob(blob, `clairlivre_sauvegarde_${new Date().toISOString().slice(0, 10)}.json`);
    marquerSauvegardeTelechargee();
    afficherNotification({
      title: dict.cadre.sauvegardeToastTitre,
      description: dict.cadre.sauvegardeToastDesc,
      variant: 'succes',
    });
  };

  // Formulaire création d'entreprise (profil pays configurable)
  const packsPays = listerPacksPays();
  const packInitial = obtenirPackPays(
    entreprise?.settings.countryPackCode || undefined,
    entreprise?.settings.countryCode || detecterPaysParDefautNavigateur()
  );
  const [nomNouvelleEnt, setNomNouvelleEnt] = useState('');
  const [secteurNouvelleEnt, setSecteurNouvelleEnt] = useState<ParametresEntreprise['sector']>('services');
  const [packNouvelleEnt, setPackNouvelleEnt] = useState<CodePackPays>(packInitial.code);
  const [paysNouvelleEnt, setPaysNouvelleEnt] = useState(packInitial.countryName);
  const [villeNouvelleEnt, setVilleNouvelleEnt] = useState('');
  const [deviseNouvelleEnt, setDeviseNouvelleEnt] = useState<CodeDevise>(packInitial.primaryCurrency);
  const [nifNouvelleEnt, setNifNouvelleEnt] = useState('');
  const [planNouvelleEnt, setPlanNouvelleEnt] = useState('gratuit_limite');
  const [modaliteNouvelleEnt, setModaliteNouvelleEnt] = useState<ModaliteSouscription>('gratuit');
  const [cycleNouvelleEnt, setCycleNouvelleEnt] = useState<FrequenceFacturation>('aucun');

  useEffect(() => {
    if (!newCompanyModalOpen) return;
    setPlanNouvelleEnt('gratuit_limite');
    setModaliteNouvelleEnt('gratuit');
    setCycleNouvelleEnt('aucun');
  }, [newCompanyModalOpen]);

  useEffect(() => {
    if (
      !newCompanyModalOpen ||
      subscriptionSummary?.plans?.length ||
      workspace.plans?.length
    ) {
      return;
    }
    void chargerPlansPublics();
  }, [
    newCompanyModalOpen,
    subscriptionSummary?.plans?.length,
    workspace.plans?.length,
    chargerPlansPublics,
  ]);

  const appliquerPackNouvelleEnt = (codePack: CodePackPays) => {
    const pack = obtenirPackPays(codePack);
    setPackNouvelleEnt(pack.code);
    setPaysNouvelleEnt(pack.countryName);
    setDeviseNouvelleEnt(pack.primaryCurrency);
  };

  // Raccourci clavier Ctrl+K / Cmd+K pour la recherche globale
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        definirRechercheOuverte(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [definirRechercheOuverte]);

  // Permissions d'accès aux alertes selon le rôle de l'utilisateur connecté
  const aEntrepriseActive = !estSuperuserSansDossier && Boolean(entreprise);
  const peutVoirVentes = aEntrepriseActive && peutAccederRoute(currentUserRole, 'ventes', aAccesPlateforme);
  const peutVoirBanque = aEntrepriseActive && peutAccederRoute(currentUserRole, 'banque', aAccesPlateforme);
  const peutVoirTaxes = aEntrepriseActive && peutAccederRoute(currentUserRole, 'taxes', aAccesPlateforme);
  const peutValiderConges =
    aEntrepriseActive &&
    (currentUserRole === 'Propriétaire' ||
      currentUserRole === 'Administrateur' ||
      currentUserRole === 'Comptable');
  const peutVoirAbonnement =
    aEntrepriseActive && peutAccederRoute(currentUserRole, 'abonnement', aAccesPlateforme);
  const peutVoirAchats =
    aEntrepriseActive && peutAccederRoute(currentUserRole, 'depenses', aAccesPlateforme);
  const peutVoirStocks =
    aEntrepriseActive &&
    (peutAccederRoute(currentUserRole, 'ventes', aAccesPlateforme) ||
      peutAccederRoute(currentUserRole, 'depenses', aAccesPlateforme));
  const peutVoirPOS =
    aEntrepriseActive && peutAccederRoute(currentUserRole, 'caisse-pos', aAccesPlateforme);

  const notifPrefs = normaliserPreferencesNotifications(entreprise?.settings?.notificationPreferences);

  // Calcul des alertes réelles filtrées par rôle et préférences entreprise
  const facturesEnRetard =
    peutVoirVentes && notifPrefs.overdueAlerts
      ? (entreprise!.salesDocuments || []).filter((d) => d.type === 'facture' && d.status === 'en_retard').length
      : 0;
  const txBancairesEnAttente =
    peutVoirBanque && notifPrefs.bankAlerts
      ? (entreprise!.bankTransactions || []).filter((tx) => tx.status === 'à_catégoriser').length
      : 0;
  const taxesEnAttente =
    peutVoirTaxes && notifPrefs.hrTaxAlerts
      ? (entreprise!.taxDeclarations || []).filter((decl) => decl.status === 'préparée').length
      : 0;
  const congesEnAttente =
    peutValiderConges && notifPrefs.hrTaxAlerts
      ? (entreprise!.leaveRequests || []).filter((l) => l.status === 'en_attente').length
      : 0;

  const resumeStockAlertes =
    peutVoirStocks && notifPrefs.stockAlerts
      ? calculerValorisationStocksEtFefo({
          products: entreprise!.products || [],
          stockBatches: entreprise!.stockBatches || [],
        })
      : null;
  const nbArticlesReappro = resumeStockAlertes
    ? resumeStockAlertes.outOfStockCount + resumeStockAlertes.lowStockCount
    : 0;
  const nbLotsFefoAlerte = resumeStockAlertes
    ? resumeStockAlertes.expiredLotsCount + resumeStockAlertes.expiringSoonLotsCount
    : 0;

  const sessionsZNonReconciliees =
    peutVoirPOS && notifPrefs.cashDiscrepancyAlerts
      ? (entreprise!.posSessions || []).filter((s) => s.status === 'fermee' && !s.reconciledAt)
      : [];
  const nbSessionsZEcart = sessionsZNonReconciliees.filter(
    (s) => Math.abs(s.varianceCents || 0) > 0
  ).length;
  const nbBonsCommandeOuverts =
    peutVoirAchats && notifPrefs.purchasingAlerts
      ? (entreprise!.purchaseOrders || []).filter(
          (po) => po.status === 'brouillon' || po.status === 'partiellement_reçu'
        ).length
      : 0;

  const paiementsAboCharges = Array.isArray(subscriptionSummary?.payments)
    ? subscriptionSummary!.payments
    : null;
  const paiementsAboVerif = peutVoirAbonnement
    ? paiementsAboCharges
      ? paiementsAboCharges.filter((p) => p.status === 'EN_VERIFICATION').length
      : pendingPaymentAlerts?.companyVerificationCount ?? 0
    : 0;
  const paiementsAboAttente = peutVoirAbonnement
    ? paiementsAboCharges
      ? paiementsAboCharges.filter((p) => p.status === 'EN_ATTENTE').length
      : pendingPaymentAlerts?.companyPendingCount ?? 0
    : 0;
  const paiementsPlateformeVerif =
    isSuperuser || platformRole === 'finance'
      ? pendingPaymentAlerts?.platformVerificationCount ?? 0
      : 0;
  const paiementsPlateformeAttente =
    isSuperuser || platformRole === 'finance'
      ? pendingPaymentAlerts?.platformPendingCount ?? 0
      : 0;

  const compKeyNotif =
    (entreprise?.settings.id || 'none')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 48) || 'none';

  const construireCleInvitation = (idOuCode: string) => {
    const slug = idOuCode
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 80);
    return `inv:${slug || 'pending'}`;
  };

  interface ElementAlerteCloche {
    key: string;
    titre: string;
    sousTitre: string;
    ton: 'danger' | 'alerte' | 'info' | 'neutre';
    route: RouteApplication;
    sousOnglet?: string | null;
  }

  const alertesCloche: ElementAlerteCloche[] = [];
  if (paiementsPlateformeVerif > 0) {
    alertesCloche.push({
      key: `plat_verif:${paiementsPlateformeVerif}`,
      titre: t('cadre.paiementsPlateformeVerifTitre', undefined, { count: paiementsPlateformeVerif }),
      sousTitre: dict.cadre.paiementsPlateformeVerifSousTitre,
      ton: 'alerte',
      route: 'admin-plateforme',
    });
  }
  if (paiementsPlateformeAttente > 0) {
    alertesCloche.push({
      key: `plat_attente:${paiementsPlateformeAttente}`,
      titre: t('cadre.paiementsPlateformeAttenteTitre', undefined, { count: paiementsPlateformeAttente }),
      sousTitre: dict.cadre.paiementsPlateformeAttenteSousTitre,
      ton: 'info',
      route: 'admin-plateforme',
    });
  }
  if (paiementsAboVerif > 0) {
    alertesCloche.push({
      key: `abo_verif:${compKeyNotif}:${paiementsAboVerif}`,
      titre: t('cadre.paiementAboVerifTitre', undefined, { count: paiementsAboVerif }),
      sousTitre: dict.cadre.paiementAboVerifSousTitre,
      ton: 'info',
      route: 'abonnement',
    });
  }
  if (paiementsAboAttente > 0) {
    alertesCloche.push({
      key: `abo_attente:${compKeyNotif}:${paiementsAboAttente}`,
      titre: t('cadre.paiementAboAttenteTitre', undefined, { count: paiementsAboAttente }),
      sousTitre: dict.cadre.paiementAboAttenteSousTitre,
      ton: 'alerte',
      route: 'abonnement',
    });
  }
  if (!estSuperuserSansDossier && !estUtilisateurSansDossier && abonnementActif) {
    const planNomNotif = abonnementActif.planNameSnapshot || abonnementActif.planCode;
    const dueIsoNotif = obtenirDateEcheanceEffective(abonnementActif);
    const dueDateKeyNotif = dueIsoNotif ? dueIsoNotif.slice(0, 10) : 'na';
    if (abonnementActif.status === 'expire' || abonnementActif.status === 'annule' || alerteEssai.isExpired) {
      alertesCloche.push({
        key: `abo_ech:${compKeyNotif}:${dueDateKeyNotif}:expire`,
        titre: t('cadre.aboExpireTitre', undefined, { plan: planNomNotif }),
        sousTitre: t('cadre.aboExpireSousTitre', undefined, { date: dueDateKeyNotif }),
        ton: 'danger',
        route: 'abonnement',
      });
    } else if (abonnementActif.status === 'en_attente_paiement') {
      alertesCloche.push({
        key: `abo_ech:${compKeyNotif}:${dueDateKeyNotif}:attente`,
        titre: dict.cadre.aboAttentePaiementNotifTitre,
        sousTitre: dict.cadre.aboAttentePaiementNotifSousTitre,
        ton: 'alerte',
        route: 'abonnement',
      });
    } else if (alerteEssai.isWarning && dueIsoNotif) {
      const etatNotif = alerteEssai.isUnder24Hours
        ? '24h'
        : alerteEssai.isDueToday
          ? 'jourj'
          : `j${alerteEssai.daysRemaining ?? 0}`;
      const titreNotif = alerteEssai.isUnder24Hours
        ? t('cadre.aboEcheanceMoins24hTitre', undefined, { plan: planNomNotif })
        : alerteEssai.isDueToday
          ? t('cadre.aboEcheanceJourJTitre', undefined, { plan: planNomNotif })
          : t(
              alerteEssai.daysRemaining === 1
                ? 'cadre.aboEcheanceBientotTitreSingulier'
                : 'cadre.aboEcheanceBientotTitrePluriel',
              undefined,
              {
                plan: planNomNotif,
                jours: alerteEssai.daysRemaining ?? 0,
              }
            );
      alertesCloche.push({
        key: `abo_ech:${compKeyNotif}:${dueDateKeyNotif}:${etatNotif}`,
        titre: titreNotif,
        sousTitre: t('cadre.aboEcheanceSousTitre', undefined, { date: dueDateKeyNotif }),
        ton: alerteEssai.isUnder24Hours || alerteEssai.isDueToday ? 'danger' : 'alerte',
        route: 'abonnement',
      });
    }
  }
  if (facturesEnRetard > 0) {
    alertesCloche.push({
      key: `factures_retard:${compKeyNotif}:${facturesEnRetard}`,
      titre: t('cadre.facturesEnRetardTitre', undefined, { count: facturesEnRetard }),
      sousTitre: dict.cadre.facturesEnRetardSousTitre,
      ton: 'danger',
      route: 'ventes',
      sousOnglet: 'factures',
    });
  }
  if (txBancairesEnAttente > 0) {
    alertesCloche.push({
      key: `tx_banque:${compKeyNotif}:${txBancairesEnAttente}`,
      titre: t('cadre.txBancairesTitre', undefined, { count: txBancairesEnAttente }),
      sousTitre: dict.cadre.txBancairesSousTitre,
      ton: 'alerte',
      route: 'banque',
      sousOnglet: 'flux',
    });
  }
  if (taxesEnAttente > 0) {
    alertesCloche.push({
      key: `taxes_preparees:${compKeyNotif}:${taxesEnAttente}`,
      titre: t('cadre.declarationPreteTitre', undefined, {
        taxe: entreprise?.settings.indirectTaxLabel || dict.cadre.declarationFiscaleMot,
      }),
      sousTitre: t('cadre.consulterOnglet', undefined, { onglet: dict.navigation.taxes }),
      ton: 'neutre',
      route: 'taxes',
    });
  }
  if (congesEnAttente > 0) {
    alertesCloche.push({
      key: `conges_attente:${compKeyNotif}:${congesEnAttente}`,
      titre: t('cadre.congesAttenteTitre', undefined, { count: congesEnAttente }),
      sousTitre: t('cadre.ouvrirPaie', undefined, { onglet: dict.navigation.paie }),
      ton: 'neutre',
      route: 'paie',
    });
  }
  if (nbArticlesReappro > 0 && resumeStockAlertes) {
    alertesCloche.push({
      key: `stock_reappro:${compKeyNotif}:${nbArticlesReappro}`,
      titre: t('cadre.stockReapproTitre', undefined, { count: nbArticlesReappro }),
      sousTitre: t('cadre.stockReapproSousTitre', undefined, {
        rupture: resumeStockAlertes.outOfStockCount,
        bas: resumeStockAlertes.lowStockCount,
      }),
      ton: resumeStockAlertes.outOfStockCount > 0 ? 'danger' : 'alerte',
      route: 'rapports',
    });
  }
  if (nbLotsFefoAlerte > 0 && resumeStockAlertes) {
    alertesCloche.push({
      key: `lots_fefo:${compKeyNotif}:${nbLotsFefoAlerte}`,
      titre: t('cadre.lotsFefoTitre', undefined, { count: nbLotsFefoAlerte }),
      sousTitre: t('cadre.lotsFefoSousTitre', undefined, {
        expires: resumeStockAlertes.expiredLotsCount,
        bientot: resumeStockAlertes.expiringSoonLotsCount,
      }),
      ton: resumeStockAlertes.expiredLotsCount > 0 ? 'danger' : 'alerte',
      route: 'rapports',
    });
  }
  if (sessionsZNonReconciliees.length > 0) {
    alertesCloche.push({
      key: `z_reconcil:${compKeyNotif}:${sessionsZNonReconciliees.length}`,
      titre: t('cadre.zAReconcilierTitre', undefined, { count: sessionsZNonReconciliees.length }),
      sousTitre: t('cadre.zAReconcilierSousTitre', undefined, { ecarts: nbSessionsZEcart }),
      ton: nbSessionsZEcart > 0 ? 'alerte' : 'info',
      route: 'caisse-pos',
    });
  }
  if (nbBonsCommandeOuverts > 0) {
    alertesCloche.push({
      key: `achats_po:${compKeyNotif}:${nbBonsCommandeOuverts}`,
      titre: t('cadre.bonsCommandeOuvertsTitre', undefined, { count: nbBonsCommandeOuverts }),
      sousTitre: dict.cadre.bonsCommandeOuvertsSousTitre,
      ton: 'info',
      route: 'depenses',
      sousOnglet: 'commandes',
    });
  }

  const ensembleClesLues = new Set(
    (readNotificationKeys || [])
      .filter((k): k is string => typeof k === 'string')
      .map((k) => k.toLowerCase())
  );
  const toutesClesVisibles = [
    ...pendingInvitations.map((inv) => construireCleInvitation(inv.id || inv.code)),
    ...alertesCloche.map((a) => a.key),
  ];
  const clesNonLues = toutesClesVisibles.filter((k) => !ensembleClesLues.has(k));
  const nbNotifsTotal = toutesClesVisibles.length;
  const nbNotifsNonLues = clesNonLues.length;

  const gererActionInvitation = async (identifiant: string, action: 'accepter' | 'refuser') => {
    setActionInvitationEnCours(identifiant);
    try {
      const res = await repondreInvitation(identifiant, action);
      if (res.ok && action === 'accepter') {
        setNotifOuvertes(false);
      }
    } finally {
      setActionInvitationEnCours(null);
    }
  };

  const gererCreationEntreprise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nomNouvelleEnt.trim() || creationEntrepriseEnCours) return;
    const pack = obtenirPackPays(packNouvelleEnt);
    setCreationEntrepriseEnCours(true);
    const res = await creerEntreprise({
      name: nomNouvelleEnt.trim(),
      sector: secteurNouvelleEnt,
      country: paysNouvelleEnt.trim() || pack.countryName,
      countryCode: pack.countryCode,
      city: villeNouvelleEnt.trim() || pack.defaultCity,
      primaryCurrency: deviseNouvelleEnt,
      nif: nifNouvelleEnt.trim(),
      countryPackCode: pack.code,
      accountingStandard: pack.accountingStandard,
      taxIdLabel: pack.taxIdLabel,
      indirectTaxLabel: pack.indirectTaxName,
      taxAuthorityName: pack.taxAuthorityName,
      locale: pack.defaultLocale,
      language: langue || pack.defaultLanguage,
      timezone: pack.defaultTimezone,
      dateFormat: pack.dateFormat,
      fiscalYearStartMonth: pack.fiscalYearStartMonth,
      planCode: planNouvelleEnt,
      modality: modaliteNouvelleEnt,
      billingCycle: cycleNouvelleEnt,
    });
    setCreationEntrepriseEnCours(false);
    if (res.ok) {
      setNomNouvelleEnt('');
      setVilleNouvelleEnt('');
      setNifNouvelleEnt('');
      definirModaleNouvelleEntrepriseOuverte(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Barre latérale gauche (Desktop) */}
      <aside
        className={`no-print hidden md:flex flex-col shrink-0 sticky top-0 h-screen overflow-visible border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-150 ${
          sidebarCollapsed ? 'w-[70px]' : 'w-[248px]'
        }`}
      >
        {/* Logo marque */}
        <div className="h-14 shrink-0 flex items-center justify-between px-3.5 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => definirRoute(enModeConsolePlateforme ? 'admin-plateforme' : 'tableau-de-bord')}
            className="flex items-center gap-2.5 min-w-0 cursor-pointer"
          >
            {plateforme.logoDataUrl ? (
              <img
                src={plateforme.logoDataUrl}
                alt={plateforme.platformName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-lg object-contain bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
              />
            ) : (
              <div
                className={`w-8 h-8 rounded-lg ${classeCouleurMarque} text-white flex items-center justify-center shrink-0 font-display font-bold text-sm`}
              >
                {monogrammePlateforme}
              </div>
            )}
            {!sidebarCollapsed && (
              <span className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {plateforme.platformName}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={basculerBarreLaterale}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title={sidebarCollapsed ? dict.cadre.deplierMenu : dict.cadre.reduireMenu}
            aria-label={dict.cadre.basculerMenu}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Sélecteur de contexte (Superuser / rôles plateforme uniquement) */}
        {aAccesPlateforme && (
          <div className="px-2.5 pt-3 pb-1 shrink-0 relative">
            <button
              type="button"
              onClick={() => setMenuContexteOuvert((v) => !v)}
              aria-expanded={menuContexteOuvert}
              title={
                sidebarCollapsed
                  ? enModeConsolePlateforme
                    ? 'Console Plateforme (Admin)'
                    : entreprise?.settings.name || 'Entreprise'
                  : undefined
              }
              className={`w-full flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer ${
                sidebarCollapsed ? 'justify-center p-2' : 'px-2.5 py-2 text-left'
              }`}
            >
              <div
                className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${
                  enModeConsolePlateforme
                    ? 'bg-emerald-600 text-white'
                    : entreprise?.settings.logoDataUrl
                      ? 'bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600'
                      : 'bg-slate-900 dark:bg-slate-700 text-white'
                }`}
              >
                {enModeConsolePlateforme ? (
                  <ShieldCheck className="w-4 h-4" />
                ) : entreprise?.settings.logoDataUrl ? (
                  <img
                    src={entreprise.settings.logoDataUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-full h-full rounded-md object-contain p-0.5"
                  />
                ) : (
                  <Building2 className="w-4 h-4" />
                )}
              </div>
              {!sidebarCollapsed && (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {enModeConsolePlateforme
                        ? 'Console Plateforme'
                        : entreprise?.settings.name || 'Entreprise'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {enModeConsolePlateforme ? 'Admin global SaaS' : 'Espace entreprise'}
                    </div>
                  </div>
                  <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </>
              )}
            </button>

            {menuContexteOuvert && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setMenuContexteOuvert(false)}
                />
                <div
                  className={`absolute z-50 mt-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-1.5 space-y-1 ${
                    sidebarCollapsed ? 'left-14 top-3 w-64' : 'left-2.5 right-2.5'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => basculerVersConsole('vue-ensemble')}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                      enModeConsolePlateforme
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="truncate flex-1">Console Plateforme (Admin)</span>
                    {enModeConsolePlateforme && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>

                  {listeEntreprises.length > 0 && (
                    <>
                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                      <div className="px-2.5 py-0.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                        Mes entreprises
                      </div>
                      <div className="max-h-48 overflow-y-auto space-y-0.5">
                        {listeEntreprises.map((comp) => {
                          const estActive =
                            !enModeConsolePlateforme &&
                            comp.settings.id === workspace.activeCompanyId;
                          return (
                            <button
                              key={comp.settings.id}
                              type="button"
                              onClick={() => basculerVersEntreprise(comp.settings.id)}
                              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                                estActive
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {comp.settings.logoDataUrl ? (
                                <img
                                  src={comp.settings.logoDataUrl}
                                  alt=""
                                  referrerPolicy="no-referrer"
                                  className="w-4 h-4 rounded object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
                                />
                              ) : (
                                <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <span className="truncate flex-1">{comp.settings.name}</span>
                              {estActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setMenuContexteOuvert(false);
                      definirModaleNouvelleEntrepriseOuverte(true);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{dict.cadre.creerMonEntreprise}</span>
                  </button>
                </div>
              </>
            )}

            {/* Bouton rapide de retour vers Console Plateforme en mode Entreprise */}
            {!enModeConsolePlateforme && !sidebarCollapsed && (
              <button
                type="button"
                onClick={() => basculerVersConsole('vue-ensemble')}
                className="mt-1.5 w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Retour à Console Plateforme</span>
              </button>
            )}
          </div>
        )}

        {/* Bouton rapide + Nouveau dans la barre latérale (mode Entreprise uniquement) */}
        {!enModeConsolePlateforme && !estUtilisateurSansDossier && (
          <div className="p-3 shrink-0">
            <button
              type="button"
              onClick={() => definirModaleRapide('invoice')}
              className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors cursor-pointer ${
                sidebarCollapsed ? 'px-0' : ''
              }`}
              title={dict.barreSuperieure.boutonNouveau}
            >
              <Plus className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>{dict.barreSuperieure.boutonNouveau.replace(/^\+\s*/, '')}</span>}
            </button>
          </div>
        )}

        {/* Groupes de navigation */}
        <nav className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 pb-4 space-y-5 ${enModeConsolePlateforme || estUtilisateurSansDossier ? 'pt-3' : ''}`}>
          {enModeConsolePlateforme ? (
            groupesConsolePlateforme.map((groupe) => {
              const itemsAutorises = groupe.items.filter((item) =>
                peutAccederSectionAdminPlateforme(actorRolePlateforme, item.id)
              );
              const afficherDjangoAdmin = Boolean(groupe.includeDjangoAdmin && isSuperuser);
              if (itemsAutorises.length === 0 && !afficherDjangoAdmin) return null;
              return (
                <div key={groupe.label}>
                  {!sidebarCollapsed && (
                    <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 tracking-wide">
                      {groupe.label}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {itemsAutorises.map((item) => {
                      const Icone = item.icon;
                      const actif =
                        activeRoute === 'admin-plateforme' && sectionConsoleActive === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => basculerVersConsole(item.id)}
                          title={sidebarCollapsed ? item.label : undefined}
                          className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                            actif
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                          } ${sidebarCollapsed ? 'justify-center' : ''}`}
                        >
                          <Icone className="w-4 h-4 shrink-0" />
                          {!sidebarCollapsed && (
                            <span className="truncate flex-1 text-left">{item.label}</span>
                          )}
                          {!sidebarCollapsed && typeof item.badge === 'number' && item.badge > 0 && (
                            <span className="ml-auto px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[11px] font-mono font-semibold tabular-nums leading-none">
                              {item.badge}
                            </span>
                          )}
                          {sidebarCollapsed && typeof item.badge === 'number' && item.badge > 0 && (
                            <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-500" />
                          )}
                          {item.statusDot && (
                            <span
                              className={`shrink-0 rounded-full ${
                                sidebarCollapsed
                                  ? 'absolute top-1.5 right-1.5 w-2 h-2'
                                  : 'ml-auto w-2 h-2'
                              } ${
                                item.statusDot === 'ok'
                                  ? 'bg-emerald-500'
                                  : item.statusDot === 'warn'
                                    ? 'bg-amber-500'
                                    : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                              title={
                                item.statusDot === 'ok'
                                  ? 'Système opérationnel'
                                  : item.statusDot === 'warn'
                                    ? 'À surveiller'
                                    : 'En attente de mesure'
                              }
                            />
                          )}
                        </button>
                      );
                    })}
                    {afficherDjangoAdmin && (
                      <a
                        href={obtenirUrlAdminDjango()}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={sidebarCollapsed ? dict.cadre.djangoAdmin : undefined}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 transition-colors ${
                          sidebarCollapsed ? 'justify-center' : ''
                        }`}
                      >
                        <ExternalLink className="w-4 h-4 shrink-0" />
                        {!sidebarCollapsed && <span className="truncate">{dict.cadre.djangoAdmin}</span>}
                      </a>
                    )}
                  </div>
                </div>
              );
            })
          ) : estUtilisateurSansDossier ? (
            <div>
              {!sidebarCollapsed && (
                <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 tracking-wide">
                  {dict.groupesNavigation.organisation}
                </div>
              )}
              <div className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => definirRoute('creer-entreprise')}
                  title={sidebarCollapsed ? dict.cadre.creerMonEntreprise : undefined}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    activeRoute === 'creer-entreprise'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                  } ${sidebarCollapsed ? 'justify-center' : ''}`}
                >
                  <Building2 className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{dict.cadre.creerMonEntreprise}</span>}
                </button>
                <button
                  type="button"
                  onClick={() => definirRoute('profil')}
                  title={sidebarCollapsed ? dict.cadre.monProfilPhoto : undefined}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    activeRoute === 'profil'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                  } ${sidebarCollapsed ? 'justify-center' : ''}`}
                >
                  <User className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{dict.cadre.monProfilPhoto}</span>}
                </button>
                <button
                  type="button"
                  onClick={() => definirRoute('aide')}
                  title={sidebarCollapsed ? dict.navigation.aide : undefined}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    activeRoute === 'aide'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                  } ${sidebarCollapsed ? 'justify-center' : ''}`}
                >
                  <CircleHelp className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{dict.navigation.aide}</span>}
                </button>
              </div>
            </div>
          ) : (
            <>
              {groupesNavigation.map((groupe) => {
                const itemsAutorises = groupe.items.filter((item) =>
                  peutAccederRoute(currentUserRole, item.id, aAccesPlateforme)
                );
                if (itemsAutorises.length === 0) return null;
                return (
                  <div key={groupe.label}>
                    {!sidebarCollapsed && (
                      <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 tracking-wide">
                        {groupe.label}
                      </div>
                    )}
                    <div className="space-y-0.5">
                      {itemsAutorises.map((item) => {
                        const Icone = item.icon;
                        const actif = activeRoute === item.id;
                        const verrouille =
                          abonnementVerrouille &&
                          !estRouteAutoriseeSiAbonnementExpire(item.id, currentUserRole, aAccesPlateforme);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={verrouille}
                            onClick={() => {
                              if (!verrouille) definirRoute(item.id);
                            }}
                            title={
                              verrouille
                                ? dict.verrouillageAbonnement.banniereNavVerrouillee
                                : sidebarCollapsed
                                  ? item.label
                                  : undefined
                            }
                            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                              verrouille
                                ? 'opacity-45 text-slate-400 dark:text-slate-600 cursor-not-allowed'
                                : actif
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer'
                                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer'
                            } ${sidebarCollapsed ? 'justify-center' : ''}`}
                          >
                            <Icone className="w-4 h-4 shrink-0" />
                            {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                            {!sidebarCollapsed && verrouille && (
                              <Lock className="w-3 h-3 ml-auto shrink-0 text-slate-400 dark:text-slate-600" />
                            )}
                            {!sidebarCollapsed && !verrouille && item.id === 'banque' && txBancairesEnAttente > 0 && (
                              <span className="ml-auto text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
                                {txBancairesEnAttente}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </nav>

        {/* Bas de la barre latérale : raccourcis utiles */}
        <div className="p-3 shrink-0 border-t border-slate-200 dark:border-slate-800 space-y-1">
          {enModeConsolePlateforme ? (
            <>
              <button
                type="button"
                onClick={() => definirRoute('profil')}
                title={sidebarCollapsed ? dict.cadre.monProfilPhoto : undefined}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeRoute === 'profil'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                } ${sidebarCollapsed ? 'justify-center' : ''}`}
              >
                <User className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{dict.cadre.monProfilPhoto}</span>}
              </button>
              <button
                type="button"
                onClick={() => definirRoute('aide')}
                title={sidebarCollapsed ? dict.navigation.aide : undefined}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activeRoute === 'aide'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                } ${sidebarCollapsed ? 'justify-center' : ''}`}
              >
                <CircleHelp className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{dict.navigation.aide}</span>}
              </button>
              <BoutonInstallerPwa variante="lateral" repli={sidebarCollapsed} />
              <button
                type="button"
                onClick={() => definirModaleDeconnexionOuverte(true)}
                title={dict.cadre.seDeconnecter}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer ${
                  sidebarCollapsed ? 'justify-center' : ''
                }`}
              >
                <LogOut className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="whitespace-nowrap">{dict.cadre.seDeconnecter}</span>}
              </button>
            </>
          ) : (
            <>
              {!sidebarCollapsed && entreprise && (
                <button
                  type="button"
                  onClick={() => definirDemarrageOuvert(true)}
                  className="w-full text-left px-3 py-2 mb-1 rounded-lg bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <span>{dict.cadre.premiersPas}</span>
                    <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {Object.values(entreprise.settings?.onboardingSteps || {}).filter(Boolean).length}/5
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all"
                      style={{
                        width: `${(Object.values(entreprise.settings?.onboardingSteps || {}).filter(Boolean).length / 5) * 100}%`,
                      }}
                    />
                  </div>
                </button>
              )}
              <BoutonInstallerPwa variante="lateral" repli={sidebarCollapsed} />
              <button
                type="button"
                onClick={() => setModaleDonOuverte(true)}
                title={dict.paiementsEtDons.soutenirFaireUnDon}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 transition-colors cursor-pointer ${
                  sidebarCollapsed ? 'justify-center' : ''
                }`}
              >
                <Heart className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && (
                  <span className="whitespace-nowrap">{dict.paiementsEtDons.faireUnDon}</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => definirModaleDeconnexionOuverte(true)}
                title={dict.cadre.seDeconnecter}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer ${
                  sidebarCollapsed ? 'justify-center' : ''
                }`}
              >
                <LogOut className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="whitespace-nowrap">{dict.cadre.seDeconnecter}</span>}
              </button>
            </>
          )}
        </div>
      </aside>

      {/* Contenu principal */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Barre supérieure */}
        <header className="no-print h-14 sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3">
          {/* Gauche : Sélecteur d'entreprise + Menu "+ Nouveau" (ou libellé Console plateforme) */}
          {enModeConsolePlateforme ? (
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">{t('cadre.consolePlateformeNom', undefined, { nom: plateforme.platformName })}</span>
              </div>
              {listeEntreprises.length > 0 ? (
                <button
                  type="button"
                  onClick={() => basculerVersEntreprise(entreprise?.settings.id || listeEntreprises[0].settings.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Mode entreprise</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => definirModaleNouvelleEntrepriseOuverte(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{dict.cadre.creerMonEntreprise}</span>
                  <span className="sm:hidden">{dict.cadre.monEntrepriseCourt}</span>
                </button>
              )}
            </div>
          ) : !entreprise ? (
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => definirRoute('creer-entreprise')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{dict.cadre.creerMonEntreprise}</span>
                <span className="sm:hidden">{dict.cadre.monEntrepriseCourt}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0 shrink">
              {/* Sélecteur d'entreprise */}
              <div className="relative min-w-0">
                <button
                  type="button"
                  title={entreprise.settings.name}
                  onClick={() => {
                    setMenuEntrepriseOuvert((o) => !o);
                    setMenuNouveauOuvert(false);
                    setNotifOuvertes(false);
                    setMenuProfilOuvert(false);
                  }}
                  className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold w-full max-w-[132px] sm:max-w-[190px] xl:max-w-[230px] cursor-pointer"
                >
                  {entreprise.settings.logoDataUrl ? (
                    <img
                      src={entreprise.settings.logoDataUrl}
                      alt={entreprise.settings.name}
                      referrerPolicy="no-referrer"
                      className="w-4 h-4 rounded object-contain shrink-0"
                    />
                  ) : (
                    <Building2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                  <span className="truncate">{entreprise.settings.name}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>

                {menuEntrepriseOuvert && (
                  <div className="absolute left-0 mt-1.5 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-1.5 z-40">
                    <div className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-400">
                      {dict.barreSuperieure.changerEntreprise}
                    </div>
                    {listeEntreprises.map((comp) => (
                      <button
                        key={comp.settings.id}
                        type="button"
                        onClick={() => {
                          changerEntreprise(comp.settings.id);
                          setMenuEntrepriseOuvert(false);
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center gap-2.5 cursor-pointer ${
                          comp.settings.id === entreprise.settings.id
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {comp.settings.logoDataUrl ? (
                          <img
                            src={comp.settings.logoDataUrl}
                            alt={comp.settings.name}
                            referrerPolicy="no-referrer"
                            className="w-6 h-6 rounded object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
                          />
                        ) : (
                          <div className="w-6 h-6 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                            <Building2 className="w-3.5 h-3.5 text-slate-400" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{comp.settings.name}</div>
                          <div className="text-[11px] text-slate-400">
                            {comp.settings.city} · {comp.settings.primaryCurrency}
                          </div>
                        </div>
                      </button>
                    ))}
                    <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuEntrepriseOuvert(false);
                        definirModaleNouvelleEntrepriseOuverte(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      {dict.barreSuperieure.nouvelleEntreprise}
                    </button>
                  </div>
                )}
              </div>

              {/* Menu rapide "+ Nouveau" (désactivé si abonnement expiré à J+0) */}
              {!abonnementVerrouille && (
              <div className="relative hidden sm:block shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setMenuNouveauOuvert((o) => !o);
                    setMenuEntrepriseOuvert(false);
                    setNotifOuvertes(false);
                    setMenuProfilOuvert(false);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{dict.barreSuperieure.boutonNouveau.replace(/^\+\s*/, '')}</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-80" />
                </button>

                {menuNouveauOuvert && (
                  <div className="absolute left-0 mt-1.5 w-72 max-h-[75vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-1.5 z-40 grid grid-cols-1 gap-0.5">
                    {(
                      [
                        ['invoice', dict.creationRapide.facture, FileText],
                        ['prefacture', dict.creationRapide.prefacture, FileText],
                        ['quote', dict.creationRapide.devis, BookOpen],
                        ['customer_order', dict.creationRapide.commandeClient, ShoppingCart],
                        ['sales_receipt', dict.creationRapide.recuVente, Receipt],
                        ['payment_in', dict.creationRapide.encaissement, Coins],
                        ['customer_refund', dict.creationRapide.remboursementClient, RotateCcw],
                        ['expense', dict.creationRapide.depense, Receipt],
                        ['bill', dict.creationRapide.factureFournisseur, FileText],
                        ['purchase_order', dict.creationRapide.bonCommande, ShoppingCart],
                        ['batch_entry', dict.creationRapide.saisieLot, Layers],
                        ['recurring_tpl', dict.creationRapide.modeleRecurrent, Repeat],
                        ['customer', dict.creationRapide.client, Users],
                        ['vendor', dict.creationRapide.fournisseur, Building2],
                        ['product', dict.creationRapide.produit, Grid2x2],
                        ['journal', dict.creationRapide.ecriture, Calculator],
                        ['transfer', dict.creationRapide.virement, ArrowLeftRight],
                        ['bank_deposit', dict.creationRapide.depotBancaire, Landmark],
                        ['internal_task', dict.creationRapide.tacheInterne, CheckSquare],
                      ] as const
                    ).map(([cle, libelle, Icone]) => (
                      <button
                        key={cle}
                        type="button"
                        onClick={() => {
                          setMenuNouveauOuvert(false);
                          definirModaleRapide(cle);
                        }}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                      >
                        <Icone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>{libelle}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              )}
            </div>
          )}

          {/* Centre : Recherche globale (raccourci Ctrl+K conservé) */}
          {!estSuperuserSansDossier && Boolean(entreprise) && !abonnementVerrouille && (
            <button
              type="button"
              onClick={() => definirRechercheOuverte(true)}
              title={`${dict.cadre.rechercheGlobaleAria} (Ctrl+K)`}
              aria-label={dict.cadre.rechercheGlobaleAria}
              className="hidden lg:flex items-center gap-2 flex-1 min-w-0 max-w-[200px] xl:max-w-[260px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate text-left">{dict.barreSuperieure.recherchePlaceholder}</span>
            </button>
          )}

          {/* Droite : Actions barre supérieure */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!estSuperuserSansDossier && Boolean(entreprise) && !abonnementVerrouille && (
              <>
                <button
                  type="button"
                  onClick={() => definirRechercheOuverte(true)}
                  className="lg:hidden p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label={dict.cadre.rechercheGlobaleAria}
                >
                  <Search className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => definirAssistantOuvert(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  title={dict.cadre.assistantIaTitre}
                  aria-label={dict.barreSuperieure.assistant}
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="hidden xl:inline">{dict.barreSuperieure.assistant}</span>
                </button>
              </>
            )}

            <BoutonInstallerPwa variante="barre" />

            {/* Sélecteur de langue interface (FR / EN / HT / ES) */}
            <select
              aria-label={dict.cadre.langueInterfaceAria}
              value={langue}
              onChange={(e) => definirLangueInterface(e.target.value as CodeLangue)}
              className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              title={dict.cadre.langueTitre}
            >
              {LANGUES_SUPPORTEES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.shortLabel}
                </option>
              ))}
            </select>

            {/* Notifications (filtrées par rôle + statut lu/non lu persisté côté serveur) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const ouvrir = !notifOuvertes;
                  setNotifOuvertes(ouvrir);
                  setMenuEntrepriseOuvert(false);
                  setMenuNouveauOuvert(false);
                  setMenuProfilOuvert(false);
                  if (ouvrir) {
                    void rafraichirNotificationsServeur();
                  }
                }}
                className="relative p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label={dict.barreSuperieure.notifications}
              >
                <Bell className="w-4 h-4" />
                {nbNotifsNonLues > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-mono flex items-center justify-center">
                    {nbNotifsNonLues}
                  </span>
                )}
              </button>

              {notifOuvertes && (
                <div className="absolute right-0 mt-1.5 w-80 sm:w-96 max-h-[75vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3 z-40">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-semibold truncate">
                      {dict.cadre.alertesEtInvitations}
                      {nbNotifsNonLues > 0 ? ` (${nbNotifsNonLues})` : ''}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {nbNotifsNonLues > 0 && (
                        <button
                          type="button"
                          onClick={() => void marquerNotificationsLues(clesNonLues, 'lire')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                          title={dict.cadre.toutMarquerLu}
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span>{dict.cadre.toutMarquerLu}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotifOuvertes(false)}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                        aria-label={dict.actions.fermer}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 space-y-2 text-xs">
                    {pendingInvitations.map((inv) => {
                      const cleInv = inv.id || inv.code;
                      const cleNotifInv = construireCleInvitation(cleInv);
                      const estLue = ensembleClesLues.has(cleNotifInv);
                      const occupe = actionInvitationEnCours === cleInv;
                      return (
                        <div
                          key={cleInv}
                          className={`p-2.5 rounded-lg border space-y-2 transition-opacity ${
                            estLue
                              ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 opacity-75'
                              : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <MailPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                {!estLue && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0" />
                                )}
                                <span className="truncate">
                                  {t('cadre.invitationPour', undefined, {
                                    entreprise: inv.companyName || dict.cadre.entrepriseParDefaut,
                                  })}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                                {dict.cadre.rolePropose}{' '}
                                <strong>{(dict.roles as Record<string, string>)[inv.role] || inv.role}</strong> ·{' '}
                                {dict.cadre.codeLabel} <span className="font-mono">{inv.code}</span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void marquerNotificationsLues([cleNotifInv], estLue ? 'non_lu' : 'lire')
                              }
                              title={estLue ? dict.cadre.marquerCommeNonLu : dict.cadre.marquerCommeLu}
                              aria-label={estLue ? dict.cadre.marquerCommeNonLu : dict.cadre.marquerCommeLu}
                              className={`p-1 rounded-md shrink-0 cursor-pointer transition-colors ${
                                estLue
                                  ? 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700'
                                  : 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={occupe}
                              onClick={() => void gererActionInvitation(cleInv, 'refuser')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                            >
                              <X className="w-3 h-3" /> {dict.cadre.refuser}
                            </button>
                            <button
                              type="button"
                              disabled={occupe}
                              onClick={() => void gererActionInvitation(cleInv, 'accepter')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" /> {occupe ? dict.cadre.traitement : dict.cadre.accepter}
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {alertesCloche.map((alerte) => {
                      const estLue = ensembleClesLues.has(alerte.key);
                      const classeTitre = estLue
                        ? 'text-slate-600 dark:text-slate-400'
                        : alerte.ton === 'danger'
                          ? 'text-red-600 dark:text-red-400'
                          : alerte.ton === 'alerte'
                            ? 'text-amber-700 dark:text-amber-400'
                            : alerte.ton === 'info'
                              ? 'text-blue-700 dark:text-blue-400'
                              : 'text-slate-800 dark:text-slate-200';
                      const classePoint =
                        alerte.ton === 'danger'
                          ? 'bg-red-600'
                          : alerte.ton === 'alerte'
                            ? 'bg-amber-600'
                            : alerte.ton === 'info'
                              ? 'bg-blue-600'
                              : 'bg-emerald-600';
                      return (
                        <div
                          key={alerte.key}
                          className={`flex items-start gap-1.5 rounded-lg border transition-colors ${
                            estLue
                              ? 'border-transparent bg-slate-50/50 dark:bg-slate-800/25 opacity-70 hover:opacity-100'
                              : 'border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setNotifOuvertes(false);
                              if (!estLue) {
                                void marquerNotificationsLues([alerte.key], 'lire');
                              }
                              definirRoute(alerte.route, alerte.sousOnglet ?? null);
                            }}
                            className="flex-1 min-w-0 text-left p-2 cursor-pointer"
                          >
                            <div className={`flex items-center gap-1.5 font-semibold ${classeTitre}`}>
                              {!estLue && (
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${classePoint}`} />
                              )}
                              <span className="truncate">{alerte.titre}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {alerte.sousTitre}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void marquerNotificationsLues([alerte.key], estLue ? 'non_lu' : 'lire')
                            }
                            title={estLue ? dict.cadre.marquerCommeNonLu : dict.cadre.marquerCommeLu}
                            aria-label={estLue ? dict.cadre.marquerCommeNonLu : dict.cadre.marquerCommeLu}
                            className={`m-1.5 px-1.5 py-1 rounded-md text-[10px] font-medium shrink-0 inline-flex items-center gap-1 cursor-pointer transition-colors ${
                              estLue
                                ? 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700'
                                : 'text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            {estLue && <span>{dict.cadre.statutLu}</span>}
                          </button>
                        </div>
                      );
                    })}

                    {nbNotifsTotal === 0 && (
                      <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                        {dict.cadre.aucuneAlerte}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={basculerModeSombre}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title={workspace.darkMode ? dict.barreSuperieure.modeClair : dict.barreSuperieure.modeSombre}
              aria-label={dict.cadre.changerThemeAria}
            >
              {workspace.darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setMenuProfilOuvert((o) => !o);
                  setMenuEntrepriseOuvert(false);
                  setMenuNouveauOuvert(false);
                  setNotifOuvertes(false);
                }}
                className="flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                title={dict.cadre.compteConnecteAria}
                aria-label={dict.cadre.compteConnecteAria}
              >
                <AvatarUtilisateur
                  name={nomUtilisateurActif}
                  avatarDataUrl={avatarUtilisateurActif}
                  size="xs"
                />
                <div className="text-left leading-tight hidden xl:block">
                  <div className="text-xs font-semibold truncate max-w-[130px]">
                    {nomUtilisateurActif}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {(dict.roles as Record<string, string>)[currentUserRole] || currentUserRole}
                  </div>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
              </button>

              {menuProfilOuvert && (
                <div className="absolute right-0 mt-1.5 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-1.5 z-40">
                  <div className="px-2.5 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
                    <AvatarUtilisateur
                      name={nomUtilisateurActif}
                      avatarDataUrl={avatarUtilisateurActif}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {nomUtilisateurActif}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {(dict.roles as Record<string, string>)[currentUserRole] || currentUserRole}
                      </div>
                    </div>
                  </div>
                  <div className="pt-1 space-y-0.5">
                    {aAccesPlateforme && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuProfilOuvert(false);
                            definirRoute('admin-plateforme');
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>{dict.cadre.consolePlateforme}</span>
                        </button>
                        {isSuperuser && (
                          <a
                            href={obtenirUrlAdminDjango()}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setMenuProfilOuvert(false)}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span>{dict.cadre.adminDjangoCourt}</span>
                          </a>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMenuProfilOuvert(false);
                        definirRoute('profil');
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                    >
                      <User className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>{dict.cadre.monProfilPhoto}</span>
                    </button>
                    {!estSuperuserSansDossier &&
                      peutAccederRoute(currentUserRole, 'utilisateurs', aAccesPlateforme) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuProfilOuvert(false);
                          definirRoute('utilisateurs');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>{dict.navigation.utilisateurs}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMenuProfilOuvert(false);
                        afficherAccueilPublic(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span>{dict.cadre.accueilPublic}</span>
                    </button>
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuProfilOuvert(false);
                        definirModaleDeconnexionOuverte(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-left cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5 shrink-0" />
                      <span>{dict.cadre.seDeconnecterMenu}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Bannière d'échec de sauvegarde serveur (persistance refusée) */}
        {saveError && (
          <div
            role="alert"
            className="no-print border-b border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-red-900 dark:text-red-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              <span className="font-medium">
                <strong>Rien n’a été enregistré :</strong> {saveError}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  effacerErreurSauvegarde();
                  void initialiserDepuisApi();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Recharger depuis le serveur
              </button>
              <button
                type="button"
                onClick={effacerErreurSauvegarde}
                className="p-1 rounded text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50 cursor-pointer"
                aria-label="Fermer l'alerte d'enregistrement"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Bannière discrète de quota local ou rappel de sauvegarde hebdomadaire */}
        {!estSuperuserSansDossier && !estUtilisateurSansDossier && !banniereSauvegardeMasquee && (infoQuota.isWarning || sauvegardeHebdoDue) && (
          <div className="no-print border-b border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="truncate">
                {infoQuota.isWarning
                  ? t('cadre.quotaAlerte', undefined, { pct: infoQuota.percentUsed })
                  : dict.cadre.rappelHebdo}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={gererSauvegardeRapide}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> {dict.cadre.sauvegarderJson}
              </button>
              <button
                type="button"
                onClick={() => setBanniereSauvegardeMasquee(true)}
                className="p-1 rounded text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer"
                aria-label={dict.cadre.masquerRappelAria}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Bannière d'abonnement (pré-expiration essai, essai expiré, paiement en attente) */}
        {abonnementActif &&
          (alerteEssai.isWarning ||
            abonnementActif.status === 'expire' ||
            abonnementActif.status === 'en_attente_paiement') && (
            <div
              className={`no-print border-b px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                abonnementActif.status === 'expire'
                  ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/35 text-red-900 dark:text-red-100'
                  : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-100'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {abonnementActif.status === 'expire'
                    ? dict.cadre.abonnementExpire
                    : abonnementActif.status === 'en_attente_paiement'
                      ? dict.cadre.abonnementAttentePaiement
                      : alerteEssai.daysRemaining !== null
                        ? (() => {
                            const dateEch = (
                              obtenirDateEcheanceEffective(abonnementActif) ||
                              abonnementActif.trialEndAt ||
                              ''
                            ).slice(0, 10);
                            const estEssaiActif = abonnementActif.status === 'essai';
                            const planNomBan =
                              abonnementActif.planNameSnapshot || abonnementActif.planCode;
                            if (alerteEssai.isDueToday || alerteEssai.daysRemaining <= 0) {
                              return estEssaiActif
                                ? dict.cadre.essaiExpireAujourdhui
                                : t('cadre.forfaitExpireAujourdhui', undefined, {
                                    plan: planNomBan,
                                    date: dateEch,
                                  });
                            }
                            return estEssaiActif
                              ? t(
                                  alerteEssai.daysRemaining === 1
                                    ? 'cadre.essaiExpireDansSingulier'
                                    : 'cadre.essaiExpireDansPluriel',
                                  undefined,
                                  {
                                    jours: alerteEssai.daysRemaining,
                                    date: dateEch,
                                  }
                                )
                              : t(
                                  alerteEssai.daysRemaining === 1
                                    ? 'cadre.forfaitExpireDansSingulier'
                                    : 'cadre.forfaitExpireDansPluriel',
                                  undefined,
                                  {
                                    plan: planNomBan,
                                    jours: alerteEssai.daysRemaining,
                                    date: dateEch,
                                  }
                                );
                          })()
                        : alerteEssai.message}
                </span>
              </div>
              {activeRoute !== 'abonnement' && (
                <button
                  type="button"
                  onClick={() => definirRoute('abonnement')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" /> {dict.cadre.gererAbonnement}
                </button>
              )}
            </div>
          )}

        {/* Annonces globales plateforme & bandeau de maintenance */}
        {(maintenanceServeur.mode || (maintenanceServeur.notice || plateforme.maintenanceNotice || '').trim() !== '') && (
          <div className="no-print border-b border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 px-3 sm:px-6 py-2 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="font-medium">
              {maintenanceServeur.notice || plateforme.maintenanceNotice || 'Maintenance plateforme en cours.'}
            </span>
          </div>
        )}

        {annoncesActives
          .filter((a) => !annoncesMasquees[a.id])
          .map((a) => (
            <div
              key={a.id}
              className={`no-print border-b px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs ${
                a.severity === 'maintenance'
                  ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/35 text-red-900 dark:text-red-100'
                  : a.severity === 'warning'
                    ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-100'
                    : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-100'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="w-3.5 h-3.5 shrink-0" />
                <span className="font-semibold shrink-0">{a.title}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{a.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setAnnoncesMasquees((prev) => ({ ...prev, [a.id]: true }))}
                className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
                aria-label={dict.actions.fermer}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}

        {/* Rappel 2FA obligatoire pour les comptes plateforme */}
        {aAccesPlateforme && require2faSetup && (
          <div className="no-print border-b border-amber-300 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="font-medium">
                La double authentification (2FA) est obligatoire pour votre compte plateforme.
              </span>
            </div>
            {activeRoute !== 'profil' && (
              <button
                type="button"
                onClick={() => definirRoute('profil')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Configurer la 2FA
              </button>
            )}
          </div>
        )}

        {/* Corps principal */}
        <main
          className={`flex-1 p-4 sm:p-6 pb-24 md:pb-8 w-full mx-auto ${
            (estUtilisateurSansDossier && activeRoute === 'creer-entreprise') ||
            afficherEcranAbonnementExpire ||
            (abonnementVerrouille && activeRoute === 'abonnement')
              ? 'lg:px-8'
              : 'max-w-[1440px]'
          }`}
        >
          {abonnementVerrouille && activeRoute === 'abonnement' && (
            <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
              <Lock className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{dict.verrouillageAbonnement.bannierePageAbonnement}</span>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Navigation inférieure Mobile (< md) */}
      {enModeConsolePlateforme ? (
        <nav className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3">
          <button
            type="button"
            onClick={() => basculerVersConsole('vue-ensemble')}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium ${
              activeRoute === 'admin-plateforme'
                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <ShieldCheck className="w-5 h-5" />
            <span>{dict.cadre.mobilePlateforme}</span>
          </button>
          <button
            type="button"
            onClick={() => definirRoute('aide')}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium ${
              activeRoute === 'aide'
                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <CircleHelp className="w-5 h-5" />
            <span>{dict.cadre.mobileAide}</span>
          </button>
          <button
            type="button"
            onClick={() => setMenuMobileOuvert(true)}
            className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            <Menu className="w-5 h-5" />
            <span>{dict.navigation.plus}</span>
          </button>
        </nav>
      ) : (
        <nav className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-5">
          {(
            [
              ['tableau-de-bord', dict.cadre.mobileAccueil, LayoutDashboard],
              ['ventes', dict.navigation.ventes, TrendingUp],
              ['depenses', dict.navigation.depenses, Receipt],
              ['banque', dict.navigation.banque, Landmark],
            ] as const
          ).map(([id, libelle, Icone]) => {
            const actif = activeRoute === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => definirRoute(id)}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium ${
                  actif ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icone className="w-5 h-5" />
                <span>{libelle}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMenuMobileOuvert(true)}
            className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            <Menu className="w-5 h-5" />
            <span>{dict.navigation.plus}</span>
          </button>
        </nav>
      )}

      {/* Panneau "Plus" Mobile */}
      {menuMobileOuvert && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex justify-end md:hidden">
          <div className="w-80 max-w-full bg-white dark:bg-slate-900 h-full overflow-y-auto overscroll-contain p-4 flex flex-col gap-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                {plateforme.logoDataUrl && (
                  <img
                    src={plateforme.logoDataUrl}
                    alt={plateforme.platformName}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-md object-contain bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
                  />
                )}
                <span className="font-display font-bold text-base truncate">{plateforme.platformName}</span>
              </div>
              <button
                type="button"
                onClick={() => setMenuMobileOuvert(false)}
                className="p-1.5 rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sélecteur de contexte mobile (Superuser / rôles plateforme uniquement) */}
            {aAccesPlateforme && (
              <div className="space-y-1.5 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-semibold text-slate-400">Espace actif</div>
                <button
                  type="button"
                  onClick={() => basculerVersConsole('vue-ensemble')}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                    enModeConsolePlateforme
                      ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span className="truncate flex-1 text-left">Console Plateforme (Admin)</span>
                  {enModeConsolePlateforme && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
                {listeEntreprises.map((comp) => {
                  const estActive =
                    !enModeConsolePlateforme && comp.settings.id === workspace.activeCompanyId;
                  return (
                    <button
                      key={comp.settings.id}
                      type="button"
                      onClick={() => basculerVersEntreprise(comp.settings.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                        estActive
                          ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Building2 className="w-4 h-4 shrink-0" />
                      <span className="truncate flex-1 text-left">{comp.settings.name}</span>
                      {estActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setMenuMobileOuvert(false);
                    definirModaleNouvelleEntrepriseOuverte(true);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{dict.cadre.creerMonEntreprise}</span>
                </button>
              </div>
            )}

            {!enModeConsolePlateforme && !estUtilisateurSansDossier && (
              <div className="grid grid-cols-2 gap-2">
                <BoutonPrincipal
                  onClick={() => {
                    setMenuMobileOuvert(false);
                    definirModaleRapide('expense');
                  }}
                >
                  <Plus className="w-3.5 h-3.5" /> {dict.cadre.mobileDepense}
                </BoutonPrincipal>
                <BoutonSecondaire
                  onClick={() => {
                    setMenuMobileOuvert(false);
                    definirModaleRapide('invoice');
                  }}
                >
                  <Plus className="w-3.5 h-3.5" /> {dict.cadre.mobileFacture}
                </BoutonSecondaire>
              </div>
            )}

            {enModeConsolePlateforme &&
              groupesConsolePlateforme.map((groupe) => {
                const itemsAutorises = groupe.items.filter((item) =>
                  peutAccederSectionAdminPlateforme(actorRolePlateforme, item.id)
                );
                const afficherDjangoAdmin = Boolean(groupe.includeDjangoAdmin && isSuperuser);
                if (itemsAutorises.length === 0 && !afficherDjangoAdmin) return null;
                return (
                  <div key={groupe.label}>
                    <div className="text-[11px] font-semibold text-slate-400 mb-1.5">
                      {groupe.label}
                    </div>
                    <div className="space-y-1">
                      {itemsAutorises.map((item) => {
                        const Icone = item.icon;
                        const actif =
                          activeRoute === 'admin-plateforme' && sectionConsoleActive === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => basculerVersConsole(item.id)}
                            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                              actif
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <Icone className="w-4 h-4 shrink-0" />
                            <span className="truncate flex-1 text-left">{item.label}</span>
                            {typeof item.badge === 'number' && item.badge > 0 && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[11px] font-mono font-semibold tabular-nums leading-none">
                                {item.badge}
                              </span>
                            )}
                            {item.statusDot && (
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  item.statusDot === 'ok'
                                    ? 'bg-emerald-500'
                                    : item.statusDot === 'warn'
                                      ? 'bg-amber-500'
                                      : 'bg-slate-300 dark:bg-slate-600'
                                }`}
                              />
                            )}
                          </button>
                        );
                      })}
                      {afficherDjangoAdmin && (
                        <a
                          href={obtenirUrlAdminDjango()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300"
                        >
                          <ExternalLink className="w-4 h-4 shrink-0" />
                          <span>{dict.cadre.djangoAdmin}</span>
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}

            {enModeConsolePlateforme && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    definirRoute('profil');
                    setMenuMobileOuvert(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                    activeRoute === 'profil'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <User className="w-4 h-4" />
                  <span>{dict.cadre.monProfilPhoto}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    definirRoute('aide');
                    setMenuMobileOuvert(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                    activeRoute === 'aide'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <CircleHelp className="w-4 h-4" />
                  <span>{dict.navigation.aide}</span>
                </button>
                <BoutonInstallerPwa variante="lateral" repli={false} />
              </div>
            )}

            {estUtilisateurSansDossier && (
              <div>
                <div className="text-[11px] font-semibold text-slate-400 mb-1.5">
                  {dict.groupesNavigation.organisation}
                </div>
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      definirRoute('creer-entreprise');
                      setMenuMobileOuvert(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      activeRoute === 'creer-entreprise'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    <span>{dict.cadre.creerMonEntreprise}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      definirRoute('profil');
                      setMenuMobileOuvert(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      activeRoute === 'profil'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <User className="w-4 h-4" />
                    <span>{dict.cadre.monProfilPhoto}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      definirRoute('aide');
                      setMenuMobileOuvert(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      activeRoute === 'aide'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <CircleHelp className="w-4 h-4" />
                    <span>{dict.navigation.aide}</span>
                  </button>
                </div>
              </div>
            )}

            {!enModeConsolePlateforme &&
              !estUtilisateurSansDossier &&
              groupesNavigation.map((g) => {
                const itemsAutorises = g.items.filter((item) =>
                  peutAccederRoute(currentUserRole, item.id, aAccesPlateforme)
                );
                if (itemsAutorises.length === 0) return null;
                return (
                  <div key={g.label}>
                    <div className="text-[11px] font-semibold text-slate-400 mb-1.5">{g.label}</div>
                    <div className="space-y-1">
                      {itemsAutorises.map((item) => {
                        const Icone = item.icon;
                        const verrouille =
                          abonnementVerrouille &&
                          !estRouteAutoriseeSiAbonnementExpire(item.id, currentUserRole, aAccesPlateforme);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={verrouille}
                            onClick={() => {
                              if (verrouille) return;
                              definirRoute(item.id);
                              setMenuMobileOuvert(false);
                            }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                              verrouille
                                ? 'opacity-45 text-slate-400 dark:text-slate-600 cursor-not-allowed'
                                : activeRoute === item.id
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <Icone className="w-4 h-4" />
                            <span>{item.label}</span>
                            {verrouille && <Lock className="w-3.5 h-3.5 ml-auto text-slate-400" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

            <div className="pt-3 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMenuMobileOuvert(false);
                  afficherAccueilPublic(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Globe className="w-4 h-4" />
                <span>{dict.cadre.accueilPublic}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuMobileOuvert(false);
                  definirModaleDeconnexionOuverte(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30"
              >
                <LogOut className="w-4 h-4" />
                <span>{dict.cadre.seDeconnecter}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale de création d'entreprise par profil pays & secteur */}
      <Modale
        open={newCompanyModalOpen}
        onClose={() => {
          if (!creationEntrepriseEnCours) definirModaleNouvelleEntrepriseOuverte(false);
        }}
        title={dict.cadre.modaleEntTitre}
        subtitle={dict.cadre.modaleEntSousTitre}
        maxWidthClass="max-w-4xl"
      >
        <form onSubmit={gererCreationEntreprise} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.cadre.raisonSocialeLabel}</label>
            <input
              type="text"
              required
              value={nomNouvelleEnt}
              onChange={(e) => setNomNouvelleEnt(e.target.value)}
              placeholder={dict.cadre.raisonSocialePlaceholder}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">{dict.cadre.profilPaysLabel}</label>
              <select
                value={packNouvelleEnt}
                onChange={(e) => appliquerPackNouvelleEnt(e.target.value as CodePackPays)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {packsPays.map((pack) => (
                  <option key={pack.code} value={pack.code}>
                    {pack.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">{dict.cadre.secteurLabel}</label>
              <select
                value={secteurNouvelleEnt}
                onChange={(e) => setSecteurNouvelleEnt(e.target.value as ParametresEntreprise['sector'])}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="commerce">{dict.cadre.secteurs.commerce}</option>
                <option value="services">{dict.cadre.secteurs.services}</option>
                <option value="ong">{dict.cadre.secteurs.ong}</option>
                <option value="ecole">{dict.cadre.secteurs.ecole}</option>
                <option value="construction">{dict.cadre.secteurs.construction}</option>
                <option value="restaurant">{dict.cadre.secteurs.restaurant}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">{dict.cadre.paysLabel}</label>
              <input
                type="text"
                value={paysNouvelleEnt}
                onChange={(e) => setPaysNouvelleEnt(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">{dict.cadre.devisePrincipaleLabel}</label>
              <select
                value={deviseNouvelleEnt}
                onChange={(e) => setDeviseNouvelleEnt(e.target.value as CodeDevise)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {listerDevises().map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code} — {langue === 'en' ? d.nameEn : langue === 'es' ? d.nameEs : langue === 'ht' ? d.nameHt : d.nameFr}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">{dict.cadre.villeLabel}</label>
              <input
                type="text"
                value={villeNouvelleEnt}
                onChange={(e) => setVilleNouvelleEnt(e.target.value)}
                placeholder={obtenirPackPays(packNouvelleEnt).defaultCity}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                {t('cadre.idFiscalLabel', undefined, { label: obtenirPackPays(packNouvelleEnt).taxIdLabel })}
              </label>
              <input
                type="text"
                value={nifNouvelleEnt}
                onChange={(e) => setNifNouvelleEnt(e.target.value)}
                placeholder={obtenirPackPays(packNouvelleEnt).taxIdPlaceholder}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
            <SelecteurForfaitSouscription
              mode="inscription"
              plans={subscriptionSummary?.plans?.length ? subscriptionSummary.plans : workspace.plans || AUCUN_PLAN}
              selectedPlanCode={planNouvelleEnt}
              selectedModality={modaliteNouvelleEnt}
              selectedCycle={cycleNouvelleEnt}
              onChangePlan={setPlanNouvelleEnt}
              onChangeModality={setModaliteNouvelleEnt}
              onChangeCycle={setCycleNouvelleEnt}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <BoutonSecondaire
              onClick={() => definirModaleNouvelleEntrepriseOuverte(false)}
              disabled={creationEntrepriseEnCours}
            >
              {dict.actions.annuler}
            </BoutonSecondaire>
            <BoutonPrincipal type="submit" disabled={creationEntrepriseEnCours}>
              {creationEntrepriseEnCours ? dict.cadre.creationEnCours : dict.cadre.creerEntrepriseBtn}
            </BoutonPrincipal>
          </div>
        </form>
      </Modale>
      <ModaleDonPlateforme
        open={modaleDonOuverte}
        onClose={() => setModaleDonOuverte(false)}
        platformName={plateforme.platformName || 'ClairLivre'}
        defaultDonorName={nomUtilisateurActif || ''}
        companyName={entreprise?.settings.name || ''}
      />
      {!estSuperuserSansDossier &&
        !estUtilisateurSansDossier &&
        abonnementActif &&
        !abonnementVerrouille && (
          <CompteAReboursExpiration
            subscription={abonnementActif}
            onOpenSubscription={() => definirRoute('abonnement')}
            onExpired={() => void rafraichirMonAbonnement()}
          />
        )}
    </div>
  );
}
