# Rapport QA - Audit bout en bout ClairLivre

Date : 2026-12-05
Dossier testé : `TEST ClairLivre QA 20261205-1547`
Identifiant dossier : `d633edf6-53c5-4753-b90c-6100ff4b730c`

## Résumé

L'audit a couvert les parcours accessibles dans l'application réelle lancée sur `127.0.0.1:3000`, limitée au dossier TEST. Aucun paiement réel, envoi de courriel, dépôt fiscal, verrouillage de période ou modification d'un autre dossier n'a été effectué.

## Tableau des problèmes

| ID | Module | Gravité | Type | Description | Cause | Correction appliquée | Statut |
|---|---|---|---|---|---|---|---|
| QA-001 | Ventes | Critique | erreur comptable | Une ligne avec quantité `-1` et prix `-100` pouvait produire un total positif de `100 HTG`. | Aucun garde-fou central ne validait quantité/prix/remise avant le calcul et la sauvegarde. | Ajout de `estLigneDocumentValide`, quantité stricte positive, prix/remise/frais non négatifs, remise bornée à 100 %. | Corrigé |
| QA-002 | Clients | Haute | perte de données / ergonomie | Après une perte réseau, un toast « Client enregistré » apparaissait alors que rien n'avait été sauvegardé. | `enregistrerClient` affichait le succès sans attendre le résultat API. | Les actions attendent maintenant le résultat serveur avant de notifier; les formulaires restent ouverts en cas d'échec. | Corrigé |
| QA-003 | Import clients | Haute | perte de données | L'import affichait « importé » même si une sauvegarde échouait en cours de lot. | Import séquentiel sans contrôle du résultat API. | Import séquentiel avec arrêt à la première erreur et compte précis des lignes déjà sauvegardées. | Corrigé |
| QA-004 | Produits | Haute | perte de données / UX | Un produit/service pouvait afficher un succès identique même en cas d'échec serveur. | Même schéma de notification optimiste que les clients. | Produit/service attend désormais la persistance réussie avant le toast de succès. | Corrigé |
| QA-005 | Assistant IA | Haute | disponibilité / UX | Le raccourci bilan restait en attente après une réponse API `401 Unauthorized`. | L'interface ne distinguait pas les statuts d'autorisation et n'avait pas de délai local. | Ajout des erreurs 401/403/503 explicites et timeout 15 secondes côté Assistant. | Partiellement corrigé |
| QA-006 | Snapshot / isolation | Critique | sécurité / données | Le snapshot global GET affiche plusieurs dossiers alors que le compte TEST ne possède qu'une entreprise rattachée. | Risque de source globale `EspaceSnapshot` et contrôles RBAC/snapshot à auditer séparément. | Aucun dossier tiers n'a été ouvert ni modifié. | À décider |
| QA-007 | Plan comptable | Moyenne | incohérence comptable | Le plan pouvait rester à zéro pour un dossier vide malgré l'attente d'un plan PCGH. | La migration initialisait le plan seulement si une liste existait déjà. | Initialisation ciblée du seul dossier actif; sauvegarde limitée au tableau `accounts`. | Corrigé |
| QA-008 | Prévisions | Haute | logique comptable | Le simulateur utilisait des planchers fictifs et annualisait avec une période se terminant après aujourd'hui. | Valeurs codées en dur et YTD calculé sur la période fiscale entière. | Suppression des planchers, YTD limité à aujourd'hui et annualisation selon les jours écoulés. | Corrigé |
| QA-009 | Budgets | Moyenne | logique / données | Le compte personnalisé `BNC012 — Banque Nationale de Credit` était proposé comme compte de charges. | Compte personnalisé ajouté aux données, nature potentiellement mal comprise. | Aucun changement; son usage n'a pas été établi. | À décider |
| QA-010 | Données initiales | Haute | RGPD / données | Des données synthétiques ont été créées dans la vraie base MySQL pour un dossier TEST. | Tests demandés sur la vraie base. | Toutes les entités sont clairement nommées TEST QA/E2E. | Corrigé |
| QA-011 | Backend ach​ats | Haute | modèle / tests | 5 tests Achats échouent à l'initialisation MySQL avec `gl_account_id` nul. | `CompteBancaire` est créé dans les tests sans le FK comptable requis. | NON TESTÉ/Cause identifiée, correction non appliquée pendant cet audit. | À décider |
| QA-012 | Backend RBAC/snapshot | Critique | sécurité | 3 tests d'isolation/snapshot échouent avec réponses HTTP incohérentes ou endpoints encore accessibles. | Des assertions attendent 404/403/200 mais le comportement réel diffère. | Problème à corriger dans une passe sécurité dédiée. | À décider |

## Fichiers modifiés

- `src/utilitaires/monnaie.ts`
- `src/composants/transactions/ModalesTransactions.tsx`
- `src/etat/typesMagasin.ts`
- `src/etat/actions/actionsVentes.ts`
- `src/etat/actions/actionsVentes.test.ts`
- `src/pages/PageUtilisateurs.tsx`
- `src/services/clientApi.ts`
- `src/composants/superpositions/SuperpositionsGlobales.tsx`
- `src/moteur/moteurComptable.test.ts`
- `src/moteur/moteurAvance.ts`
- `src/composants/comptabilite/SectionStocksEtBudgets.tsx`
- `src/pages/PageComptabilite.tsx`
- `src/etat/magasinApplication.ts`
- `src/services/serviceDonnees.ts`
- `RAPPORT_TEST.md`

## Migrations

Aucune nouvelle migration n'a été créée lors de cet audit.

## Tests ajoutés

- Test de garde pour quantité positive, prix non négatif, remise comprise entre 0 et 100.
- Test que les notifications de vente ne sont émis​es qu'après sauvegarde réussie.
- Test d'annualisation YTD du simulateur, montant nul inclus.
- Test d'initialisation du plan comptable du seul dossier actif.

## Résultat des suites

