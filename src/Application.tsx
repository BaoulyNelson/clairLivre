// ============================================================================
// POINT D'ENTRÉE APPLICATIF — CLAIRLIVRE
// ============================================================================

import React, { useEffect, useState } from 'react';
import { Building2, LogOut, Plus, Settings, UserCheck } from 'lucide-react';
import {
  PageVerificationEmail,
  extraireJetonVerificationDepuisHash,
} from './composants/authentification/VerificationEmailComposants';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  ConteneurNotifications,
} from './composants/interface/ComposantsCommuns';
import { EcranAbonnementExpire } from './composants/abonnement/EcranAbonnementExpire';
import { CadreApplication } from './composants/miseEnPage/CadreApplication';
import { SuperpositionPwa } from './composants/pwa/ComposantsPwa';
import { ModaleChangementMotDePasseRequis } from './composants/superpositions/ModaleChangementMotDePasseRequis';
import { ModaleDeconnexion } from './composants/superpositions/ModaleDeconnexion';
import { SuperpositionsGlobales } from './composants/superpositions/SuperpositionsGlobales';
import { ModalesCreationRapide } from './composants/transactions/ModalesTransactions';
import { utiliserMagasinApplication } from './etat/magasinApplication';
import { PageAbonnement } from './pages/PageAbonnement';
import { PageAccueilPublique } from './pages/PageAccueilPublique';
import { PageAdminPlateforme } from './pages/PageAdminPlateforme';
import { PageAide } from './pages/PageAide';
import { PageAutomatisation } from './pages/PageAutomatisation';
import { PageBanque } from './pages/PageBanque';
import { PageComptabilite } from './pages/PageComptabilite';
import { PageDepenses } from './pages/PageDepenses';
import { PageDocuments } from './pages/PageDocuments';
import { PageEspaceComptable } from './pages/PageEspaceComptable';
import { PageIntegrations } from './pages/PageIntegrations';
import { PageMultiDevises } from './pages/PageMultiDevises';
import { PagePaie } from './pages/PagePaie';
import { PageParametres } from './pages/PageParametres';
import { PageProfil } from './pages/PageProfil';
import { PageProjets } from './pages/PageProjets';
import { PageRapports } from './pages/PageRapports';
import { PageTableauDeBord } from './pages/PageTableauDeBord';
import { PageTaxes } from './pages/PageTaxes';
import { PageUtilisateurs } from './pages/PageUtilisateurs';
import { PageCaissePOS } from './pages/PageCaissePOS';
import { PageVentes } from './pages/PageVentes';
import { estAbonnementVerrouille } from './services/serviceAbonnement';
import { utiliserTraduction } from './traductions';
import {
  analyserNavigationUrl,
  estRouteAutoriseeSiAbonnementExpire,
  peutAccederRoute,
} from './utilitaires/permissionsRoutes';

