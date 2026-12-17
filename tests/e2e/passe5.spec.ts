import { test, expect } from '@playwright/test';

test('login QA and open P4 sales data', async ({ page }) => {
  const login = await page.request.post('/api/v1/auth/connexion/', {
    data: {
      identifier: 'owner.alpha@qa.invalid',
      password: 'ClairLivre-QA-only-2026!',
    },
  });
  expect(login.status()).toBe(200);
  await page.goto('/#/tableau-de-bord?entreprise=3f58d418-697a-4ae6-87e4-b26b8abaf71d');
  await expect(page).toHaveURL(/tableau-de-bord|ventes/);
  await page.getByRole('button', { name: /Ventes & clients|Sales/ }).click();
  await page.getByRole('button', { name: /Clients/ }).click();
  await expect(page.getByText('P4 Client 01').first()).toBeVisible();
});

test('negative quantity is immediate and no negative preview', async ({ page }) => {
  const login = await page.request.post('/api/v1/auth/connexion/', {
    data: {
      identifier: 'owner.alpha@qa.invalid',
      password: 'ClairLivre-QA-only-2026!',
    },
  });
  expect(login.status()).toBe(200);
  await page.goto('/#/ventes?entreprise=3f58d418-697a-4ae6-87e4-b26b8abaf71d');
  await page.getByRole('button', { name: 'Nouvelle facture' }).click();
  const dialog = page.getByRole('dialog');
  const quantity = dialog.getByRole('spinbutton').nth(1);
  await quantity.fill('-1');
  await expect(dialog.getByText('La quantité doit être strictement supérieure à zéro.')).toBeVisible();
  await expect(dialog.getByText('-10 000,00', { exact: false })).toHaveCount(0);
});