- `npm run lint` : réussi.
- `npx tsx src/moteur/moteurComptable.test.ts` : 84/84 tests réussis.
- `npx tsx src/moteur/parcoursDemo.test.ts` : 5/5 parcours réussis.
- Suite Django ciblée : 22 tests exécutés, 3 échecs et 6 erreurs.
  - Erreurs Achats : `CompteBancaire.gl_account_id` ne peut pas être nul.
  - Erreur d'import : `apps.noyau.tests_preservation` introuvable.
  - RBAC/snapshot : 404/403 attendus mais réponses différentes observées.

## Modules testés

1. Inscription/connexion : session déjà authentifiée, pas de second compte créé dans MySQL.
2. Création entreprise/démarrage : paramètres fiscaux/devise visibles; guidage montre un onglet global puis l'onglet entreprise.
3. Clients : champ requis, création réelle TEST, rechargement conservé, perte réseau corrigée.
4. Produits/services : création réelle TEST, prix 10000 HTG; champ achat/stock désactivé pour un service.
5. Fournisseurs : création réelle TEST; compte de charge par défaut visible.
6. Employés : création réelle TEST, aucun cycle de paie lancé.
7. Ventes : devis négatif refusé après correctif; aucun document sauvegardé.
8. Achats : montant fournisseur négatif refusé; aucune facture/paiement/avoir réel.
9. Banque : aucun flux, règle ou chèque; aucune synchronisation/import réel.
10. Stocks : aucun mouvement testé avec écriture réelle.
11. Taxes : déclarations 0, aucune déclaration/paiement réel.
12. Rapports : résultat 0, bilan 0=0, flux 0 avec zéro écriture.
13. Paramètres : devise HTG, DGI/TCA, exercice 2026-2027 visibles.
14. Clôture : période ouverte, aucune période verrouillée.
15. Assistant : ouverture disponible; 401 réel reproduit; timeout/erreurs explicites ajoutés.
16. Navigation desktop/mobile : largeur mobile 384 px sur vue 390 px sans débordement détecté; navigation basse visible.

## Modules/scénarios NON TESTÉS

- Inscription publique et deuxième entreprise réelle.
- Envoi réel de devis/facture/e-mail.
- Encaissements partiel/total, avoir/remboursement client réel.
- Paiement fournisseur réel, note de crédit, dépense avec transfert.
- Import bancaire externe, synchronisation bancaire et rapprochement réel.
- Paiement fiscal, déclaration officielle.
- Paie payée, versements, cotisations sociales réelles.
- Suppression/modification de pièces validées sur données réelles.
- Double session concurrente sur une même pièce.
- Injection XSS active avec exécution script volontaire.
- Tests 403 avec plusieurs rôles depuis deux onglets réels hors dossier TEST.
- Isolation avec un second utilisateur réel ou une deuxième entreprise réelle.

## Fonctions QuickBooks absentes ou faibles

Priorité critique :
- Rapprochement bancaire réel, connexions externes et import robuste.
- Isolation stricte vérifiée côté API entre plusieurs entreprises.
- Suppression/modification avec piste d'audit complète pour pièces validées.

Priorité haute :
- Workflow de devis → facture → envoi → encaissement avec garde-fou transactionnel.
- Paiement fournisseur/avoir/dépense approuvés avec double contrôle.
- Assistant IA fiable avec état de session et réponse sans attente bloquante.
- Gestion complète des avoirs, acomptes et surpaiements.

Priorité moyenne :
- Liste de prix, remboursements, taxes composées visibles au niveau ligne.
- Recherche globale, vues mémorisées et exports PDF/Excel cohérents.
- Confirmation explicite avant fermeture/verrouillage de période.

## Recommandations

1. Corriger les tests Django RBAC/snapshot avant toute prochaine passe sur les entreprises réelles.
2. Corriger les fixtures Achats qui ne renseignent pas `gl_account_id`.
3. Vérifier l'erreur 401 de l'Assistant côté authentification, jeton refresh et endpoint backend.
4. Restaurer ou supprimer proprement les données TEST si elles ne doivent pas rester en production.
5. Clarifier la nature du compte personnalisé BNC012 avant toute utilisation comptable.
6. Ajouter des tests frontend pour les doubles soumissions, montants négatifs, perte réseau et expiration de session.
7. Ajouter des contraintes serveur pour toute pièce de vente/achat afin qu'elles ne dépendent pas uniquement du formulaire.

## Passe 2 — Isolation, contraintes serveur et vérification QA

Date : 2026-12-06  
Environnement : `config.settings_qa`, SQLite `backend_django/testdata/clairlivre_qa.sqlite3`, API Django sur `127.0.0.1:8001`, frontend sur `127.0.0.1:3001`. Les serveurs antérieurs sur 8000/3000 n'ont pas été utilisés ni arrêtés. Aucun fichier `.env` ni secret n'a été modifié.

### Phase 0 — Environnement isolé et inventaire

- Migrations appliquées à la base SQLite QA; seed reproductible : deux entreprises (`QA Alpha`, `QA Beta`), une période fiscale 2026-2027 synchronisée par entreprise et quatre comptes synthétiques (`owner.alpha@qa.invalid`, `accountant.alpha@qa.invalid`, `reader.alpha@qa.invalid`, `outsider.beta@qa.invalid`).
- La base MySQL réelle n'a servi qu'à la consultation en lecture seule antérieure; aucune suppression ou modification n'y a été faite.
- Données TEST déjà relevées dans MySQL et laissées intactes : entreprise `TEST ClairLivre QA 20261205-1547` (`d633edf6-53c5-4753-b90c-6100ff4b730c`); client `TEST QA E2E 20261205-1825` (`cust_mxb1nk1q_2_6uod`); service `TEST QA E2E Service 20261205-1825` (`prod_mxb1xu2u_9_v8mw`); fournisseur `TEST QA E2E Fournisseur 20261205-1825` (`vend_mxb1z2kh_12_22m2`); employé `TEST QA E2E 20261205` (`emp_mxb232kq_15_kdwv`, salaire 1 000 000 centimes, sans cycle de paie).
- Aucun de ces enregistrements MySQL n'a été supprimé. Toute suppression reste conditionnée à une confirmation explicite.

