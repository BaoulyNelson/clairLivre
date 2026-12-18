import assert from 'node:assert/strict';
import { utiliserMagasinApplication } from './magasinApplication';
import {
  CONFIG_PLATEFORME_DEFAUT,
  creerEspaceVide,
  serviceDonnees,
} from '../services/serviceDonnees';
import type { ReponseEspaceApi } from '../services/clientApi';

const etatInitial = utiliserMagasinApplication.getState();
const chargerDepuisApiInitial = serviceDonnees.chargerDepuisApi;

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
} finally {
  serviceDonnees.chargerDepuisApi = chargerDepuisApiInitial;
  utiliserMagasinApplication.setState(etatInitial, true);
}

console.log("Test d'initialisation sans réactivation du preloader réussi.");
