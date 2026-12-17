// ============================================================================
// APERÇU INTERACTIF DU PRODUIT — HERO PAGE D'ACCUEIL CLAIRLIVRE
// Maquette réaliste de l'interface (Tableau de bord, Facturation, Caisse POS)
// avec carte de synchronisation flottante. Aucun style inline ni dépendance lourde.
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  FileText,
  Landmark,
  LayoutDashboard,
  Package,
  Receipt,
  ScanBarcode,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import type { CodeLangue } from '../../types/comptabilite';

type OngletApercu = 'dashboard' | 'invoice' | 'pos';

interface ProduitPosApercu {
  id: string;
  nom: string;
  code: string;
  prix: number;
  stock: number;
}

interface ContenuLangueApercu {
  entreprise: string;
  onglets: {
    dashboard: string;
    invoice: string;
    pos: string;
  };
  navAutres: {
    stocks: string;
    banque: string;
    rapports: string;
  };
  dashboard: {
    titre: string;
    periode: string;
    kpi1Label: string;
    kpi1Val: string;
    kpi1Meta: string;
    kpi2Label: string;
    kpi2Val: string;
    kpi2Meta: string;
    kpi3Label: string;
    kpi3Val: string;
    kpi3Meta: string;
    graphTitre: string;
    legendeEntrees: string;
    legendeSorties: string;
    mois: [string, string, string, string, string, string];
    activiteTitre: string;
    lignes: Array<{ ref: string; tiers: string; statut: string; montant: string; positif: boolean }>;
    flottantTitre: string;
    flottantSousTitre: string;
  };
  invoice: {
    titre: string;
    numero: string;
    statut: string;
    clientLabel: string;
    clientNom: string;
    clientVille: string;
    dateLabel: string;
    dateVal: string;
    colDesc: string;
    colQte: string;
    colPu: string;
    colTotal: string;
    lignes: Array<{ desc: string; qte: string; pu: string; total: string }>;
    sousTotalLabel: string;
    sousTotalVal: string;
    taxeLabel: string;
    taxeVal: string;
    totalLabel: string;
    totalVal: string;
    noteCompta: string;
    flottantTitre: string;
    flottantSousTitre: string;
  };
  pos: {
    titre: string;
    caisseLabel: string;
    scanPlaceholder: string;
    stockUnite: string;
    ticketTitre: string;
    totalLabel: string;
    recuLabel: string;
    monnaieLabel: string;
    boutonEncaisser: string;
    indiceClic: string;
    produits: ProduitPosApercu[];
    flottantTitre: string;
    flottantSousTitre: string;
  };
}