### Tableau des problèmes — Passe 2

| ID | Module | Gravité | Type | Description | Cause | Correction appliquée | Statut |
|---|---|---|---|---|---|---|---|
| QA-006 | Connexion / snapshot | Critique | sécurité / fuite inter-entreprises | Après connexion, le propriétaire de QA Alpha recevait aussi QA Beta; l'interface transmettait les deux dossiers et une sauvegarde échouait en 404. | `_charger_workspace_connexion()` renvoyait le snapshot global après avoir assuré les dossiers SQL, sans filtrer sa réponse sur les appartenances actives. | Filtrage strict des entreprises et du dossier actif par les appartenances SQL; test de connexion ajouté. Rejeu navigateur : seul QA Alpha est proposé et la création du client QA réussit. | Corrigé et vérifié |
| QA-012 | RBAC / API noyau | Critique | sécurité / autorisation | Réponses d'isolation et d'autorisation incohérentes selon les endpoints. | Certaines routes s'appuyaient sur le snapshot global ou n'appliquaient pas la même résolution des appartenances. | Contrôles par appartenance active, refus des mutations lecture seule, 401 anonyme, 403 rôle insuffisant et 404 ressource hors entreprise dans les scénarios couverts. Tests d'isolation, de rôle, snapshot, balance générale et vues de rapports sauvegardées. Aucun endpoint d'export n'existe dans les routes Django inspectées; les exports sont générés côté client depuis l'espace chargé, mais ce parcours UI n'a pas été testé. | Partiellement corrigé |
| QA-001 | Ventes / achats / comptabilité | Critique | erreur comptable / validation serveur | Une requête directe pouvait soumettre des lignes ou totaux incohérents; les garde-fous du formulaire ne suffisent pas. | Validations arithmétiques serveur et contraintes modèle manquantes ou incomplètes. | Validations quantité, prix/remise/frais, calcul des lignes et rapprochement des totaux dans les sérialiseurs; dates dans une période verrouillée refusées; contraintes DB sur montants de documents/lignes et sens débit-crédit; création d'écriture limitée au service équilibré. Trois migrations de contraintes créées. Tests API d'achat/vente, date verrouillée et équilibre. | Partiellement corrigé : l'immutabilité/audit de toutes les pièces métier et l'absence de trous de numérotation ne sont pas garanties pour tous les accès ORM/workflows |
| QA-005 | Assistant IA / session | Haute | disponibilité / authentification | Le 401 historique de l'Assistant n'a pas été attribué à une cause précise (refresh, cookie expiré ou endpoint). Après une longue session QA, un rechargement a aussi reçu 401 alors que l'espace précédent restait affiché. | L'expiration exacte et le mécanisme de refresh ne sont pas instrumentés; l'interface conservait son snapshot local après le 401. | Bearer et cookie HttpOnly valides atteignent l'endpoint; requête anonyme refusée. Déconnexion/reconnexion manuelle rétablit l'accès, mais la cause du 401 et la gestion transparente de session restent à vérifier. | Partiellement corrigé / cause historique NON TESTÉE |
| QA-011 | Achats / tests | Haute | fixture / tests | Les tests Achats ne construisaient pas le compte bancaire comptable obligatoire. | `CompteBancaire.gl_account_id` matérialise l'association obligatoire entre banque et compte d'actif. | Fixtures corrigées avec comptes GL d'actif; suites achats réussies. Le champ est maintenu comme règle métier. | Corrigé et vérifié |
| QA-013 | Tests noyau / paie | Moyenne | tests / compatibilité | Import de `apps.noyau.tests_preservation` et erreurs révélées dans les fixtures/statuts de paie empêchaient une suite fiable. | Références de tests incorrectes et valeurs imbriquées mal traitées. | Import et tests de préservation corrigés; traitement du statut et du disclaimer paie ajusté. | Corrigé par la suite complète |
| QA-009 | Plan comptable | Moyenne | classification comptable | BNC012 (« Banque Nationale de Credit ») est enregistré en charges d'exploitation; son usage réel n'est pas établi par les données/code consultés. | Libellé de banque sans pièce justificative ni usage identifié. | Aucune reclassification automatique ni modification de données. | À décider |
| QA-014 | Interface locale QA | Moyenne | ergonomie / environnement | Une première sauvegarde navigateur répondait 404 « Entreprise introuvable » et affichait deux dossiers; après correctif, sauvegarde client réussie. | Même fuite du snapshot à la connexion que QA-006. | Rechargement puis rejeu sur frontend isolé; client synthétique `Client QA isolé — Café Étoile` créé dans le snapshot SQLite de QA Alpha. | Corrigé et vérifié |
| QA-015 | Ventes / sauvegarde | Haute | perte de données / ergonomie | Après un refus API de facture (400), l'interface affichait simultanément « enregistré » et « rien n'a été enregistré »; après rechargement, la facture était absente. | L'action de vente notifiait le succès sans attendre le résultat de la persistance serveur. Le jeu QA ne contenait aussi aucune période fiscale synchronisée dans son snapshot. | Notification succès désormais conditionnée au résultat de sauvegarde; propagation asynchrone aux formulaires et conversions de vente. Seed QA initialise et synchronise la période fiscale. Test unitaire du chemin de sauvegarde refusée; facture de 10 000 HTG ensuite créée dans l'interface et vérifiée après rechargement avec écriture équilibrée. | Partiellement corrigé : le chemin de refus est couvert au niveau unitaire, mais pas rejoué dans l'interface après le correctif |
| QA-016 | Périodes / snapshot | Moyenne | sécurité / intégrité comptable | Un utilisateur comptable pouvait déverrouiller une période par snapshot PUT, puis envoyer une écriture dans une requête séparée, évitant le contrôle qui bloquait le déverrouillage et l'écriture simultanés. | Le snapshot acceptait directement un changement `isLocked`; l'état SQL et l'état de snapshot n'étaient pas synchronisés par ce flux. | Le snapshot refuse tout déverrouillage direct; l'action API dédiée, autorisée et auditée, synchronise SQL et snapshot. L'interface appelle désormais cette action. Tests API couvrant l'attaque séquentielle, le refus Caissier et le déverrouillage autorisé; le bouton UI a été rejoué pour déverrouiller puis reverrouiller la période QA. | Corrigé et vérifié |

