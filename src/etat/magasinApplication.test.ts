import assert from 'node:assert/strict';
import { utiliserMagasinApplication } from './magasinApplication';
import {
  CONFIG_PLATEFORME_DEFAUT,
  creerEspaceVide,
  serviceDonnees,
} from '../services/serviceDonnees';
import { clientApi } from '../services/clientApi';
import { construireEntrepriseDemoPrincipale } from '../donnees/donneesDemo';
import type { ReponseEspaceApi } from '../services/clientApi';
import type { TauxTaxe } from '../types/comptabilite';

const etatInitial = utiliserMagasinApplication.getState();
const chargerDepuisApiInitial = serviceDonnees.chargerDepuisApi;
const enregistrerTauxTaxeServeurInitial = clientApi.enregistrerTauxTaxeServeur;
const majEntrepriseServeurInitial = clientApi.majEntrepriseServeur;

try {
  const workspace = creerEspaceVide(CONFIG_PLATEFORME_DEFAUT);
  const reponse: ReponseEspaceApi = {
    authenticated: true,
    workspace,
    currentUserId: 'utilisateur-existant',
    currentUserRole: 'Propriétaire',
    attachedCompaniesCount: 0,
  };

  serviceDonnees.chargerDepuisApi = async () => reponse;
  utiliserMagasinApplication.setState({
    apiReady: true,
    isAuthenticated: true,
    currentUserId: 'utilisateur-existant',
    postLoginSplashActive: false,
    rafraichirMesInvitations: async () => [],
  });

  await utiliserMagasinApplication.getState().initialiserDepuisApi();

  assert.equal(utiliserMagasinApplication.getState().isAuthenticated, true);
  assert.equal(utiliserMagasinApplication.getState().postLoginSplashActive, false);
  assert.equal(utiliserMagasinApplication.getState().splashStage, 'ready');

  const taxe: TauxTaxe = {
    id: 'taxe-onboarding-test',
    code: 'TEST',
    name: 'Taxe de test',
    ratePercent: 0,
    scope: 'les_deux',
    category: 'exonere',
    isCompound: false,
    isWithholding: false,
    collectedAccountId: '',
    deductibleAccountId: '',
    isActive: true,
  };
  const entreprise = construireEntrepriseDemoPrincipale();
  const workspaceTaxe = {
    ...creerEspaceVide(CONFIG_PLATEFORME_DEFAUT),
    activeCompanyId: entreprise.settings.id,
    companies: { [entreprise.settings.id]: entreprise },
  };
  let rafraichissements = 0;
  clientApi.enregistrerTauxTaxeServeur = async () => ({ ok: true, taxRate: taxe });
  utiliserMagasinApplication.setState({
    workspace: workspaceTaxe,
    initialiserDepuisApi: async () => {
      rafraichissements += 1;
    },
  });

  const resultatTaxe = await utiliserMagasinApplication.getState().enregistrerTauxTaxe(taxe);
  assert.equal(resultatTaxe.ok, true);
  assert.equal(rafraichissements, 1);

  clientApi.majEntrepriseServeur = async () => ({ ok: true });
  utiliserMagasinApplication.getState().mettreAJourParametresEntreprise({ name: 'Entreprise test' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(rafraichissements, 2);
} finally {
  serviceDonnees.chargerDepuisApi = chargerDepuisApiInitial;
  clientApi.enregistrerTauxTaxeServeur = enregistrerTauxTaxeServeurInitial;
  clientApi.majEntrepriseServeur = majEntrepriseServeurInitial;
  utiliserMagasinApplication.setState(etatInitial, true);
}

console.log("Test d'initialisation sans réactivation du preloader réussi.");