const CONTENUS: Record<CodeLangue, ContenuLangueApercu> = {
  fr: {
    entreprise: 'Atelier Horizon SARL',
    onglets: {
      dashboard: 'Tableau de bord',
      invoice: 'Facturation',
      pos: 'Caisse POS',
    },
    navAutres: {
      stocks: 'Stocks',
      banque: 'Banque',
      rapports: 'Rapports',
    },
    dashboard: {
      titre: 'Aperçu financier',
      periode: 'Décembre 2026 · USD',
      kpi1Label: 'Revenus du mois',
      kpi1Val: '48 920 $',
      kpi1Meta: '+14,2 %',
      kpi2Label: 'Trésorerie banque',
      kpi2Val: '31 450 $',
      kpi2Meta: 'Rapprochée',
      kpi3Label: 'À encaisser',
      kpi3Val: '6 280 $',
      kpi3Meta: '3 factures',
      graphTitre: 'Flux de trésorerie · 6 mois',
      legendeEntrees: 'Encaissements',
      legendeSorties: 'Dépenses',
      mois: ['Juil', 'Août', 'Sept', 'Oct', 'Nov', 'Déc'],
      activiteTitre: 'Opérations récentes',
      lignes: [
        { ref: 'FAC-0148', tiers: 'Maison Kreyòl SA', statut: 'Payée', montant: '+2 450,00 $', positif: true },
        { ref: 'POS-0842', tiers: 'Caisse comptoir #1', statut: 'Encaissée', montant: '+184,50 $', positif: true },
        { ref: 'ACH-0319', tiers: 'Distribution Nord', statut: 'Stock reçu', montant: '−960,00 $', positif: false },
      ],
      flottantTitre: 'Paiement reçu · +2 450,00 $',
      flottantSousTitre: 'FAC-0148 · Banque & grand livre à jour',
    },
    invoice: {
      titre: 'Facture client',
      numero: 'FAC-2026-0148',
      statut: 'Payée · Virement reçu',
      clientLabel: 'Facturé à',
      clientNom: 'Maison Kreyòl SA',
      clientVille: 'Pétion-Ville · Compte USD',
      dateLabel: 'Émission',
      dateVal: '08 déc. 2026',
      colDesc: 'Désignation',
      colQte: 'Qté',
      colPu: 'P.U.',
      colTotal: 'Total',
      lignes: [
        { desc: 'Fournitures bureau Pro', qte: '10', pu: '125,00 $', total: '1 250,00 $' },
        { desc: 'Maintenance annuelle', qte: '2', pu: '450,00 $', total: '900,00 $' },
        { desc: 'Livraison & installation', qte: '1', pu: '300,00 $', total: '300,00 $' },
      ],
      sousTotalLabel: 'Sous-total HT',
      sousTotalVal: '2 450,00 $',
      taxeLabel: 'Taxes (0 %)',
      taxeVal: '0,00 $',
      totalLabel: 'Total TTC',
      totalVal: '2 450,00 $',
      noteCompta: 'Écriture #4821 générée automatiquement · Compte Clients soldé',
      flottantTitre: 'Facture réglée en ligne',
      flottantSousTitre: 'PDF archivé · Compta synchronisée',
    },
    pos: {
      titre: 'Point de vente',
      caisseLabel: 'Caisse #1 · Ouverte',
      scanPlaceholder: '748378001112',
      stockUnite: 'en stock',
      ticketTitre: 'Ticket #0842',
      totalLabel: 'Total à payer',
      recuLabel: 'Espèces reçues',
      monnaieLabel: 'Monnaie rendue',
      boutonEncaisser: 'Encaisser & imprimer',
      indiceClic: 'Cliquez un article pour tester le ticket',
      produits: [
        { id: 'cafe', nom: 'Café Arabica 500g', code: '748378001112', prix: 14.5, stock: 28 },
        { id: 'cacao', nom: 'Cacao Bio 250g', code: '200000000418', prix: 9.0, stock: 42 },
        { id: 'miel', nom: 'Miel artisanal', code: '200000000524', prix: 12.0, stock: 19 },
        { id: 'the', nom: 'Infusion gingembre', code: '748378004908', prix: 6.5, stock: 34 },
      ],
      flottantTitre: 'Code-barres EAN-13 reconnu',
      flottantSousTitre: 'Stock déduit · Caisse équilibrée',
    },
  },
  en: {
    entreprise: 'Horizon Studio LLC',
    onglets: {
      dashboard: 'Dashboard',
      invoice: 'Invoicing',
      pos: 'POS Register',
    },
    navAutres: {
      stocks: 'Inventory',
      banque: 'Banking',
      rapports: 'Reports',
    },
    dashboard: {
      titre: 'Financial overview',
      periode: 'December 2026 · USD',
      kpi1Label: 'Monthly revenue',
      kpi1Val: '$48,920',
      kpi1Meta: '+14.2%',
      kpi2Label: 'Bank cash',
      kpi2Val: '$31,450',
      kpi2Meta: 'Reconciled',
      kpi3Label: 'Open receivables',
      kpi3Val: '$6,280',
      kpi3Meta: '3 invoices',
      graphTitre: 'Cash flow · 6 months',
      legendeEntrees: 'Cash in',
      legendeSorties: 'Expenses',
      mois: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
      activiteTitre: 'Recent activity',
      lignes: [
        { ref: 'INV-0148', tiers: 'Maison Kreyòl Inc.', statut: 'Paid', montant: '+$2,450.00', positif: true },
        { ref: 'POS-0842', tiers: 'Counter register #1', statut: 'Settled', montant: '+$184.50', positif: true },
        { ref: 'PO-0319', tiers: 'North Supply Co.', statut: 'Stock in', montant: '−$960.00', positif: false },
      ],
      flottantTitre: 'Payment received · +$2,450.00',
      flottantSousTitre: 'INV-0148 · Bank & ledger synced',
    },
    invoice: {
      titre: 'Customer invoice',
      numero: 'INV-2026-0148',
      statut: 'Paid · Wire received',
      clientLabel: 'Billed to',
      clientNom: 'Maison Kreyòl Inc.',
      clientVille: 'Miami, FL · USD Account',
      dateLabel: 'Issued',
      dateVal: 'Dec 08, 2026',
      colDesc: 'Description',
      colQte: 'Qty',
      colPu: 'Rate',
      colTotal: 'Amount',
      lignes: [
        { desc: 'Pro office supplies pack', qte: '10', pu: '$125.00', total: '$1,250.00' },
        { desc: 'Annual support plan', qte: '2', pu: '$450.00', total: '$900.00' },
        { desc: 'Delivery & setup', qte: '1', pu: '$300.00', total: '$300.00' },
      ],
      sousTotalLabel: 'Subtotal',
      sousTotalVal: '$2,450.00',
      taxeLabel: 'Tax (0%)',
      taxeVal: '$0.00',
      totalLabel: 'Total due',
      totalVal: '$2,450.00',
      noteCompta: 'Journal entry #4821 posted automatically · A/R cleared',
      flottantTitre: 'Invoice paid online',
      flottantSousTitre: 'PDF archived · Books synced',
    },
    pos: {
      titre: 'Point of sale',
      caisseLabel: 'Register #1 · Open',
      scanPlaceholder: '748378001112',
      stockUnite: 'in stock',
      ticketTitre: 'Receipt #0842',
      totalLabel: 'Total due',
      recuLabel: 'Cash tendered',
      monnaieLabel: 'Change due',
      boutonEncaisser: 'Charge & print',
      indiceClic: 'Tap an item to update the receipt',
      produits: [
        { id: 'cafe', nom: 'Arabica Coffee 500g', code: '748378001112', prix: 14.5, stock: 28 },
        { id: 'cacao', nom: 'Organic Cocoa 250g', code: '200000000418', prix: 9.0, stock: 42 },
        { id: 'miel', nom: 'Raw Blossom Honey', code: '200000000524', prix: 12.0, stock: 19 },
        { id: 'the', nom: 'Ginger Herbal Tea', code: '748378004908', prix: 6.5, stock: 34 },
      ],
      flottantTitre: 'EAN-13 barcode matched',
      flottantSousTitre: 'Stock deducted · Drawer balanced',
    },
  },
  ht: {
    entreprise: 'Atelye Orizon SA',
    onglets: {
      dashboard: 'Tablo bò',
      invoice: 'Faktirasyon',
      pos: 'Kès POS',
    },
    navAutres: {
      stocks: 'Stòk',
      banque: 'Bank',
      rapports: 'Rapò',
    },
    dashboard: {
      titre: 'Apèsi finansye',
      periode: 'Desanm 2026 · USD',
      kpi1Label: 'Revni mwa a',
      kpi1Val: '48 920 $',
      kpi1Meta: '+14,2 %',
      kpi2Label: 'Lajan labank',
      kpi2Val: '31 450 $',
      kpi2Meta: 'Verifye',
      kpi3Label: 'Pou resevwa',
      kpi3Val: '6 280 $',
      kpi3Meta: '3 fakti',
      graphTitre: 'Lajan antre / sòti · 6 mwa',
      legendeEntrees: 'Antre',
      legendeSorties: 'Depans',
      mois: ['Jiy', 'Out', 'Sep', 'Okt', 'Nov', 'Des'],
      activiteTitre: 'Dènye operasyon yo',
      lignes: [
        { ref: 'FAK-0148', tiers: 'Mezon Kreyòl SA', statut: 'Peye', montant: '+2 450,00 $', positif: true },
        { ref: 'POS-0842', tiers: 'Kès kontwa #1', statut: 'Ankese', montant: '+184,50 $', positif: true },
        { ref: 'ACH-0319', tiers: 'Distribisyon Nò', statut: 'Stòk antre', montant: '−960,00 $', positif: false },
      ],
      flottantTitre: 'Peman resevwa · +2 450,00 $',
      flottantSousTitre: 'FAK-0148 · Bank ak kont a jou',
    },
    invoice: {
      titre: 'Fakti kliyan',
      numero: 'FAK-2026-0148',
      statut: 'Peye · Viman resevwa',
      clientLabel: 'Faktire pou',
      clientNom: 'Mezon Kreyòl SA',
      clientVille: 'Petyonvil · Kont USD',
      dateLabel: 'Dat',
      dateVal: '08 des. 2026',
      colDesc: 'Atik',
      colQte: 'Kte',
      colPu: 'Pri',
      colTotal: 'Total',
      lignes: [
        { desc: 'Founiti biwo Pro', qte: '10', pu: '125,00 $', total: '1 250,00 $' },
        { desc: 'Antretyen anyèl', qte: '2', pu: '450,00 $', total: '900,00 $' },
        { desc: 'Livrezon ak enstalasyon', qte: '1', pu: '300,00 $', total: '300,00 $' },
      ],
      sousTotalLabel: 'Sou-total',
      sousTotalVal: '2 450,00 $',
      taxeLabel: 'Taks (0 %)',
      taxeVal: '0,00 $',
      totalLabel: 'Total',
      totalVal: '2 450,00 $',
      noteCompta: 'Ekriti #4821 fèt otomatikman · Kont kliyan solde',
      flottantTitre: 'Fakti peye an liy',
      flottantSousTitre: 'PDF anrejistre · Kontabilite a jou',
    },
    pos: {
      titre: 'Pwen lavant',
      caisseLabel: 'Kès #1 · Louvri',
      scanPlaceholder: '748378001112',
      stockUnite: 'an stòk',
      ticketTitre: 'Resi #0842',
      totalLabel: 'Total pou peye',
      recuLabel: 'Lajan resevwa',
      monnaieLabel: 'Monnen pou remèt',
      boutonEncaisser: 'Ankese & enprime',
      indiceClic: 'Klike yon atik pou teste resi a',
      produits: [
        { id: 'cafe', nom: 'Kafe Arabika 500g', code: '748378001112', prix: 14.5, stock: 28 },
        { id: 'cacao', nom: 'Kakao Natirèl 250g', code: '200000000418', prix: 9.0, stock: 42 },
        { id: 'miel', nom: 'Siwo myèl pi', code: '200000000524', prix: 12.0, stock: 19 },
        { id: 'the', nom: 'Te jenjanm', code: '748378004908', prix: 6.5, stock: 34 },
      ],
      flottantTitre: 'Kòd-ba EAN-13 rekonèt',
      flottantSousTitre: 'Stòk diminye · Kès ekilibre',
    },
  },
  es: {
    entreprise: 'Taller Horizonte SRL',
    onglets: {
      dashboard: 'Panel',
      invoice: 'Facturación',
      pos: 'Caja POS',
    },
    navAutres: {
      stocks: 'Inventario',
      banque: 'Bancos',
      rapports: 'Reportes',
    },
    dashboard: {
      titre: 'Resumen financiero',
      periode: 'Diciembre 2026 · USD',
      kpi1Label: 'Ingresos del mes',
      kpi1Val: '$48,920',
      kpi1Meta: '+14.2%',
      kpi2Label: 'Saldo en banco',
      kpi2Val: '$31,450',
      kpi2Meta: 'Conciliado',
      kpi3Label: 'Por cobrar',
      kpi3Val: '$6,280',
      kpi3Meta: '3 facturas',
      graphTitre: 'Flujo de caja · 6 meses',
      legendeEntrees: 'Cobros',
      legendeSorties: 'Gastos',
      mois: ['Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'],
      activiteTitre: 'Movimientos recientes',
      lignes: [
        { ref: 'FAC-0148', tiers: 'Maison Kreyòl SA', statut: 'Pagada', montant: '+$2,450.00', positif: true },
        { ref: 'POS-0842', tiers: 'Caja mostrador #1', statut: 'Cobrada', montant: '+$184.50', positif: true },
        { ref: 'COM-0319', tiers: 'Distribución Norte', statut: 'Stock OK', montant: '−$960.00', positif: false },
      ],
      flottantTitre: 'Pago recibido · +$2,450.00',
      flottantSousTitre: 'FAC-0148 · Banco y libro al día',
    },
    invoice: {
      titre: 'Factura de cliente',
      numero: 'FAC-2026-0148',
      statut: 'Pagada · Transferencia',
      clientLabel: 'Facturado a',
      clientNom: 'Maison Kreyòl SA',
      clientVille: 'Santo Domingo · Cuenta USD',
      dateLabel: 'Emisión',
      dateVal: '08 dic. 2026',
      colDesc: 'Concepto',
      colQte: 'Cant.',
      colPu: 'P.U.',
      colTotal: 'Total',
      lignes: [
        { desc: 'Suministros oficina Pro', qte: '10', pu: '$125.00', total: '$1,250.00' },
        { desc: 'Mantenimiento anual', qte: '2', pu: '$450.00', total: '$900.00' },
        { desc: 'Entrega e instalación', qte: '1', pu: '$300.00', total: '$300.00' },
      ],
      sousTotalLabel: 'Subtotal',
      sousTotalVal: '$2,450.00',
      taxeLabel: 'Impuestos (0%)',
      taxeVal: '$0.00',
      totalLabel: 'Total',
      totalVal: '$2,450.00',
      noteCompta: 'Asiento #4821 generado automáticamente · Saldo cerrado',
      flottantTitre: 'Factura cobrada en línea',
      flottantSousTitre: 'PDF guardado · Contabilidad al día',
    },
    pos: {
      titre: 'Punto de venta',
      caisseLabel: 'Caja #1 · Abierta',
      scanPlaceholder: '748378001112',
      stockUnite: 'en stock',
      ticketTitre: 'Ticket #0842',
      totalLabel: 'Total a pagar',
      recuLabel: 'Efectivo recibido',
      monnaieLabel: 'Cambio',
      boutonEncaisser: 'Cobrar e imprimir',
      indiceClic: 'Toque un artículo para probar el ticket',
      produits: [
        { id: 'cafe', nom: 'Café Arábica 500g', code: '748378001112', prix: 14.5, stock: 28 },
        { id: 'cacao', nom: 'Cacao Orgánico 250g', code: '200000000418', prix: 9.0, stock: 42 },
        { id: 'miel', nom: 'Miel artesanal', code: '200000000524', prix: 12.0, stock: 19 },
        { id: 'the', nom: 'Infusión de jengibre', code: '748378004908', prix: 6.5, stock: 34 },
      ],
      flottantTitre: 'Código EAN-13 reconocido',
      flottantSousTitre: 'Stock actualizado · Caja cuadrada',
    },
  },
};