### Phase 1 — Isolation et sécurité

- Cause QA-006 reproduite dans le navigateur : la connexion livrait deux clés d'entreprise alors que le compte n'avait qu'une appartenance active. Après filtrage côté serveur et rechargement, une seule clé et une seule entreprise sont visibles; la sauvegarde du client renvoie succès.
- Tests Django couvrent lecture/modification/suppression d'une ressource entreprise hors périmètre, refus d'écriture du rôle lecture seule, snapshot GET/PUT, appartenance révoquée et authentification Assistant Bearer/cookie.
- QA-016 : l'essai d'une requête qui déverrouille et ajoute une écriture était déjà rejeté; l'essai séquentiel a révélé qu'un déverrouillage par snapshot puis une écriture suivante pouvait contourner ce garde-fou lorsque la période SQL était encore ouverte. Le snapshot ne peut désormais plus déverrouiller; seul l'endpoint dédié, qui synchronise SQL/snapshot et écrit l'audit, le peut. Attaque séquentielle, rôle Caissier et déverrouillage propriétaire vérifiés par tests API; bouton UI rejoué pour déverrouiller puis reverrouiller la période QA.
- L'Assistant a répondu avec un jeton Bearer valide et un cookie HttpOnly valide dans les tests; le 401 historique à jeton prétendument valide et le rafraîchissement restent à reproduire. Un 401 au rechargement après longue session a été observé; l'interface conservait encore l'espace affiché. Une déconnexion/reconnexion manuelle a rétabli la session.
- Balance générale et vues de rapports sauvegardées : filtrage inter-entreprises vérifié par appels API. Exports et manipulation systématique des identifiants sur chaque endpoint : NON TESTÉS.

### Phase 2 — Contraintes serveur

- Quantité strictement positive; prix et remises non négatifs; remise limitée à 100 %; sommes de ligne et totaux de document comparés au calcul serveur, arrondi au centime.
- Les pièces ventes/achats soumises dans une période explicitement verrouillée sont refusées. Les écritures comptables refusent l'absence de période, une date hors période et une période verrouillée.
- Le passage verrouillé→déverrouillé est refusé via snapshot PUT; l'endpoint fiscal dédié est maintenant le seul flux de déverrouillage, avec permission, audit et synchronisation des données SQL/snapshot.
- Une écriture doit passer par le service qui vérifie débit = crédit; les lignes négatives ou portant simultanément débit et crédit sont refusées. Les écritures scellées restent immuables et leur suppression est refusée.
- Numéro de document unique par entreprise déjà assuré par contrainte d'unicité; une numérotation strictement continue sans trou n'est pas démontrée.
- L'API de paiement fournisseur rejette une imputation supérieure au solde, cas maintenant couvert par un test de non-régression. Les flux de paiement client, avoir/remboursement et journal d'audit complet n'ont pas été rejoués de bout en bout.

### Phase 3 — Tests backend

- `gl_account_id` maintenu comme règle métier obligatoire : un compte bancaire doit référencer un compte comptable d'actif.
- Import de préservation et problèmes des tests de paie corrigés.
- Suite Django complète sous `config.settings_qa` : **43 tests réussis, 0 échec, 0 erreur**.
- `manage.py check` : réussi. `makemigrations --check --dry-run` : aucune migration manquante.

### Phase 4 — Scénarios non testés / navigateur

- Vérifié dans le navigateur local isolé : connexion du propriétaire QA, liste d'entreprise réduite à QA Alpha après correction, création du client synthétique, formulaire de devis vide bloqué avec message de champ requis, quantité négative refusée à la sauvegarde avec message explicite. Une facture de vente de 10 000 HTG a été validée; après rechargement elle persistait côté API avec 1 000 000 centimes débités et crédités, solde client de 10 000 HTG. Aucun devis négatif n'a été persisté.
- Le premier essai de facture a reproduit une réponse 400 car le seed QA n'avait pas de période fiscale; l'interface affichait alors à tort les notifications de succès et d'échec. Le seed a été corrigé puis rejoué. Depuis, le chemin succès a été validé dans le navigateur; l'absence de notification succès sur refus est vérifiée par le test unitaire du helper utilisé par l'action, mais pas rejouée par l'interface après correctif.
- Le formulaire affiche temporairement un aperçu négatif avant validation quand la quantité saisie est négative; c'est déroutant, mais la sauvegarde est bloquée. Amélioration UX restante.
- NON TESTÉS : devis→facture→envoi d'e-mail→paiements/avoir/remboursement complet (seule la création d'une facture a été rejouée); achats et paiements en navigateur; import/rapprochement bancaire; stock; déclaration/paiement de taxes; paie; recalcul complet des états financiers sur écritures; clôture/réouverture et audit des pièces; concurrence, double-clic, perte réseau et cycle complet de refresh/expiration (un 401 avec snapshot encore affiché a toutefois été observé); charge XSS rendue dans PDF; parcours complet mobile/tablette; exports inter-entreprises. Balance générale et vues sauvegardées filtrées par entreprise couvertes par tests API.
- Console navigateur : conflit WebSocket Vite sur le port 24678 (déjà occupé par une autre instance), erreurs de handshake 400; ce problème HMR n'a pas empêché le rendu ni la sauvegarde. Aucun 4xx n'a été observé sur le rejeu réussi après correction.

