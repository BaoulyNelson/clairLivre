// ============================================================================
// POINT D'ENTRÉE APPLICATIF — CLAIRLIVRE
// ============================================================================

import React, { useEffect, useState } from 'react';
import { AppSplashLoader } from './composants/authentification/AppSplashLoader';
import {
  PageVerificationEmail,
  extraireJetonVerificationDepuisHash,
} from './composants/authentification/VerificationEmailComposants';
import { PageCreationEntreprise } from './composants/accueil/PageCreationEntreprise';
import { ConteneurNotifications } from './composants/interface/ComposantsCommuns';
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
import {
  PagePortailFacturePublique,
  extraireJetonFactureDepuisUrl,
} from './composants/ventes/PagePortailFacturePublique';
import { estAbonnementVerrouille } from './services/serviceAbonnement';
import {
  analyserNavigationUrl,
  estRouteAutoriseeSiAbonnementExpire,
  peutAccederRoute,
} from './utilitaires/permissionsRoutes';

export default function Application() {
  const workspace = utiliserMagasinApplication((s) => s.workspace);
  const activeRoute = utiliserMagasinApplication((s) => s.activeRoute);
  const activeSubTab = utiliserMagasinApplication((s) => s.activeSubTab);
  const definirRoute = utiliserMagasinApplication((s) => s.definirRoute);
  const definirSousOnglet = utiliserMagasinApplication((s) => s.definirSousOnglet);
  const changerEntreprise = utiliserMagasinApplication((s) => s.changerEntreprise);
  const companySwitchCount = utiliserMagasinApplication((s) => s.companySwitchCount);
  const isAuthenticated = utiliserMagasinApplication((s) => s.isAuthenticated);
  const isSuperuser = utiliserMagasinApplication((s) => s.isSuperuser);
  const platformRole = utiliserMagasinApplication((s) => s.platformRole);
  const currentUserRole = utiliserMagasinApplication((s) => s.currentUserRole);
  const attachedCompaniesCount = utiliserMagasinApplication((s) => s.attachedCompaniesCount);
  const apiReady = utiliserMagasinApplication((s) => s.apiReady);
  const postLoginSplashActive = utiliserMagasinApplication((s) => s.postLoginSplashActive);
  const splashStage = utiliserMagasinApplication((s) => s.splashStage);
  const splashError = utiliserMagasinApplication((s) => s.splashError);
  const mustChangePassword = utiliserMagasinApplication((s) => s.mustChangePassword);
  const initialiserDepuisApi = utiliserMagasinApplication((s) => s.initialiserDepuisApi);
  const viewingPublicLanding = utiliserMagasinApplication((s) => s.viewingPublicLanding);
  const obtenirConfigPlateforme = utiliserMagasinApplication((s) => s.obtenirConfigPlateforme);
  const subscriptionSummary = utiliserMagasinApplication((s) => s.subscriptionSummary);
  const rafraichirMonAbonnement = utiliserMagasinApplication((s) => s.rafraichirMonAbonnement);
  const plateforme = workspace.platform ?? obtenirConfigPlateforme();
  const entrepriseActive = workspace.companies[workspace.activeCompanyId];
  const aAccesPlateforme = isSuperuser || Boolean(platformRole);
  const estSuperuserSansDossier = isAuthenticated && aAccesPlateforme && attachedCompaniesCount === 0;
  const estUtilisateurSansDossier = isAuthenticated && !aAccesPlateforme && attachedCompaniesCount === 0;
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
  const [jetonFacturePublic, setJetonFacturePublic] = useState<string | null>(() =>
    extraireJetonFactureDepuisUrl()
  );
  const [emailPreRempliVerif, setEmailPreRempliVerif] = useState<string | undefined>(undefined);

  useEffect(() => {
    void initialiserDepuisApi();
  }, [initialiserDepuisApi]);

  useEffect(() => {
    const syncVerifRoute = () => {
      setRouteVerifEmail(extraireJetonVerificationDepuisHash());
      setJetonFacturePublic(extraireJetonFactureDepuisUrl());
    };
    window.addEventListener('hashchange', syncVerifRoute);
    return () => window.removeEventListener('hashchange', syncVerifRoute);
  }, []);

  useEffect(() => {
    document.title = `${plateforme.platformName} — ${plateforme.tagline}`;
  }, [plateforme.platformName, plateforme.tagline]);

  useEffect(() => {
    const logoDataUrl = plateforme.logoDataUrl?.trim() || '';
    const typeImage = /^data:(image\/[a-zA-Z0-9.+-]+)[;,]/.exec(logoDataUrl)?.[1];
    const icones = document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]');

    icones.forEach((icone) => {
      icone.dataset.defaultHref ||= icone.href;
      icone.dataset.defaultType ||= icone.type;

      if (logoDataUrl && typeImage) {
        icone.href = logoDataUrl;
        icone.type = typeImage;
      } else {
        icone.href = icone.dataset.defaultHref;
        icone.type = icone.dataset.defaultType;
      }
    });
  }, [plateforme.logoDataUrl]);

  // Réagir immédiatement à un refus serveur HTTP 402 (échéance J+0), avec anti-rafale
  useEffect(() => {
    let dernierRefreshMs = 0;
    const onSubExpired = () => {
      if (!isAuthenticated || estSuperuserSansDossier) return;
      const maintenant = Date.now();
      if (maintenant - dernierRefreshMs < 3000) return;
      dernierRefreshMs = maintenant;
      void rafraichirMonAbonnement();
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
      if (estUtilisateurSansDossier && !['creer-entreprise', 'aide', 'profil'].includes(nav.route)) {
        definirRoute('creer-entreprise');
        return;
      }
      if (
        isAuthenticated &&
        !estSuperuserSansDossier &&
        !estUtilisateurSansDossier &&
        (nav.route === 'creer-entreprise' || !peutAccederRoute(currentUserRole, nav.route, aAccesPlateforme))
      ) {
        definirRoute('tableau-de-bord');
        return;
      }
      if (nav.route !== activeRoute) {
        definirRoute(nav.route, nav.subTab);
      } else if (nav.subTab !== activeSubTab) {
        definirSousOnglet(nav.subTab);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [
    aAccesPlateforme,
    activeRoute,
    activeSubTab,
    changerEntreprise,
    currentUserRole,
    definirRoute,
    definirSousOnglet,
    estSuperuserSansDossier,
    estUtilisateurSansDossier,
    isAuthenticated,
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
    } else if (
      estUtilisateurSansDossier &&
      activeRoute !== 'creer-entreprise' &&
      activeRoute !== 'aide' &&
      activeRoute !== 'profil'
    ) {
      definirRoute('creer-entreprise');
    } else if (
      isAuthenticated &&
      !estSuperuserSansDossier &&
      !estUtilisateurSansDossier &&
      Boolean(entrepriseActive) &&
      activeRoute === 'creer-entreprise'
    ) {
      definirRoute('tableau-de-bord');
    }
  }, [
    estSuperuserSansDossier,
    estUtilisateurSansDossier,
    isAuthenticated,
    entrepriseActive,
    activeRoute,
    definirRoute,
  ]);

  useEffect(() => {
    const peutGererFacturation =
      currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur' || aAccesPlateforme;
    if (
      isAuthenticated &&
      !estSuperuserSansDossier &&
      entrepriseActive &&
      abonnementCourant?.status === 'en_attente_paiement' &&
      peutGererFacturation &&
      !estRouteAutoriseeSiAbonnementExpire(activeRoute, currentUserRole, aAccesPlateforme)
    ) {
      definirRoute('abonnement');
    }
  }, [
    aAccesPlateforme,
    abonnementCourant?.status,
    activeRoute,
    currentUserRole,
    definirRoute,
    entrepriseActive,
    estSuperuserSansDossier,
    isAuthenticated,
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
      return <PageCreationEntreprise />;
    }
    if (
      abonnementVerrouille &&
      !estRouteAutoriseeSiAbonnementExpire(activeRoute, currentUserRole, aAccesPlateforme)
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
        return aAccesPlateforme ? <PageAdminPlateforme /> : <PageTableauDeBord />;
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

  if (jetonFacturePublic) {
    return (
      <>
        <PagePortailFacturePublique shareToken={jetonFacturePublic} />
        <ConteneurNotifications />
      </>
    );
  }

  if (!apiReady || splashStage === 'error' || Boolean(splashError)) {
    return (
      <>
        <AppSplashLoader />
        <ConteneurNotifications />
      </>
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
          {postLoginSplashActive && !mustChangePassword && <AppSplashLoader />}
        </>
      )}
      <ModaleChangementMotDePasseRequis />
      <ModaleDeconnexion />
      <ConteneurNotifications />
      <SuperpositionPwa
        logoDataUrl={plateforme.logoDataUrl}
        onReconnexion={() => {
          if (!isAuthenticated) {
            void initialiserDepuisApi();
          }
        }}
      />
    </>
  );
}
