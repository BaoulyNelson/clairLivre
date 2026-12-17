import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  decomposerTelephoneInitial,
  detecterPaysParDefautNavigateur,
  limiterChiffresTelephone,
  normaliserTelephoneE164,
  obtenirLimitesChiffresTelephone,
  obtenirPaysParCode,
} from '../../src/utilitaires/telephone';

describe('Téléphone international & limites dynamiques par pays', () => {
  it('définit Haïti (+509 / HT) comme pays par défaut', () => {
    assert.equal(detecterPaysParDefautNavigateur(), 'HT');
    const defaut = obtenirPaysParCode(undefined);
    assert.equal(defaut.code, 'HT');
    assert.equal(defaut.indicatif, '+509');
  });

  it('calcule dynamiquement la limite de chiffres selon le pays sélectionné', () => {
    const ht = obtenirLimitesChiffresTelephone('HT');
    assert.equal(ht.minDigits, 8);
    assert.equal(ht.maxDigits, 8);

    const us = obtenirLimitesChiffresTelephone('US');
    assert.equal(us.maxDigits, 10);

    const ca = obtenirLimitesChiffresTelephone('CA');
    assert.equal(ca.maxDigits, 10);

    const ci = obtenirLimitesChiffresTelephone('CI');
    assert.equal(ci.maxDigits, 10);

    // France (+33) : 9 chiffres sans le 0 initial, 10 chiffres avec le préfixe national 0
    const frSansZero = obtenirLimitesChiffresTelephone('FR', '612345678');
    assert.equal(frSansZero.maxDigits, 9);
    const frAvecZero = obtenirLimitesChiffresTelephone('FR', '0612345678');
    assert.equal(frAvecZero.maxDigits, 10);

    // Pays acceptant des numéros internationaux plus longs (+49, +86, +55)
    assert.ok(obtenirLimitesChiffresTelephone('DE').maxDigits >= 12);
    assert.ok(obtenirLimitesChiffresTelephone('CN').maxDigits >= 11);
    assert.ok(obtenirLimitesChiffresTelephone('BR').maxDigits >= 11);
  });

  it('tronque les saisies dépassant la limite du pays sans bloquer les numéros plus longs ailleurs', () => {
    // Haïti (+509) : limité strictement à 8 chiffres
    assert.equal(limiterChiffresTelephone('34 10 1234', 'HT'), '34101234');
    assert.equal(limiterChiffresTelephone('3410123499', 'HT'), '34101234');

    // États-Unis (+1) : 10 chiffres
    assert.equal(limiterChiffresTelephone('(305) 555-012399', 'US'), '3055550123');

    // France (+33) : conserve les 10 chiffres si préfixe 0, 9 sinon
    assert.equal(limiterChiffresTelephone('06 12 34 56 78', 'FR'), '0612345678');
    assert.equal(limiterChiffresTelephone('06123456789', 'FR'), '0612345678');
    assert.equal(limiterChiffresTelephone('6123456789', 'FR'), '612345678');

    // Allemagne (+49) : accepte les numéros mobiles à 12 chiffres sans blocage à 8
    assert.equal(limiterChiffresTelephone('01512 3456789', 'DE'), '015123456789');
  });

  it('décompose un numéro initial E.164 et conserve Haïti en repli', () => {
    assert.deepEqual(decomposerTelephoneInitial('', 'HT'), { country: 'HT', digits: '' });
    assert.deepEqual(decomposerTelephoneInitial('+50934101234', 'US'), {
      country: 'HT',
      digits: '34101234',
    });
    assert.deepEqual(decomposerTelephoneInitial('+13055550123', 'HT'), {
      country: 'US',
      digits: '3055550123',
    });
    assert.deepEqual(decomposerTelephoneInitial('+33612345678', 'HT'), {
      country: 'FR',
      digits: '612345678',
    });

    const e164Ht = normaliserTelephoneE164('34 10 1234');
    assert.equal(e164Ht.ok, true);
    if (e164Ht.ok) {
      assert.equal(e164Ht.country, 'HT');
      assert.equal(e164Ht.e164, '+50934101234');
    }
  });
});