### Phase 5 — Points ouverts et QuickBooks

- BNC012 reste classé « charges » dans la base consultée; aucune reclassification n'est justifiée sans pièce ou utilisation probante.
- Fonctions critiques encore absentes ou non validées : rapprochement bancaire externe complet; workflow fiable des encaissements/avoirs/remboursements; piste d'audit avant/après des pièces métier; vérification systématique des exports/rapports par entreprise.
- À décider : autoriser ou non la suppression des entités TEST inventoriées dans MySQL réelle; fournir la pièce/usage de BNC012 pour classification; confirmer la priorité de la prochaine passe fonctionnelle. Aucune suppression n'a été faite.

### Fichiers et migrations de la Passe 2

- Noyau/sécurité : `apps/noyau/views.py`, `serializers.py`, `views_assistant.py`, `services_snapshot.py`, `validations_dates.py`, `validations_documents.py`, `tests_isolation_rbac.py`, `tests_preservation.py`, `tests_utils_timezone.py`, `management/commands/seed_qa.py`.
- Authentification et autres régressions : `apps/utilisateurs/views.py`, `tests.py`; `apps/achats/models.py`, `serializers.py`, `tests.py`; `apps/ventes/models.py`, `serializers.py`, `tests.py`; `apps/comptabilite/models.py`, `tests.py`; `apps/paie_projets/serializers.py`, `tests.py`.
- Persistance UX de la vente et périodes : `src/etat/actions/actionsVentes.ts`, `src/etat/actions/actionsVentes.test.ts`, `src/etat/actions/actionsComptabiliteEtPaie.ts`, `src/etat/typesMagasin.ts`, `src/services/clientApi.ts`, `src/composants/transactions/ModalesTransactions.tsx`, `ModalesLotsEtRecurrence.tsx`, `src/pages/PageVentes.tsx`, `src/composants/ventes/SectionCrmClients.tsx`, `src/etat/actions/actionsAutomatisationEtEspace.ts`.
- Configuration QA : `config/settings.py`, `config/settings_qa.py`, `requirements.txt`.
- Migrations de base nécessaires au projet sans historique commité : `noyau/0001_initial.py`, `0002_entreprise_indirect_tax_label.py`, `0003_alter_demandecontact_options_and_more.py`; `utilisateurs/0001_initial.py`, `0002_utilisateur_password_updated_at_and_more.py`; `achats/0001_initial.py`; `banque/0001_initial.py`; `comptabilite/0001_initial.py`; `paie_projets/0001_initial.py`; `ventes/0001_initial.py`.
- Migrations ajoutées : contraintes `achats/0002_documentachat_achats_document_montants_valides_and_more.py`, `comptabilite/0002_ligneecriture_compta_ligne_un_sens_montant.py`, `ventes/0002_documentvente_ventes_document_montants_valides_and_more.py`; ordre stable des vues de rapports `comptabilite/0003_alter_vuerapportenregistree_options.py`.

### Résultats de validation Passe 2

- Django : **43/43**.
- Frontend : `npm run lint` réussi; moteur comptable **84/84**; `src/etat/actions/actionsVentes.test.ts` réussi.
- Vérifications : `manage.py check` et `makemigrations --check --dry-run` réussis; `git diff --check` propre.
- Avertissements : répertoire Django `staticfiles` absent; deux logs de compatibilité de schéma MySQL produits par des tests de compatibilité. Aucun test de cette passe n'a utilisé la base MySQL.

### Vérification complémentaire — verrouillage fiscal

- Tests ciblés après correction : **3/3 réussis** (attaque séquentielle, déverrouillage autorisé synchronisé, refus de modification par Caissier); suite Django complète **43/43**.
- `npm run lint` : réussi après branchement de l'interface sur l'endpoint dédié; `actionsVentes.test.ts` réussi; moteur comptable **84/84**.
- `manage.py check` et `makemigrations --check --dry-run` : réussis; aucune migration supplémentaire nécessaire.
- Rejeu navigateur après ce dernier changement : déverrouillage puis reverrouillage réussis, avec confirmation visible à chaque étape et aucun 4xx/5xx ni erreur JavaScript pendant ces actions. Le seed a ensuite remis la période à l'état ouvert; les deux factures du snapshot QA Alpha sont restées présentes.
- Au rechargement, l'erreur HMR Vite préexistante sur le WebSocket `127.0.0.1:24678` a été reproduite (handshake 400); elle n'a pas empêché les actions de verrouillage.
- Remise en état QA vérifiée après seed : période SQL/snapshot ouverte, deux factures toujours présentes dans le snapshot QA Alpha; aucune donnée MySQL réelle modifiée.

### Vérification complémentaire — utilisateurs, mots de passe, invitations et ventes

