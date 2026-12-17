// ============================================================================
// MODALES COMPLÉMENTAIRES QBO ADVANCED — REMBOURSEMENT CLIENT, DÉPÔT GROUPÉ & TÂCHE
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { obtenirDecimalesDevise } from '../../configuration/devises';
import { obtenirPackPays } from '../../configuration/packsPays';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import { utiliserTraduction } from '../../traductions';
import type { EncaissementClient, TacheInterne } from '../../types/comptabilite';
import { dateDuJourDansFuseau, depuisCentimes, formaterMontant, versCentimes } from '../../utilitaires/monnaie';
import { BoutonPrincipal, BoutonSecondaire, Modale } from '../interface/ComposantsCommuns';

function ajouterJoursIso(dateIso: string, jours: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + jours));
  return dt.toISOString().slice(0, 10);
}

// ----------------------------------------------------------------------------
// 1. REÇU DE REMBOURSEMENT CLIENT
// ----------------------------------------------------------------------------
export function ModaleRemboursementClient({
  initialCustomerId,
  initialCreditNoteId,
  onClose,
}: {
  initialCustomerId?: string;
  initialCreditNoteId?: string;
  onClose: () => void;
}) {
  const { obtenirEntrepriseActive, enregistrerRemboursementClient } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);

  const [customerId, setCustomerId] = useState(
    initialCustomerId || entreprise.customers[0]?.id || ''
  );
  const [creditNoteId, setCreditNoteId] = useState(initialCreditNoteId || '');
  const [bankAccountId, setBankAccountId] = useState(entreprise.bankAccounts[0]?.id || '');
  const [date, setDate] = useState(todayIso);
  const [method, setMethod] = useState<EncaissementClient['method']>('virement');
  const [reference, setReference] = useState('RMB-CLIENT');
  const [notes, setNotes] = useState(dict.modalesTx.remboursement.motifDefaut);

  const selectedBank = entreprise.bankAccounts.find((b) => b.id === bankAccountId);
  const refundCurrency = selectedBank?.currency || baseCurrency;
  const refundStep = obtenirDecimalesDevise(refundCurrency) === 0 ? '1' : '0.01';

  const avoirsDisponibles = useMemo(
    () =>
      entreprise.salesDocuments.filter(
        (d) =>
          d.customerId === customerId &&
          d.type === 'note_credit' &&
          d.status !== 'annulée' &&
          d.status !== 'brouillon' &&
          d.totalCents - (d.withholdingCents || 0) - d.paidCents > 0
      ),
    [entreprise.salesDocuments, customerId]
  );

  const avoirSelectionne = avoirsDisponibles.find((a) => a.id === creditNoteId);
  const defautMontant = avoirSelectionne
    ? String(
        depuisCentimes(
          Math.max(
            0,
            avoirSelectionne.totalCents -
              (avoirSelectionne.withholdingCents || 0) -
              avoirSelectionne.paidCents
          ),
          avoirSelectionne.currency
        )
      )
    : '2500';
  const [amount, setAmount] = useState(defautMontant);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await enregistrerRemboursementClient({
      customerId,
      creditNoteId: creditNoteId || undefined,
      bankAccountId,
      date,
      amountCents: versCentimes(parseFloat(amount) || 0, refundCurrency),
      method,
      reference,
      notes,
    });
    if (res.ok) onClose();
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.remboursement.titre}
      subtitle={dict.modalesTx.remboursement.sousTitre}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.remboursement.clientReq}</label>
            <select
              value={customerId}
              onChange={(e) => {
                setCustomerId(e.target.value);
                setCreditNoteId('');
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.remboursement.avoirLieOpt}</label>
            <select
              value={creditNoteId}
              onChange={(e) => {
                const cid = e.target.value;
                setCreditNoteId(cid);
                const av = avoirsDisponibles.find((x) => x.id === cid);
                if (av) {
                  setAmount(
                    String(
                      depuisCentimes(
                        Math.max(0, av.totalCents - (av.withholdingCents || 0) - av.paidCents),
                        av.currency
                      )
                    )
                  );
                }
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">{dict.modalesTx.remboursement.rembDirect}</option>
              {avoirsDisponibles.map((av) => (
                <option key={av.id} value={av.id}>
                  {av.number} (
                  {t('modalesTx.remboursement.dispo', {
                    montant: formaterMontant(
                      av.totalCents - (av.withholdingCents || 0) - av.paidCents,
                      av.currency
                    ),
                  })}
                  )
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.remboursement.dateLabel}</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.remboursement.comptePayeur}</label>
            <select
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.currency})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">
              {t('modalesTx.remboursement.montantRembourse', { devise: refundCurrency })}
            </label>
            <input
              type="number"
              step={refundStep}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-2.5 py-1.5 text-right font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.remboursement.modeLabel}</label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as EncaissementClient['method'])}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="virement">{dict.modalesTx.encaissement.methodes.virement}</option>
              <option value="cheque">{dict.modalesTx.encaissement.methodes.cheque}</option>
              <option value="especes">{dict.modalesTx.encaissement.methodes.especes}</option>
              <option value="mobile_money">
                {pack.mobileMoneyLabel || dict.modalesTx.remboursement.portefeuilleDefaut}
              </option>
              {pack.countryCode === 'HT' && <option value="moncash">MonCash</option>}
              {pack.countryCode === 'HT' && <option value="natcash">NatCash</option>}
              <option value="carte">{dict.modalesTx.encaissement.methodes.carte}</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.remboursement.referenceLabel}</label>
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.remboursement.motifNotesLabel}</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.remboursement.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.remboursement.valider}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 2. DÉPÔT BANCAIRE GROUPÉ (REMISES MULTI-EFFETS)
// ----------------------------------------------------------------------------
export function ModaleDepotBancaire({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, comptabiliserDepotBancaire } = utiliserMagasinApplication();
  const { dict } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);

  const banqueDefaut =
    entreprise.bankAccounts.find((b) => b.type !== 'caisse')?.id ||
    entreprise.bankAccounts[0]?.id ||
    '';
  const compteCaisseParDefaut =
    entreprise.accounts.find((a) => a.code === '1130' || a.code === '1190')?.id ||
    entreprise.accounts.find((a) => a.nature === 'actif')?.id ||
    '';

  const [targetBankAccountId, setTargetBankAccountId] = useState(banqueDefaut);
  const [date, setDate] = useState(todayIso);
  const [memo, setMemo] = useState(dict.modalesTx.depot.memoDefaut);
  const [rows, setRows] = useState<
    { id: string; sourceAccountId: string; description: string; amount: string }[]
  >([
    {
      id: identifiantSuivantMoteur('dep_l'),
      sourceAccountId: compteCaisseParDefaut,
      description: dict.modalesTx.depot.ligne1Defaut,
      amount: '15000',
    },
    {
      id: identifiantSuivantMoteur('dep_l'),
      sourceAccountId: compteCaisseParDefaut,
      description: dict.modalesTx.depot.ligne2Defaut,
      amount: '10000',
    },
  ]);

  const targetBank = entreprise.bankAccounts.find((b) => b.id === targetBankAccountId);
  const depositCurrency = targetBank?.currency || baseCurrency;
  const depositStep = obtenirDecimalesDevise(depositCurrency) === 0 ? '1' : '0.01';
  const totalCents = rows.reduce((s, r) => s + versCentimes(parseFloat(r.amount) || 0, depositCurrency), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await comptabiliserDepotBancaire({
      targetBankAccountId,
      date,
      memo,
      items: rows.map((r) => ({
        sourceAccountId: r.sourceAccountId,
        description: r.description,
        amountCents: versCentimes(parseFloat(r.amount) || 0, depositCurrency),
      })),
    });
    if (res.ok) onClose();
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.depot.titre}
      subtitle={dict.modalesTx.depot.sousTitre}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.depot.compteCrediteReq}</label>
            <select
              value={targetBankAccountId}
              onChange={(e) => setTargetBankAccountId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.currency})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.depot.dateRemise}</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.depot.libelleBordereau}</label>
            <input
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-2 py-2 text-left">{dict.modalesTx.depot.colCompteOrigine}</th>
                <th className="px-2 py-2 text-left">{dict.modalesTx.depot.colDetailEffet}</th>
                <th className="px-2 py-2 text-right w-32">{dict.modalesTx.depot.colMontant}</th>
                <th className="px-2 py-2 w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="p-1.5">
                    <select
                      value={r.sourceAccountId}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x) =>
                            x.id === r.id ? { ...x, sourceAccountId: e.target.value } : x
                          )
                        )
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {entreprise.accounts
                        .filter((a) => a.id !== targetBank?.glAccountId)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} — {a.name}
                          </option>
                        ))}
                    </select>
                  </td>
                  <td className="p-1.5">
                    <input
                      type="text"
                      value={r.description}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x) =>
                            x.id === r.id ? { ...x, description: e.target.value } : x
                          )
                        )
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="p-1.5">
                    <input
                      type="number"
                      step={depositStep}
                      value={r.amount}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x) => (x.id === r.id ? { ...x, amount: e.target.value } : x))
                        )
                      }
                      className="w-full px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="p-1.5 text-center">
                    {rows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label={dict.modalesTx.depot.supprimerLigneAria}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <button
              type="button"
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  {
                    id: identifiantSuivantMoteur('dep_l'),
                    sourceAccountId: compteCaisseParDefaut,
                    description: dict.modalesTx.depot.effetSupDefaut,
                    amount: '0',
                  },
                ])
              }
              className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> {dict.modalesTx.depot.ajouterRemise}
            </button>
            <div className="font-semibold">
              {dict.modalesTx.depot.totalBordereau}{' '}
              <span className="font-mono text-emerald-700 dark:text-emerald-400">
                {formaterMontant(totalCents, depositCurrency)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.depot.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.depot.valider}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 3. TÂCHE INTERNE D'ÉQUIPE
