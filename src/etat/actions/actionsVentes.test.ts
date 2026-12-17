import assert from 'node:assert/strict';
import { notifierApresSauvegardeReussie } from './actionsVentes';

let succesNotifies = 0;
const echec = await notifierApresSauvegardeReussie(
  Promise.resolve({ ok: false, status: 503, error: 'Serveur indisponible' }),
  () => {
    succesNotifies += 1;
  }
);
assert.equal(echec.ok, false);
assert.equal(succesNotifies, 0);

const succes = await notifierApresSauvegardeReussie(
  Promise.resolve({ ok: true, status: 200 }),
  () => {
    succesNotifies += 1;
  }
);
assert.equal(succes.ok, true);
assert.equal(succesNotifies, 1);

console.log('Tests d’enregistrement des actions de vente réussis.');