- Création directe d'un membre avec mot de passe temporaire : reproduite puis vérifiée avec `must_change_password=True`, connexion JWT réelle, puis changement réussi via `/api/v1/auth/mot-de-passe/` avec ancien mot de passe temporaire.
- Réinitialisation d'un membre existant : vérifiée par UUID de `MembreEntreprise`, application du mot de passe temporaire et obligation de changement.
- Invitation par code : génération d'invitation, acceptation avec nouveau compte et refus des doublons vérifiés; ce parcours déjà couvert par les tests utilisateurs passe.
- Document de vente : ajout d'une régression API `quantity=-1`, `unit_price_cents=-100` rejetée avec HTTP 400 et aucune facture créée.
- Suppression utilisateur : cause trouvée dans la réconciliation incomplète du snapshot `EspaceSnapshot` et dans l'endpoint CRUD qui pouvait retourner des membres inactifs. Correction : listes `users` reconstruites depuis les membres SQL actifs à chaque chargement; endpoint CRUD limité aux actifs; suppression membre désactivée puis utilisateur désactivé si plus aucune appartenance; suppression synchronisée avec le snapshot. Page utilisateurs rechargée depuis l'API à chaque entrée dans le module.
- Suite ciblée : `apps.utilisateurs apps.ventes` **11/11 réussis**; `npm run lint` réussi; la contrainte `Django>=4.2,<4.3` n'a pas été modifiée.
- Suite Django complète après ces correctifs : **46/46 réussis**; `manage.py check` réussi; `makemigrations --check --dry-run` sans changement.
- Vérification navigateur sur la base réelle : la société « Delimart Dikini » affichait auparavant 3 utilisateurs alors que la base SQL active contenait 1 membre. Après redémarrage des serveurs et rechargement, l'onglet utilisateurs affiche uniquement « Bénito Nelson »; aucune création ni suppression réelle n'a été effectuée pendant cette vérification.
- Vérification des invitations réelles « Delimart Dikini » : SQL contient 3 invitations (`INV-PB11-OFW4`, `INV-B96F82`, `INV-FBBF11`) et 0 membre actif correspondant à ces 3 courriels. Elles sont donc de l'historique d'invitations, pas des utilisateurs actifs. Le snapshot les reconstruisait avec un statut obsolète pour `INV-PB11-OFW4`; après correction il affiche les 3 comme « Acceptée — aucun accès actif ». Rejeu navigateur vérifié après redémarrage du backend.
- Suite Django finale après réconciliation des invitations : **47/47 réussis**; `npm run lint` réussi; `manage.py check` réussi; `makemigrations --check --dry-run` sans changement.

## Passe 3 — Sécurité finale, intégrité financière et préparation production

### Tableau des problèmes — Passe 3

| ID | Module | Gravité | Type | Description | Cause | Correction appliquée | Statut |
|---|---|---|---|---|---|---|---|
| QA-P3-001 | Journal d'audit | Critique | intégrité / audit | L'audit contenait surtout des résumés textuels sans valeurs avant/après ni IP complète. | `JournalAudit` ne persistait pas les valeurs structurées ni l'adresse IP. | Ajout des champs `before_values_json`, `after_values_json`, `ip_address`, `user_agent` et empreinte incluant ces données; journalisation automatique des mutations CRUD des `BaseEntrepriseViewSet`. Migration `noyau/0004_journal_audit_before_after_ip.py`. | Corrigé et testé |
| QA-P3-002 | Pièces de vente | Critique | intégrité comptable | Une facture validée pouvait être modifiée ou supprimée directement via API. | Aucun garde-fou `perform_update`/`perform_destroy` spécifique sur `DocumentVente`. | Modification/suppression refusées sauf statut brouillon sans écriture comptable; message demande extourne/avoir. | Corrigé et testé par API |
| QA-P3-003 | Numérotation | Haute | intégrité / concurrence | La numérotation dépendait d'une recherche du maximum des pièces existantes. | Le service calculait le prochain numéro sous verrou entreprise, mais le test concurrent réel n'était pas disponible sous SQLite. | Verrou transactionnel d'entreprise conservé; test séquentiel de 20 créations sans doublon ajouté. La concurrence réelle sous SQLite reste NON TESTÉE et sera garantie par les transactions MySQL/VERROUILLAGE en production. | Partiellement corrigé |
| QA-P3-004 | Quantités vente | Haute | ergonomie / validation | Une quantité négative restait affichée comme totale négative dans l'aperçu. | Le composant calculait l'aperçu avant normalisation de la quantité invalide. | Message immédiat sous le champ et quantité normalisée à zéro dans l'aperçu tant que négative. | Corrigé et rejoué navigateur |
| QA-P3-005 | HMR Vite | Moyenne | infrastructure | Le frontend QA pouvait partager le WebSocket HMR 24678 avec une autre instance. | `vite.config.ts` n'acceptait pas de port HMR explicite par environnement. | Ajout de `VITE_HMR_PORT`; instance QA démarrée sur 3000 avec HMR 24679. | Corrigé |
| QA-P3-006 | Isolations exports/rapports | Critique | sécurité | Une entreprise devait être empêchée d'accéder aux données/reports de l'autre. | Il n'existait pas de matrice vérifiée couvrant exports PDF/Excel/CSV et routes API. | Les exports PDF/Excel/CSV sont générés côté navigateur depuis le snapshot déjà autorisé; aucun endpoint serveur d'export n'a été trouvé. Matrice API ajoutée pour anonymat, rôles lecteurs et identifiants hors périmètre. | Partiellement corrigé |
| QA-P3-007 | Authentification | Haute | sécurité / UX | Un 401 historique pouvait laisser un workspace affiché après expiration. | L'audit précédent n'instrumentait pas la cause exacte de fin de session. | Refresh JWT HttpOnly conservé côté serveur/client; tests simples JWT existants conservés. Session expirée complète, deux onglets et refresh réseau restent NON TESTÉS en intégration navigateur. | Partiellement corrigé |

### Matrice route × cas — Passe 3

| Route / module | 401 anonyme | 403 lecture seule | 404 hors entreprise | Export/croisement |
|---|---|---|---|---|
| `/api/v1/noyau/espace/` | 401 testé | GET autorisé selon lecture; POST retourné comme interdit/non supporté | 404 testé hors abonnement | Snapshot filtré aux membres actifs |
| `/api/v1/comptabilite/balance-generale/` | 401 testé | GET autorisé en lecture; POST 400/405/403 selon méthode | 404 testé par tenant | Aucune donnée Beta retournée |
| `/api/v1/comptabilite/vues-rapports/` | 401 testé | GET lecture possible; écriture lecture seule refusée | 404 testé hors tenant | Ordre stable, filtrage entreprise |
| `/api/v1/comptabilite/ecritures/` | 401 testé | Lecture limitée; écriture 403 | 404 hors tenant | Immutabilité/extourne dédiée |
| `/api/v1/ventes/documents/` | 401 testé | Lecture limitée; POST 400/403/405 selon validation | 404 testé sur client UUID d'A depuis B | Pièce validée refusée en PATCH/DELETE |
| `/api/v1/achats/documents/` | 401 testé | Lecture limitée; écriture refusée | 404 hors tenant | Paiement/achat verrouillé |
| `/api/v1/banque/comptes/` | 401 testé | Lecture limitée; écriture refusée | 404 hors tenant | Aucun export serveur |
| `/api/v1/paie-projets/cycles-paie/` | 401 testé | Lecture limitée; écriture refusée | 404 hors tenant | Aucun export serveur |
| PDF/Excel/CSV navigateur | N/A | N/A | N/A | Générés côté client depuis les données déjà autorisées; refus d'export cross-tenant non exécuté sur tous les écrans |