// Données 6 mois en pourcentage de hauteur du graphique SVG (cohérent et lisible)
const BARRES_FLUX: Array<{ entree: number; sortie: number }> = [
  { entree: 54, sortie: 36 },
  { entree: 62, sortie: 41 },
  { entree: 58, sortie: 34 },
  { entree: 74, sortie: 44 },
  { entree: 81, sortie: 47 },
  { entree: 94, sortie: 50 },
];

function formaterMontantApercu(val: number, langue: CodeLangue): string {
  const fixe = val.toFixed(2);
  if (langue === 'fr' || langue === 'ht') {
    return `${fixe.replace('.', ',')} $`;
  }
  return `$${fixe}`;
}

interface PropsApercuProduitHero {
  langue: CodeLangue;
  nomPlateforme: string;
}

export const ApercuProduitHero: React.FC<PropsApercuProduitHero> = ({ langue, nomPlateforme }) => {
  const [onglet, setOnglet] = useState<OngletApercu>('dashboard');
  const [quantitesPos, setQuantitesPos] = useState<Record<string, number>>({
    cafe: 2,
    miel: 1,
  });
  const [dernierCode, setDernierCode] = useState<string>('748378001112');

  const c = CONTENUS[langue] ?? CONTENUS.fr;

  const { lignesTicket, totalTicket, recuTicket, monnaieTicket } = useMemo(() => {
    const lignes = c.pos.produits
      .filter((p) => (quantitesPos[p.id] ?? 0) > 0)
      .map((p) => ({
        produit: p,
        qte: quantitesPos[p.id] ?? 0,
        sousTotal: p.prix * (quantitesPos[p.id] ?? 0),
      }));
    const total = lignes.reduce((acc, l) => acc + l.sousTotal, 0);
    const recu = Math.max(50, Math.ceil(total / 10) * 10);
    return {
      lignesTicket: lignes,
      totalTicket: total,
      recuTicket: recu,
      monnaieTicket: Math.max(0, recu - total),
    };
  }, [c.pos.produits, quantitesPos]);

  const ajouterArticlePos = (produit: ProduitPosApercu) => {
    setDernierCode(produit.code);
    setQuantitesPos((prev) => {
      const courant = prev[produit.id] ?? 0;
      const suivant = courant >= 4 ? 1 : courant + 1;
      return { ...prev, [produit.id]: suivant };
    });
  };

  const flottant =
    onglet === 'dashboard'
      ? { titre: c.dashboard.flottantTitre, sousTitre: c.dashboard.flottantSousTitre }
      : onglet === 'invoice'
        ? { titre: c.invoice.flottantTitre, sousTitre: c.invoice.flottantSousTitre }
        : { titre: c.pos.flottantTitre, sousTitre: c.pos.flottantSousTitre };

  return (
    <div className="relative sm:pl-4 sm:pb-5">
      {/* Halo vert sauge très doux derrière l'écran produit */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-2 sm:-inset-3 rounded-3xl bg-gradient-to-tr from-emerald-500/[0.08] via-emerald-400/[0.04] to-transparent dark:from-emerald-500/[0.12] dark:via-emerald-500/[0.04] blur-xl"
      />

      {/* Fenêtre applicative ClairLivre */}
      <div className="relative rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 shadow-[0_22px_50px_-20px_rgba(15,23,42,0.16)] dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.65)] overflow-hidden">
        {/* Barre supérieure de l'application */}
        <div className="px-3.5 sm:px-4 py-2.5 bg-slate-50/90 dark:bg-slate-950/80 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-600 text-white shrink-0">
              <svg
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
                className="w-3.5 h-3.5"
              >
                <path
                  d="M4 5.5C4 4.67 4.67 4 5.5 4H14.5C15.33 4 16 4.67 16 5.5V14.5C16 15.33 15.33 16 14.5 16H5.5C4.67 16 4 15.33 4 14.5V5.5Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M7 12.2L9.2 10L11 11.6L13.5 8.2"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <div className="min-w-0 leading-none">
              <span className="text-[11px] font-display font-bold text-slate-900 dark:text-slate-100 truncate block">
                {c.entreprise}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate block mt-0.5">
                {nomPlateforme}
              </span>
            </div>
          </div>

          {/* Onglets interactifs d'aperçu */}
          <div
            role="tablist"
            aria-label={nomPlateforme}
            className="inline-flex items-center rounded-lg bg-slate-200/70 dark:bg-slate-800/90 p-0.5 gap-0.5"
          >
            {(
              [
                { id: 'dashboard', label: c.onglets.dashboard, Icon: LayoutDashboard },
                { id: 'invoice', label: c.onglets.invoice, Icon: FileText },
                { id: 'pos', label: c.onglets.pos, Icon: Receipt },
              ] as const
            ).map(({ id, label, Icon }) => {
              const actif = onglet === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={actif}
                  onClick={() => setOnglet(id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    actif
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className={`w-3 h-3 ${actif ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Corps applicatif : mini barre latérale + vue active */}
        <div className="flex min-h-[304px] sm:min-h-[322px]">
          <aside className="hidden sm:flex w-[126px] shrink-0 flex-col justify-between border-r border-slate-200/80 dark:border-slate-800 bg-slate-50/55 dark:bg-slate-950/40 p-2.5">
            <nav className="space-y-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setOnglet('dashboard')}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md font-medium text-left transition-colors cursor-pointer ${
                  onglet === 'dashboard'
                    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{c.onglets.dashboard}</span>
              </button>
              <button
                type="button"
                onClick={() => setOnglet('invoice')}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md font-medium text-left transition-colors cursor-pointer ${
                  onglet === 'invoice'
                    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{c.onglets.invoice}</span>
              </button>
              <button
                type="button"
                onClick={() => setOnglet('pos')}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md font-medium text-left transition-colors cursor-pointer ${
                  onglet === 'pos'
                    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{c.onglets.pos}</span>
              </button>

              <div className="pt-2 mt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-0.5 text-slate-400 dark:text-slate-500">
                <div className="flex items-center gap-2 px-2 py-1">
                  <Package className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{c.navAutres.stocks}</span>
                </div>
                <div className="flex items-center gap-2 px-2 py-1">
                  <Landmark className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{c.navAutres.banque}</span>
                </div>
                <div className="flex items-center gap-2 px-2 py-1">
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{c.navAutres.rapports}</span>
                </div>
              </div>
            </nav>

            <div className="h-9" aria-hidden="true" />
          </aside>

          {/* Panneau principal */}
          <div className="flex-1 min-w-0 p-3.5 sm:p-4 bg-white dark:bg-slate-900">
            {onglet === 'dashboard' && (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="font-display text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                    {c.dashboard.titre}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {c.dashboard.periode}
                  </div>
                </div>

                {/* 3 indicateurs clés */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-2.5 py-2 min-w-0">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {c.dashboard.kpi1Label}
                    </div>
                    <div className="mt-0.5 font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums tracking-tight truncate">
                      {c.dashboard.kpi1Val}
                    </div>
                    <div className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      <TrendingUp className="w-2.5 h-2.5 shrink-0" />
                      <span>{c.dashboard.kpi1Meta}</span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-2.5 py-2 min-w-0">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {c.dashboard.kpi2Label}
                    </div>
                    <div className="mt-0.5 font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums tracking-tight truncate">
                      {c.dashboard.kpi2Val}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {c.dashboard.kpi2Meta}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-2.5 py-2 min-w-0">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {c.dashboard.kpi3Label}
                    </div>
                    <div className="mt-0.5 font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums tracking-tight truncate">
                      {c.dashboard.kpi3Val}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {c.dashboard.kpi3Meta}
                    </div>
                  </div>
                </div>

                {/* Graphique SVG Trésorerie */}
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 p-2.5 sm:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      {c.dashboard.graphTitre}
                    </span>
                    <div className="flex items-center gap-3 text-[10px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-emerald-600 dark:bg-emerald-500" />
                        {c.dashboard.legendeEntrees}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-slate-300 dark:bg-slate-600" />
                        {c.dashboard.legendeSorties}
                      </span>
                    </div>
                  </div>
                  <svg
                    viewBox="0 0 360 92"
                    className="w-full h-[84px] overflow-visible"
                    role="img"
                    aria-label={c.dashboard.graphTitre}
                  >
                    {[18, 44, 70].map((y) => (
                      <line
                        key={y}
                        x1="0"
                        y1={y}
                        x2="360"
                        y2={y}
                        className="stroke-slate-100 dark:stroke-slate-800"
                        strokeWidth="1"
                      />
                    ))}
                    {BARRES_FLUX.map((b, i) => {
                      const baseX = 16 + i * 58;
                      const hEntree = Math.round((b.entree / 100) * 66);
                      const hSortie = Math.round((b.sortie / 100) * 66);
                      const dernier = i === BARRES_FLUX.length - 1;
                      return (
                        <g key={c.dashboard.mois[i]}>
                          <rect
                            x={baseX}
                            y={72 - hEntree}
                            width="15"
                            height={hEntree}
                            rx="3"
                            className={
                              dernier
                                ? 'fill-emerald-600 dark:fill-emerald-500'
                                : 'fill-emerald-500/80 dark:fill-emerald-500/65'
                            }
                          />
                          <rect
                            x={baseX + 18}
                            y={72 - hSortie}
                            width="15"
                            height={hSortie}
                            rx="3"
                            className="fill-slate-200 dark:fill-slate-700"
                          />
                          <text
                            x={baseX + 16.5}
                            y="86"
                            textAnchor="middle"
                            className={`text-[9px] ${
                              dernier
                                ? 'fill-slate-800 dark:fill-slate-100 font-semibold'
                                : 'fill-slate-400 dark:fill-slate-500'
                            }`}
                          >
                            {c.dashboard.mois[i]}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* Liste compacte des opérations récentes */}
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1.5">
                    {c.dashboard.activiteTitre}
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/70 dark:border-slate-800 rounded-lg overflow-hidden">
                    {c.dashboard.lignes.map((ligne) => (
                      <div
                        key={ligne.ref}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] bg-white dark:bg-slate-900"
                      >
                        <div className="min-w-0 flex items-center gap-1.5 truncate">
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                            {ligne.ref}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {ligne.tiers}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="hidden sm:inline text-[10px] text-slate-500 dark:text-slate-400">
                            {ligne.statut}
                          </span>
                          <span
                            className={`font-semibold tabular-nums ${
                              ligne.positif
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {ligne.montant}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {onglet === 'invoice' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {c.invoice.titre}
                    </div>
                    <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {c.invoice.numero}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{c.invoice.statut}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-[11px]">
                  <div>
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      {c.invoice.clientLabel}
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {c.invoice.clientNom}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {c.invoice.clientVille}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      {c.invoice.dateLabel}
                    </div>
                    <div className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                      {c.invoice.dateVal}
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-950/70 text-[10px] text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="text-left font-medium px-2.5 py-1.5">{c.invoice.colDesc}</th>
                        <th className="text-right font-medium px-2 py-1.5">{c.invoice.colQte}</th>
                        <th className="hidden sm:table-cell text-right font-medium px-2 py-1.5">
                          {c.invoice.colPu}
                        </th>
                        <th className="text-right font-medium px-2.5 py-1.5">{c.invoice.colTotal}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {c.invoice.lignes.map((l) => (
                        <tr key={l.desc}>
                          <td className="px-2.5 py-2 text-slate-800 dark:text-slate-200 font-medium">
                            {l.desc}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                            {l.qte}
                          </td>
                          <td className="hidden sm:table-cell px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                            {l.pu}
                          </td>
                          <td className="px-2.5 py-2 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {l.total}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <div className="w-48 space-y-1 text-[11px]">
                    <div className="flex justify-between text-slate-500 dark:text-slate-400">
                      <span>{c.invoice.sousTotalLabel}</span>
                      <span className="tabular-nums">{c.invoice.sousTotalVal}</span>
                    </div>
                    <div className="flex justify-between text-slate-500 dark:text-slate-400">
                      <span>{c.invoice.taxeLabel}</span>
                      <span className="tabular-nums">{c.invoice.taxeVal}</span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-700 font-display text-xs font-bold text-slate-900 dark:text-slate-100">
                      <span>{c.invoice.totalLabel}</span>
                      <span className="tabular-nums">{c.invoice.totalVal}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-1 text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">{c.invoice.noteCompta}</span>
                </div>
              </div>
            )}

            {onglet === 'pos' && (
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="font-display text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                    {c.pos.titre}
                  </div>
                  <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium">
                    {c.pos.caisseLabel}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  {/* Catalogue + scan code-barres */}
                  <div className="sm:col-span-7 space-y-2">
                    <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5">
                      <ScanBarcode className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="font-mono text-[11px] text-slate-700 dark:text-slate-200 tabular-nums truncate">
                        {dernierCode}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {c.pos.produits.map((p) => {
                        const qte = quantitesPos[p.id] ?? 0;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => ajouterArticlePos(p)}
                            className={`text-left rounded-lg border p-2 transition-colors cursor-pointer ${
                              qte > 0
                                ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-950/30'
                                : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 leading-tight truncate">
                              {p.nom}
                            </div>
                            <div className="mt-1 flex items-baseline justify-between gap-1">
                              <span className="font-display text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                {formaterMontantApercu(p.prix, langue)}
                              </span>
                              <span className="text-[9px] text-slate-400 dark:text-slate-500 tabular-nums">
                                {p.stock} {c.pos.stockUnite}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-slate-400 dark:text-slate-500">
                      {c.pos.indiceClic}
                    </p>
                  </div>

                  {/* Ticket de caisse en direct */}
                  <div className="sm:col-span-5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-2.5 flex flex-col justify-between min-h-[218px]">
                    <div>
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/80 dark:border-slate-800">
                        <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                          {c.pos.ticketTitre}
                        </span>
                        <span className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                          {lignesTicket.reduce((acc, l) => acc + l.qte, 0)} art.
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-1.5 max-h-[88px] overflow-hidden">
                        {lignesTicket.slice(0, 4).map(({ produit, qte, sousTotal }) => (
                          <div
                            key={produit.id}
                            className="flex items-center justify-between gap-1 text-[10px]"
                          >
                            <span className="text-slate-700 dark:text-slate-300 truncate">
                              {qte}× {produit.nom}
                            </span>
                            <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                              {formaterMontantApercu(sousTotal, langue)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2 mt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1 text-[10px]">
                      <div className="flex justify-between font-display text-xs font-bold text-slate-900 dark:text-slate-100">
                        <span>{c.pos.totalLabel}</span>
                        <span className="tabular-nums">
                          {formaterMontantApercu(totalTicket, langue)}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-500 dark:text-slate-400">
                        <span>{c.pos.recuLabel}</span>
                        <span className="tabular-nums">
                          {formaterMontantApercu(recuTicket, langue)}
                        </span>
                      </div>
                      <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                        <span>{c.pos.monnaieLabel}</span>
                        <span className="tabular-nums">
                          {formaterMontantApercu(monnaieTicket, langue)}
                        </span>
                      </div>
                      <div className="pt-1.5">
                        <div className="w-full py-1.5 rounded-md bg-emerald-600 text-white text-center text-[10px] font-semibold">
                          {c.pos.boutonEncaisser}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Petite carte flottante de synchronisation en temps réel */}
      <div className="mt-3 sm:mt-0 sm:absolute sm:bottom-0 sm:left-0 z-10 inline-flex items-center gap-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700 px-3.5 py-2.5 shadow-[0_14px_30px_-12px_rgba(15,23,42,0.2)] dark:shadow-[0_14px_30px_-12px_rgba(0,0,0,0.7)]">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 shrink-0">
          <CheckCircle2 className="w-4 h-4" />
        </span>
        <div className="leading-tight">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {flottant.titre}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {flottant.sousTitre}
          </div>
        </div>
      </div>
    </div>
  );
};