export default function Application() {
  const { t } = utiliserTraduction();
  const workspace = utiliserMagasinApplication((s) => s.workspace);
  const activeRoute = utiliserMagasinApplication((s) => s.activeRoute);
  const definirRoute = utiliserMagasinApplication((s) => s.definirRoute);
  const changerEntreprise = utiliserMagasinApplication((s) => s.changerEntreprise);
  const companySwitchCount = utiliserMagasinApplication((s) => s.companySwitchCount);
  const isAuthenticated = utiliserMagasinApplication((s) => s.isAuthenticated);
  const isSuperuser = utiliserMagasinApplication((s) => s.isSuperuser);
  const currentUserRole = utiliserMagasinApplication((s) => s.currentUserRole);
  const attachedCompaniesCount = utiliserMagasinApplication((s) => s.attachedCompaniesCount);
  const apiReady = utiliserMagasinApplication((s) => s.apiReady);
  const initialiserDepuisApi = utiliserMagasinApplication((s) => s.initialiserDepuisApi);
  const viewingPublicLanding = utiliserMagasinApplication((s) => s.viewingPublicLanding);
  const obtenirConfigPlateforme = utiliserMagasinApplication((s) => s.obtenirConfigPlateforme);
  const definirModaleNouvelleEntrepriseOuverte = utiliserMagasinApplication(
    (s) => s.definirModaleNouvelleEntrepriseOuverte
  );
  const definirModaleDeconnexionOuverte = utiliserMagasinApplication(
    (s) => s.definirModaleDeconnexionOuverte
  );
  const subscriptionSummary = utiliserMagasinApplication((s) => s.subscriptionSummary);
  const rafraichirMonAbonnement = utiliserMagasinApplication((s) => s.rafraichirMonAbonnement);
  const plateforme = workspace.platform ?? obtenirConfigPlateforme();
  const entrepriseActive = workspace.companies[workspace.activeCompanyId];
  const estSuperuserSansDossier = isAuthenticated && isSuperuser && attachedCompaniesCount === 0;
  const abonnementCourant = !estSuperuserSansDossier
    ? subscriptionSummary?.subscription || entrepriseActive?.subscription
    : undefined;
  const abonnementVerrouille = Boolean(
    isAuthenticated &&
      !estSuperuserSansDossier &&
      entrepriseActive &&
      estAbonnementVerrouille(abonnementCourant)
  );

  const [routeVerifEmail, setRouteVerifEmail] = useState(() =>
    extraireJetonVerificationDepuisHash()
  );
  const [emailPreRempliVerif, setEmailPreRempliVerif] = useState<string | undefined>(undefined);

  useEffect(() => {
    void initialiserDepuisApi();
  }, [initialiserDepuisApi]);

  useEffect(() => {
    const syncVerifRoute = () => {
      setRouteVerifEmail(extraireJetonVerificationDepuisHash());
    };
    window.addEventListener('hashchange', syncVerifRoute);
    return () => window.removeEventListener('hashchange', syncVerifRoute);
  }, []);

  useEffect(() => {
    document.title = `${plateforme.platformName} — ${plateforme.tagline}`;
  }, [plateforme.platformName, plateforme.tagline]);

  // Réagir immédiatement à un refus serveur HTTP 402 (échéance J+0)
  useEffect(() => {
    const onSubExpired = () => {
      if (isAuthenticated && !estSuperuserSansDossier) {
        void rafraichirMonAbonnement();
      }
    };
    window.addEventListener('clairlivre:subscription-expired', onSubExpired);
    return () => window.removeEventListener('clairlivre:subscription-expired', onSubExpired);
  }, [estSuperuserSansDossier, isAuthenticated, rafraichirMonAbonnement]);

  // Synchronisation avec la navigation navigateur (boutons Précédent / Suivant & changement d'entreprise via URL)
  useEffect(() => {
    const onHashChange = () => {
      if (extraireJetonVerificationDepuisHash().estRouteVerification) {
        return;
      }
      const nav = analyserNavigationUrl();
      if (
        nav.companyIdFromUrl &&
        nav.companyIdFromUrl !== workspace.activeCompanyId &&
        workspace.companies[nav.companyIdFromUrl]
      ) {
        changerEntreprise(nav.companyIdFromUrl);
        return;
      }
      if (estSuperuserSansDossier && !['admin-plateforme', 'aide', 'profil'].includes(nav.route)) {
        definirRoute('admin-plateforme');
        return;
      }
      if (isAuthenticated && !estSuperuserSansDossier && !peutAccederRoute(currentUserRole, nav.route, isSuperuser)) {
        definirRoute('tableau-de-bord');
        return;
      }
      if (nav.route !== activeRoute) {
        definirRoute(nav.route, nav.subTab);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [
    activeRoute,
    changerEntreprise,
    currentUserRole,
    definirRoute,
    estSuperuserSansDossier,
    isAuthenticated,
    isSuperuser,
    workspace.activeCompanyId,
    workspace.companies,
  ]);

  useEffect(() => {
    if (
      estSuperuserSansDossier &&
      activeRoute !== 'admin-plateforme' &&
      activeRoute !== 'aide' &&
      activeRoute !== 'profil'
    ) {
      definirRoute('admin-plateforme');
    }
  }, [estSuperuserSansDossier, activeRoute, definirRoute]);

  useEffect(() => {
    const peutGererFacturation =
      currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur' || isSuperuser;
    if (
      isAuthenticated &&
      !estSuperuserSansDossier &&
      entrepriseActive &&
      abonnementCourant?.status === 'en_attente_paiement' &&
      peutGererFacturation &&
      !estRouteAutoriseeSiAbonnementExpire(activeRoute, currentUserRole, isSuperuser)
    ) {
      definirRoute('abonnement');
    }
  }, [
    abonnementCourant?.status,
    activeRoute,
    currentUserRole,
    definirRoute,
    entrepriseActive,
    estSuperuserSansDossier,
    isAuthenticated,
    isSuperuser,
  ]);

  const afficherPage = () => {
    if (estSuperuserSansDossier) {
      if (activeRoute === 'aide') return <PageAide />;
      if (activeRoute === 'profil') return <PageProfil />;
      return <PageAdminPlateforme />;
    }
    if (!entrepriseActive) {
      if (activeRoute === 'aide') return <PageAide />;
      if (activeRoute === 'profil') return <PageProfil />;
      return (
        <div className="max-w-xl mx-auto my-12 p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center space-y-5 shadow-sm">
          <div className="w-12 h-12 mx-auto rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <Building2 className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
              Aucune entreprise rattachée à votre compte
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              Votre espace est connecté à la base de données et ne contient encore aucun dossier comptable. Créez votre première entreprise pour démarrer.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <BoutonPrincipal onClick={() => definirModaleNouvelleEntrepriseOuverte(true)}>
              <Plus className="w-4 h-4" /> Créer mon entreprise
            </BoutonPrincipal>
            <BoutonSecondaire onClick={() => definirRoute('profil')}>
              <span className="inline-flex items-center gap-1" aria-hidden="true">
                <UserCheck className="w-4 h-4" />
                <Settings className="w-3.5 h-3.5 opacity-80" />
              </span>
              Mon profil
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleDeconnexionOuverte(true)}>
              <LogOut className="w-4 h-4" /> Se déconnecter
            </BoutonSecondaire>
          </div>
        </div>
      );
    }
    if (
      abonnementVerrouille &&
      !estRouteAutoriseeSiAbonnementExpire(activeRoute, currentUserRole, isSuperuser)
    ) {
      return <EcranAbonnementExpire />;
    }
    switch (activeRoute) {
      case 'tableau-de-bord':
        return <PageTableauDeBord />;
      case 'banque':
        return <PageBanque />;
      case 'ventes':
        return <PageVentes />;
      case 'caisse-pos':
        return <PageCaissePOS />;
      case 'depenses':
        return <PageDepenses />;
      case 'comptabilite':
        return <PageComptabilite />;
      case 'multi-devises':
        return <PageMultiDevises />;
      case 'taxes':
        return <PageTaxes />;
      case 'paie':
        return <PagePaie />;
      case 'projets':
        return <PageProjets />;
      case 'rapports':
        return <PageRapports />;
      case 'automatisation':
        return <PageAutomatisation />;
      case 'documents':
        return <PageDocuments />;
      case 'integrations':
        return <PageIntegrations />;
      case 'espace-comptable':
        return <PageEspaceComptable />;
      case 'abonnement':
        return <PageAbonnement />;
      case 'profil':
        return <PageProfil />;
      case 'utilisateurs':
        return <PageUtilisateurs />;
      case 'parametres':
        return <PageParametres />;
      case 'admin-plateforme':
        return isSuperuser ? <PageAdminPlateforme /> : <PageTableauDeBord />;
      case 'aide':
        return <PageAide />;
      default:
        return <PageTableauDeBord />;
    }
  };

  if (routeVerifEmail.estRouteVerification) {
    return (
      <>
        <PageVerificationEmail
          token={routeVerifEmail.token}
          platformName={plateforme.platformName}
          onTerminer={(emailConfirme) => {
            if (emailConfirme) {
              setEmailPreRempliVerif(emailConfirme);
            }
            window.location.hash = '#/';
            setRouteVerifEmail({ estRouteVerification: false, token: '' });
          }}
        />
        <ConteneurNotifications />
      </>
    );
  }

  if (!apiReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 mx-auto rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
          <p className="text-sm font-medium">{t('application.connexionApi', undefined, { plateforme: plateforme.platformName })}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {!isAuthenticated || viewingPublicLanding ? (
        <PageAccueilPublique
          initialVerifiedEmail={emailPreRempliVerif}
          onInitialVerifiedEmailConsumed={() => setEmailPreRempliVerif(undefined)}
        />
      ) : (
        <>
          <CadreApplication>
            <div key={`${workspace.activeCompanyId}-${companySwitchCount}`}>{afficherPage()}</div>
          </CadreApplication>
          {Boolean(entrepriseActive) && !abonnementVerrouille && <ModalesCreationRapide />}
          {Boolean(entrepriseActive) && !abonnementVerrouille && <SuperpositionsGlobales />}
        </>
      )}
      <ModaleChangementMotDePasseRequis />
      <ModaleDeconnexion />
      <ConteneurNotifications />
      <SuperpositionPwa
        onReconnexion={() => {
          if (!isAuthenticated) {
            void initialiserDepuisApi();
          }
        }}
      />
    </>
  );
}