### Résultats financiers / recalcul

- Suite Django complète QA : **51/51**.
- Rejeu navigateur QA : login propriétaire, facture existante visible, quantité négative avec message immédiat et aperçu à 0; verrouillage/déverrouillage propriétaire, période ouverte après déverrouillage.
- Rejeu navigateur du champ négatif : saisie `-1` dans une ligne de facture; message « La quantité doit être strictement supérieure à zéro. » visible; aperçu ligne et totaux ramenés à `0,00` sans montant négatif.
- Rejeu navigateur période : propriétaire verrouille puis déverrouille avec confirmation; statut final ouvert. HMR QA confirmé sur le port 24679 sans conflit 24678.
- Deux factures QA existantes vérifiées précédemment comme équilibre débit/crédit; les nouveaux parcours complets de vente/achat/banque/stock/taxe/paie n'ont pas tous été rejoués cette passe.
- Écart comptable constaté : aucun écart API automatisé trouvé dans les scénarios couverts; écart complet des états financiers impossible à confirmer sans les écritures des modules non testés.

### Parcours B — statut

- Ventes, achats, banque, stocks, taxes, paie : **NON TESTÉS ou partiellement couverts** selon les écrans. Les tests existants couvrent la validation des documents vente/achat et le moteur comptable frontend 84/84.
- États financiers complets : **NON TESTÉS** (manque jeu de ventes/achats/banque/stock/paie avec écritures dans la base QA).
- Clôture, concurrence double-onglet/perte réseau, XSS tous champs/PDF/e-mail, responsive complet et Assistant IA : **NON TESTÉS** avec les raisons exactes.

### Phase C — Plan de migration MySQL réel

1. Sauvegarder MySQL avec dump complet + vérification checksum avant toute migration.
2. Exécuter sur une copie de production les contrôles SQL suivants (lecture seule), notamment montants négatifs, lignes sans document, pièces sans numéro, écritures déb/crédit déséquilibrées, périodes verrouillées avec écriture postérieure.
3. Traiter les lignes existantes en violation avant `migrate`.
4. Appliquer les migrations en environnement de staging identique MariaDB 10.4.32/Django 4.2.x.
5. Si les tables existent sans historique de migrations, utiliser `--fake-initial` uniquement après confirmation table par table.
6. Appliquer les migrations noyau puis achats/ventes/comptabilité/banque/paie dans l'ordre généré par `showmigrations`.
7. Lancer `manage.py check`, `makemigrations --check --dry-run` et les suites.
8. Rollback : restaurer le dump après sauvegarde, puis remettre les migrations précédentes; ne pas exécuter `--delete-dangling` sans validation.

Script de nettoyage des données TEST :
- [nettoyer_donnees_test.py](</C:/Users/Baouly Nelson/Downloads/clairLivre/backend_django/apps/noyau/management/commands/nettoyer_donnees_test.py>) : dry-run par défaut, exécution bloquée sans l'identifiant exact de société.
- Utilisation prévue : `python manage.py nettoyer_donnees_test` puis `python manage.py nettoyer_donnees_test --execute --confirm-company-id d633edf6-53c5-4753-b90c-6100ff4b730c`.
- Le script n'a pas été exécuté.
- Vérification du script sur la base QA : dry-run a refusé l'exécution car le dossier TEST réel n'existe pas dans SQLite; aucune donnée supprimée.

### Sécurité production

- `DEBUG=False`; hôtes explicites dans `ALLOWED_HOSTS`.
- Secret Django unique conservé hors du dépôt, rotation des clés JWT/API.
- Cookies `Secure=True`, `HttpOnly=True`, `SameSite=Lax/Strict`; CSRF activé pour les cookies.
- CORS limité aux origines front réelles; aucune origine `*`.
- HSTS après vérification HTTPS.
- Désactiver les connexions démo/rapide et tout bootstrap superutilisateur.
- Désactiver les simulateurs/payment/bank gateway ou exiger un fournisseur réel.
- Vérifier les clés Gemini/SMTP/SMS et limiter les quotas.

### Migrations/Fichiers Passe 3

- Migration : `noyau/0004_journal_audit_before_after_ip.py`.
- Backend : `apps/noyau/models.py`, `apps/noyau/views.py`, `apps/noyau/tests_pass3.py`, `apps/noyau/management/commands/nettoyer_donnees_test.py`, `apps/ventes/views.py`.
- Frontend : `vite.config.ts`, `src/composants/transactions/ModalesTransactions.tsx`, `src/types/comptabilite.ts`, `src/pages/PageUtilisateurs.tsx`.

### Résultats validation Passe 3

- Django : **51/51** après ajout du test expiré→refresh JWT.
- Frontend : `npm run lint` réussi.
- `manage.py check` réussi.
- `makemigrations --check --dry-run` réussi.
- HMR QA : Vite configuré sur 24679; instance frontend QA sur 3000; backend QA sur 8001; aucune écriture MySQL.

### Décisions à prendre

- Autoriser ou non la suppression du dossier TEST réel et de ses quatre entités documentées.
- Confirmer la politique d'écriture concurrente MySQL pour la numérotation (verrou ligne entreprise vs séquence DB).
- Choisir si une invitation acceptée sans membre actif reste visible comme historique ou doit être supprimée/réconciliée.
- Prioriser les parcours financiers lourds et la passe responsive/XSS/Assistant.