// ----------------------------------------------------------------------------
export function ModaleTacheInterne({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, enregistrerTacheInterne } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const taxLabel =
    entreprise.settings.indirectTaxLabel ||
    obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode).indirectTaxName;

  const [title, setTitle] = useState('');
  const [assigneeName, setAssigneeName] = useState(
    entreprise.users[0]?.name || dict.modalesTx.tache.equipeDefaut
  );
  const [dueDate, setDueDate] = useState(ajouterJoursIso(todayIso, 7));
  const [priority, setPriority] = useState<TacheInterne['priority']>('normale');
  const [notes, setNotes] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    enregistrerTacheInterne({
      id: identifiantSuivantMoteur('tsk'),
      title: title.trim(),
      assigneeName,
      dueDate,
      priority,
      status: 'à_faire',
      description: notes.trim() || undefined,
      createdAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.tache.titre}
      subtitle={dict.modalesTx.tache.sousTitre}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.tache.titreReq}</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('modalesTx.tache.titrePlaceholder', { taxLabel })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.tache.responsableLabel}</label>
            <select
              value={assigneeName}
              onChange={(e) => setAssigneeName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.users.map((u) => (
                <option key={u.id} value={u.name}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.tache.prioriteLabel}</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TacheInterne['priority'])}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="basse">{dict.modalesTx.tache.priorites.basse}</option>
              <option value="normale">{dict.modalesTx.tache.priorites.normale}</option>
              <option value="haute">{dict.modalesTx.tache.priorites.haute}</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.tache.echeanceLabel}</label>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.tache.notesLabel}</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.tache.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.tache.creer}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}