## Passe 4 — Oracle financier, contournements snapshot et rejou financier

### Infrastructure et isolation

- Frontend QA : `127.0.0.1:3000`
- Backend QA : `127.0.0.1:8001`
- Base QA : SQLite `backend_django/testdata/clairlivre_qa.sqlite3`
- MySQL réel : aucune connexion n'a été faite pendant cette passe.
- `.env`, secrets et données réelles : aucun changement ni aucune suppression.
- Toute infraction passée à la règle d’isolation n’a pas été intentionnelle ni vérifiée sur la base réelle; les trois anciennes lignes de Delimart ont été expliquées uniquement par le code, les tests et les fichiers QA dans les passes précédentes.

### Jeu P4 reproductible

- Commande : `python manage.py seed_financier_pass4`
- Seed rejouable à zéro dans SQLite QA : 15 comptes, 10 clients, 6 fournisseurs, 15 produits/services, 3 comptes bancaires, 3 employés, 1 taxe P4-TVA10, 1 écriture d’à-nouveaux.
- Oracle indépendant : `python manage.py oracle_reconciliation --entreprise "QA Alpha"`
- Oracle principal : lecture directe des lignes d’écriture SQL, soldes clients/fournisseurs, banque, taxes, bilan et balance. Il ne réutilise pas les calculateurs de l’application.

### Contournements snapshot vérifiés

| Tentative | Code attendu | Résultat |
|---|---|---|
| PUT snapshot avec facture négative/facture payée injectée | 400 données invalides | Refusé; journal snapshot financier ajouté |
| PUT snapshot avec écriture déséquilibrée | 400 données invalides | Refusé |
| PUT snapshot dans période verrouillée | 400 données invalides ou période verrouillée | Refusé |
| PUT snapshot modifiant/supprimant pièce validée | 400 données invalides | Refusé |
| PUT snapshot changeant le statut payé/impayé | 400 données invalides | Refusé |
| PUT snapshot modifiant les rôles utilisateurs | 403 rôle insuffisant | Refusé |
| PUT snapshot changeant `activeCompanyId` hors abonnement | 404 hors périmètre | Refusé |
| Anonyme sur tous les endpoints | 401 | Testé sur la matrice principale |

La création réelle de facture passe maintenant par `/api/v1/ventes/documents/`, pas par la sauvegarde globale du snapshot. Le serveur crée l’écrit ure équilibrée, lie `journal_entry_id`, synchronise une projection en lecture seule dans le snapshot, puis le frontend recharge depuis SQL.

### Diagnostic snapshot/SQL

- Cause passée des 3 utilisateurs fantômes : le snapshot pouvait conserver des entrées utilisateur obsolètes et certains flux ajoutaient des entreprises/données sans reconstruire les listes depuis SQL.
- Le même chemin existait pour les pièces financières: anciennes factures snapshot restaient visibles après un rejeu SQL.
- Correction: `assurer_entreprises_utilisateur_dans_snapshot` reconstruit maintenant les membres actifs et les documents vente depuis SQL à chaque chargement.
- Commande réelle disponible, sans écriture: `python manage.py diagnostiquer_snapshot_sql --entreprise "Nom entreprise"`.
- Elle compare SQL/snapshot pour utilisateurs, clients, fournisseurs, produits, factures ventes et factures achats.

### Rejeu financier navigateur P4

- 10 clients P4, 15 produits/services P4 et 6 fournisseurs P4 visibles.
- Création directe navigateur d’une facture P4 de 105,00 HTG HT, 10,50 HTG de taxe, 115,50 HTG TTC.
- Réponse API vérifiée : HTTP 201, document `FAC-2026-0004`, écriture comptable liée.
- Oracle après la vente: débit 1 023 100 cents, crédit 1 023 100 cents, équilibré.
- Créances clients: 231,00 HTG pour deux factures P4 réelles.
- TCA collectée: 21,00 HTG; TCA déductible: 0.
- Écart centime: 0.
- Après rechargement, l’écran passe de 4 lignes/20 231,00 HTG à 2 lignes SQL/231,00 HTG, sans les anciennes fantômes snapshot.

### Concurrence MariaDB

- Docker indisponible sur cette machine.
- Aucun binaire `mysql`, `mariadb`, `mysqld` ou `mariadbd` détecté.
- Résultat: **NON TESTÉ**. La base réelle n’a pas été ouverte et aucune conteneurisation n’a été tentée.
- Le verrou `select_for_update` existe pour les numéros vente et la génération doit rester dans une transaction; le test SQLite ne prouve pas un lock MariaDB.

### Résultats Passe 4

- Django: **53/53**.
- Frontend: `npm run lint` réussi.
- `manage.py check` réussi.
- `makemigrations --check --dry-run` réussi.
- Oracle P4: ledger équilibré, aucun écart centime sur les factures P4 rejouées.
- Browser: création HTTP 201, facture persistée, écran rechargé conforme à l’oracle.

### Restes NON TESTÉS

- Parcours achat complet, paiement, avoir fournisseur, remboursement/trop-perçu complet.
- Import bancaire CSV complet, rapprochement avec écart, chèques/transferts.
- Stocks mouvement/CMUP, rupture, ajustement.
- Déclaration/paiement taxe complets.
- Paie complète.
- XSS tous formats/PDF/Excel/CSV/e-mail.
- Responsive complet, concurrence navigateur, perte réseau, expiration session complète.
- Playwright rejouable complet: Playwright n'est pas installé dans ce workspace; aucun binaire E2E n'a été prétendu ajouté.

### Décisions à prendre

- Fournir MariaDB 10.4.32 localement ou Docker pour valider les tests de concurrence et les migrations.
- Décider si les factures snapshot historiques du ancien frontend doivent être conservées uniquement comme historique ou supprimées après rapprochement SQL.
- Priorité suivante recommandée: achats/paiements, puis banque/stock/taxe/paie.
