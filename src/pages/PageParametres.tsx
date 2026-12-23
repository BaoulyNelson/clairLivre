// ============================================================================
// MODULE 3.14 — PARAMÉTRAGE DE LA PLATEFORME, IDENTITÉ VISUELLE & ENTREPRISE
// ============================================================================

import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  CreditCard,
  Globe,
  Lock,
  Moon,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
  OngletsSegmentes,
} from '../composants/interface/ComposantsCommuns';
import { libelleDeviseSelonLangue, listerDevises, obtenirDecimalesDevise } from '../configuration/devises';
import { listerPacksPays, obtenirPackPays, type CodePackPays } from '../configuration/packsPays';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { obtenirInfoQuotaStockage } from '../services/serviceDonnees';
import { LANGUES_SUPPORTEES, utiliserTraduction } from '../traductions';
import type {
  CodeDevise,
  CodeLangue,
  FormatDatePreference,
  MethodeValorisationStock,
  ParametresEntreprise,
  PreferencesNotifications,
} from '../types/comptabilite';
import { normaliserPreferencesNotifications } from '../utilitaires/posEnterprise';
import { estimerTailleDataUrlKo, preparerLogoDataUrl } from '../utilitaires/imageProfil';
import { ChampTelephoneInternational } from '../composants/interface/ChampTelephoneInternational';
import { decomposerTelephoneInitial, normaliserTelephoneE164 } from '../utilitaires/telephone';
import type { CountryCode } from 'libphonenumber-js';

const FUSEAUX_HORAIRES_COURANTS = [
  'UTC',
  'America/Port-au-Prince',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Montreal',
  'America/Santo_Domingo',
  'Europe/Paris',
  'Europe/Brussels',
  'Europe/Zurich',
  'Europe/London',
  'Europe/Madrid',
  'Africa/Dakar',
  'Africa/Abidjan',
  'Africa/Douala',
  'Africa/Casablanca',
  'Africa/Tunis',
  'America/Sao_Paulo',
  'Asia/Tokyo',
];

export function PageParametres() {
  const {
    workspace,
    currentUserRole,
    isSuperuser,
    obtenirEntrepriseActive,
    obtenirConfigPlateforme,
    mettreAJourParametresEntreprise,
    mettreAJourConfigPlateforme,
    reinitialiserConfigPlateforme,
    reinitialiserDonneesDemo,
    basculerModeSombre,
    afficherAccueilPublic,
    definirRoute,
    afficherNotification,
    enregistrerPreferencesOperationnelles,
  } = utiliserMagasinApplication();

  const company = obtenirEntrepriseActive();
  const peutConfigurerNotifs =
    isSuperuser || currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur';
  const plateforme = obtenirConfigPlateforme();
  const quotaInfo = obtenirInfoQuotaStockage(workspace);
  const lectureSeulePlateforme = !isSuperuser;
  const classeChampPlateforme = lectureSeulePlateforme
    ? 'bg-slate-100 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-75'
    : 'bg-white dark:bg-slate-950';

  const { langue, dict, t } = utiliserTraduction();
  const p = dict.parametresPage;
  const cm = dict.couleursMarque;
  const couleursMarque = [
    { hex: '#059669', nom: cm.emeraude, pastille: 'bg-emerald-600' },
    { hex: '#2563EB', nom: cm.cobalt, pastille: 'bg-blue-600' },
    { hex: '#0F172A', nom: cm.ardoise, pastille: 'bg-slate-900' },
    { hex: '#4F46E5', nom: cm.indigo, pastille: 'bg-indigo-600' },
    { hex: '#D97706', nom: cm.ambre, pastille: 'bg-amber-600' },
    { hex: '#E11D48', nom: cm.carmin, pastille: 'bg-rose-600' },
  ];
  const packsPays = listerPacksPays();
  const devisesIso = listerDevises();

  const [onglet, setOnglet] = useState<'plateforme' | 'entreprise' | 'systeme'>('plateforme');

  // --- État configuration plateforme ---
  const inputLogoPlateformeRef = useRef<HTMLInputElement | null>(null);
  const [platformName, setPlatformName] = useState(plateforme.platformName);
  const [tagline, setTagline] = useState(plateforme.tagline);
  const [description, setDescription] = useState(plateforme.description);
  const [accentColor, setAccentColor] = useState(plateforme.accentColor);
  const [supportEmail, setSupportEmail] = useState(plateforme.supportEmail);
  const [supportPhone, setSupportPhone] = useState(plateforme.supportPhone);
  const [cityCountry, setCityCountry] = useState(plateforme.cityCountry);
  const [defaultCurrency, setDefaultCurrency] = useState<CodeDevise>(plateforme.defaultCurrency);
  const [copyrightText, setCopyrightText] = useState(plateforme.copyrightText);
  const [legalNotice, setLegalNotice] = useState(plateforme.legalNotice);
  const [maintenanceNotice, setMaintenanceNotice] = useState(plateforme.maintenanceNotice || '');
  const [allowPublicSignup, setAllowPublicSignup] = useState(plateforme.allowPublicSignup);
  const [traitementLogoPlateforme, setTraitementLogoPlateforme] = useState(false);

  // --- État configuration entreprise active ---
  const inputLogoEntrepriseRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState(company.settings.name);
  const [sector, setSector] = useState<ParametresEntreprise['sector']>(company.settings.sector);
  const [countryPackCode, setCountryPackCode] = useState<CodePackPays>(
    (company.settings.countryPackCode as CodePackPays) || 'INTL_IFRS'
  );
  const [countryCode, setCountryCode] = useState(company.settings.countryCode || 'US');
  const [country, setCountry] = useState(company.settings.country);
  const [city, setCity] = useState(company.settings.city);
  const [address, setAddress] = useState(company.settings.address);
  const initialPhone = decomposerTelephoneInitial(company.settings.phone, 'HT');
  const [phone, setPhone] = useState(initialPhone.digits);
  const [phoneCountry, setPhoneCountry] = useState<CountryCode>(initialPhone.country);
  const [email, setEmail] = useState(company.settings.email);
  const [nif, setNif] = useState(company.settings.nif);
  const [taxIdLabel, setTaxIdLabel] = useState(company.settings.taxIdLabel || p.defautIdFiscal);
  const [indirectTaxLabel, setIndirectTaxLabel] = useState(company.settings.indirectTaxLabel || p.defautTaxe);
  const [taxAuthorityName, setTaxAuthorityName] = useState(company.settings.taxAuthorityName || p.defautAdminFiscale);
  const [accountingStandard, setAccountingStandard] = useState(company.settings.accountingStandard || 'IFRS');
  const [language, setLanguage] = useState<CodeLangue>(company.settings.language || 'fr');
  const [locale, setLocale] = useState(company.settings.locale || 'fr-FR');
  const [timezone, setTimezone] = useState(company.settings.timezone || 'UTC');
  const [dateFormat, setDateFormat] = useState<FormatDatePreference>(company.settings.dateFormat || 'DD/MM/YYYY');
  const [registreCommerce, setRegistreCommerce] = useState(company.settings.registreCommerce);
  const [primaryCurrency, setPrimaryCurrency] = useState<CodeDevise>(company.settings.primaryCurrency);
  const [costingMethod, setCostingMethod] = useState<MethodeValorisationStock>(company.settings.costingMethod);
  const [invoicePrefix, setInvoicePrefix] = useState(company.settings.invoicePrefix);
  const [quotePrefix, setQuotePrefix] = useState(company.settings.quotePrefix);
  const [billPrefix, setBillPrefix] = useState(company.settings.billPrefix);
  const [threshold, setThreshold] = useState(() => {
    const facteur = Math.pow(10, obtenirDecimalesDevise(company.settings.primaryCurrency));
    return String(company.settings.expenseApprovalThresholdCents / facteur);
  });
  const [terms, setTerms] = useState(company.settings.defaultInvoiceTerms);
  const [legalMentions, setLegalMentions] = useState(company.settings.defaultLegalMentions);
  const [traitementLogoEntreprise, setTraitementLogoEntreprise] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<PreferencesNotifications>(() =>
    normaliserPreferencesNotifications(company.settings.notificationPreferences)
  );
  const [notifPrefsSaving, setNotifPrefsSaving] = useState(false);

  useEffect(() => {
    setPlatformName(plateforme.platformName);
    setTagline(plateforme.tagline);
    setDescription(plateforme.description);
    setAccentColor(plateforme.accentColor);
    setSupportEmail(plateforme.supportEmail);
    setSupportPhone(plateforme.supportPhone);
    setCityCountry(plateforme.cityCountry);
    setDefaultCurrency(plateforme.defaultCurrency);
    setCopyrightText(plateforme.copyrightText);
    setLegalNotice(plateforme.legalNotice);
    setMaintenanceNotice(plateforme.maintenanceNotice || '');
    setAllowPublicSignup(plateforme.allowPublicSignup);
  }, [
    plateforme.platformName,
    plateforme.tagline,
    plateforme.description,
    plateforme.accentColor,
    plateforme.supportEmail,
    plateforme.supportPhone,
    plateforme.cityCountry,
    plateforme.defaultCurrency,
    plateforme.copyrightText,
    plateforme.legalNotice,
    plateforme.maintenanceNotice,
    plateforme.allowPublicSignup,
  ]);

  useEffect(() => {
    setName(company.settings.name);
    setSector(company.settings.sector);
    setCountryPackCode((company.settings.countryPackCode as CodePackPays) || 'INTL_IFRS');
    setCountryCode(company.settings.countryCode || 'US');
    setCountry(company.settings.country);
    setCity(company.settings.city);
    setAddress(company.settings.address);
    const resetPhone = decomposerTelephoneInitial(company.settings.phone, 'HT');
    setPhone(resetPhone.digits);
    setPhoneCountry(resetPhone.country);
    setEmail(company.settings.email);
    setNif(company.settings.nif);
    setTaxIdLabel(company.settings.taxIdLabel || p.defautIdFiscal);
    setIndirectTaxLabel(company.settings.indirectTaxLabel || p.defautTaxe);
    setTaxAuthorityName(company.settings.taxAuthorityName || p.defautAdminFiscale);
    setAccountingStandard(company.settings.accountingStandard || 'IFRS');
    setLanguage(company.settings.language || 'fr');
    setLocale(company.settings.locale || 'fr-FR');
    setTimezone(company.settings.timezone || 'UTC');
    setDateFormat(company.settings.dateFormat || 'DD/MM/YYYY');
    setRegistreCommerce(company.settings.registreCommerce);
    setPrimaryCurrency(company.settings.primaryCurrency);
    setCostingMethod(company.settings.costingMethod);
    setInvoicePrefix(company.settings.invoicePrefix);
    setQuotePrefix(company.settings.quotePrefix);
    setBillPrefix(company.settings.billPrefix);
    const facteur = Math.pow(10, obtenirDecimalesDevise(company.settings.primaryCurrency));
    setThreshold(String(company.settings.expenseApprovalThresholdCents / facteur));
    setTerms(company.settings.defaultInvoiceTerms);
    setLegalMentions(company.settings.defaultLegalMentions);
    setNotifPrefs(normaliserPreferencesNotifications(company.settings.notificationPreferences));
  }, [company.settings.id, company.settings.notificationPreferences]);

  const televerserLogoPlateforme = async (fichier: File) => {
    if (!isSuperuser) return;
    setTraitementLogoPlateforme(true);
    try {
      const logoDataUrl = await preparerLogoDataUrl(fichier);
      mettreAJourConfigPlateforme({ logoDataUrl });
    } catch (err) {
      afficherNotification({
        title: p.errLogoPlateformeTitre,
        description: err instanceof Error ? err.message : p.errTraitementLogo,
        variant: 'erreur',
      });
    } finally {
      setTraitementLogoPlateforme(false);
      if (inputLogoPlateformeRef.current) inputLogoPlateformeRef.current.value = '';
    }
  };

  const televerserLogoEntreprise = async (fichier: File) => {
    setTraitementLogoEntreprise(true);
    try {
      const logoDataUrl = await preparerLogoDataUrl(fichier);
      mettreAJourParametresEntreprise({ logoDataUrl });
    } catch (err) {
      afficherNotification({
        title: p.errLogoEntrepriseTitre,
        description: err instanceof Error ? err.message : p.errTraitementLogo,
        variant: 'erreur',
      });
    } finally {
      setTraitementLogoEntreprise(false);
      if (inputLogoEntrepriseRef.current) inputLogoEntrepriseRef.current.value = '';
    }
  };

  const sauvegarderPlateforme = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperuser) return;
    if (!platformName.trim()) {
      afficherNotification({
        title: p.errNomPlateformeTitre,
        description: p.errNomPlateformeDesc,
        variant: 'erreur',
      });
      return;
    }
    mettreAJourConfigPlateforme({
      platformName: platformName.trim(),
      tagline: tagline.trim() || p.sloganDefaut,
      description: description.trim(),
      accentColor,
      supportEmail: supportEmail.trim() || 'elconquistadorbaoulyn@gmail.com',
      supportPhone: supportPhone.trim(),
      cityCountry: cityCountry.trim(),
      defaultCurrency,
      copyrightText: copyrightText.trim() || t(p.copyrightDefaut, { nom: platformName.trim() }),
      legalNotice: legalNotice.trim(),
      maintenanceNotice: maintenanceNotice.trim() || undefined,
      allowPublicSignup,
    });
  };

  const appliquerPackPaysEntreprise = (codePack: CodePackPays) => {
    const pack = obtenirPackPays(codePack);
    setCountryPackCode(pack.code);
    setCountryCode(pack.countryCode);
    setCountry(pack.countryName);
    setLanguage(pack.defaultLanguage);
    setLocale(pack.defaultLocale);
    setTimezone(pack.defaultTimezone);
    setDateFormat(pack.dateFormat);
    setTaxIdLabel(pack.taxIdLabel);
    setIndirectTaxLabel(pack.indirectTaxName);
    setTaxAuthorityName(pack.taxAuthorityName);
    setAccountingStandard(pack.accountingStandard);
  };

  const sauvegarderEntreprise = (e: React.FormEvent) => {
    e.preventDefault();
    const telephone = phone.trim()
      ? normaliserTelephoneE164(phone, phoneCountry)
      : { ok: true as const, e164: '' };
    if (!telephone.ok) return;
    const facteur = Math.pow(10, obtenirDecimalesDevise(primaryCurrency));
    mettreAJourParametresEntreprise({
      name: name.trim(),
      sector,
      countryPackCode,
      countryCode: countryCode.trim().toUpperCase() || 'US',
      country: country.trim(),
      city: city.trim(),
      address: address.trim(),
      phone: telephone.e164,
      email: email.trim(),
      nif: nif.trim(),
      taxIdLabel: taxIdLabel.trim() || p.defautIdFiscal,
      indirectTaxLabel: indirectTaxLabel.trim() || p.defautTaxe,
      taxAuthorityName: taxAuthorityName.trim() || p.defautAdminFiscale,
      accountingStandard: accountingStandard.trim() || 'IFRS',
      language,
      locale: locale.trim() || 'fr-FR',
      timezone: timezone.trim() || 'UTC',
      dateFormat,
      registreCommerce: registreCommerce.trim(),
      primaryCurrency,
      costingMethod,
      invoicePrefix: invoicePrefix.trim() || 'FAC',
      quotePrefix: quotePrefix.trim() || 'DEV',
      billPrefix: billPrefix.trim() || 'ACH',
      expenseApprovalThresholdCents: Math.round((parseFloat(threshold) || 0) * facteur),
      defaultInvoiceTerms: terms,
      defaultLegalMentions: legalMentions,
    });
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={p.titre}
        subtitle={p.sousTitre}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <BoutonSecondaire onClick={() => afficherAccueilPublic(true)}>
              <Globe className="w-4 h-4" /> {p.apercuAccueil}
            </BoutonSecondaire>
            {isSuperuser && (
              <BoutonSecondaire onClick={reinitialiserDonneesDemo}>
                <RotateCcw className="w-4 h-4" /> {p.reinitDemo}
              </BoutonSecondaire>
            )}
          </div>
        }
      />

      <OngletsSegmentes
        activeTab={onglet}
        onChange={(id) => setOnglet(id as 'plateforme' | 'entreprise' | 'systeme')}
        tabs={[
          { id: 'plateforme', label: p.tabPlateforme },
          { id: 'entreprise', label: p.tabEntreprise },
          { id: 'systeme', label: p.tabSysteme },
        ]}
      />

      {onglet === 'plateforme' && (
        <div className="space-y-4">
          {lectureSeulePlateforme && (
            <div
              role="status"
              className="flex items-start gap-3 p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs"
            >
              <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">
                  Paramètres globaux en lecture seule
                </div>
                <p className="mt-0.5 text-amber-800/90 dark:text-amber-200/80 leading-relaxed">
                  L’identité publique, le logo global de la plateforme, le pied de page et les inscriptions publiques sont réservés à l’administrateur de la plateforme. Pour personnaliser votre société, utilisez l’onglet « {p.tabEntreprise} ».
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Colonne gauche : Logo de la plateforme */}
            <Carte
              className="lg:col-span-4"
              title={p.logoPlateformeTitre}
              subtitle={p.logoPlateformeSousTitre}
            >
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-4 rounded-lg border border-slate-200 bg-white flex flex-col items-center justify-center min-h-[104px]">
                    {plateforme.logoDataUrl ? (
                      <img
                        src={plateforme.logoDataUrl}
                        alt={plateforme.platformName}
                        referrerPolicy="no-referrer"
                        className="max-h-14 max-w-full object-contain"
                      />
                    ) : (
                      <span className="text-xs font-display font-bold text-slate-900">{platformName || 'ClairLivre'}</span>
                    )}
                    <span className="mt-2 text-[10px] text-slate-400">{p.fondClair}</span>
                  </div>
                  <div className="p-4 rounded-lg border border-slate-800 bg-slate-950 flex flex-col items-center justify-center min-h-[104px]">
                    {plateforme.logoDataUrl ? (
                      <img
                        src={plateforme.logoDataUrl}
                        alt={plateforme.platformName}
                        referrerPolicy="no-referrer"
                        className="max-h-14 max-w-full object-contain"
                      />
                    ) : (
                      <span className="text-xs font-display font-bold text-slate-100">{platformName || 'ClairLivre'}</span>
                    )}
                    <span className="mt-2 text-[10px] text-slate-500">{p.fondSombre}</span>
                  </div>
                </div>

                <input
                  ref={inputLogoPlateformeRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  disabled={lectureSeulePlateforme}
                  className="hidden"
                  onChange={(e) => {
                    if (lectureSeulePlateforme) return;
                    const fichier = e.target.files?.[0];
                    if (fichier) void televerserLogoPlateforme(fichier);
                  }}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <BoutonPrincipal
                    onClick={() => {
                      if (!lectureSeulePlateforme) inputLogoPlateformeRef.current?.click();
                    }}
                    disabled={traitementLogoPlateforme || lectureSeulePlateforme}
                    className={lectureSeulePlateforme ? 'opacity-50 cursor-not-allowed' : undefined}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {traitementLogoPlateforme
                      ? p.traitement
                      : plateforme.logoDataUrl
                        ? p.remplacerLogo
                        : p.importerLogo}
                  </BoutonPrincipal>
                  {plateforme.logoDataUrl && (
                    <BoutonSecondaire
                      disabled={lectureSeulePlateforme}
                      className={lectureSeulePlateforme ? 'opacity-50 cursor-not-allowed' : undefined}
                      onClick={() => {
                        if (!lectureSeulePlateforme) mettreAJourConfigPlateforme({ logoDataUrl: undefined });
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" /> {p.supprimer}
                    </BoutonSecondaire>
                  )}
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {p.infoFormatLogo}
                  {plateforme.logoDataUrl ? ` · ${estimerTailleDataUrlKo(plateforme.logoDataUrl)} KB` : ''}
                </p>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    <Palette className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{p.couleurAccent}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {couleursMarque.map((c) => {
                      const active = accentColor === c.hex;
                      return (
                        <button
                          key={c.hex}
                          type="button"
                          disabled={lectureSeulePlateforme}
                          onClick={() => {
                            if (!lectureSeulePlateforme) setAccentColor(c.hex);
                          }}
                          className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${lectureSeulePlateforme
                              ? 'opacity-60 cursor-not-allowed bg-slate-100 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                              : active
                                ? 'cursor-pointer border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 text-slate-900 dark:text-slate-100'
                                : 'cursor-pointer border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                        >
                          <span className={`w-3.5 h-3.5 rounded-sm shrink-0 ${c.pastille} flex items-center justify-center`}>
                            {active && <Check className="w-2.5 h-2.5 text-white" />}
                          </span>
                          <span className="truncate">{c.nom}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </Carte>

            {/* Colonne droite : Paramètres globaux plateforme */}
            <Carte
              className="lg:col-span-8"
              title={p.identitePubliqueTitre}
              subtitle={p.identitePubliqueSousTitre}
            >
              <form onSubmit={sauvegarderPlateforme} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="cfg-nom" className="block font-semibold mb-1">
                      {p.nomPlateformeLabel}
                    </label>
                    <input
                      id="cfg-nom"
                      required
                      disabled={lectureSeulePlateforme}
                      readOnly={lectureSeulePlateforme}
                      value={platformName}
                      onChange={(e) => setPlatformName(e.target.value)}
                      placeholder="ClairLivre"
                      className={`w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-slogan" className="block font-semibold mb-1">
                      {p.sloganLabel}
                    </label>
                    <input
                      id="cfg-slogan"
                      disabled={lectureSeulePlateforme}
                      readOnly={lectureSeulePlateforme}
                      value={tagline}
                      onChange={(e) => setTagline(e.target.value)}
                      placeholder={p.sloganDefaut}
                      className={`w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="cfg-desc" className="block font-semibold mb-1">
                    {p.presentationCourteLabel}
                  </label>
                  <textarea
                    id="cfg-desc"
                    rows={2}
                    disabled={lectureSeulePlateforme}
                    readOnly={lectureSeulePlateforme}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className={`w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="cfg-email" className="block font-semibold mb-1">
                      {p.courrielSupportLabel}
                    </label>
                    <input
                      id="cfg-email"
                      type="email"
                      disabled={lectureSeulePlateforme}
                      readOnly={lectureSeulePlateforme}
                      value={supportEmail}
                      onChange={(e) => setSupportEmail(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-tel" className="block font-semibold mb-1">
                      {p.telephoneLabel}
                    </label>
                    <input
                      id="cfg-tel"
                      disabled={lectureSeulePlateforme}
                      readOnly={lectureSeulePlateforme}
                      value={supportPhone}
                      onChange={(e) => setSupportPhone(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-ville" className="block font-semibold mb-1">
                      {p.villePaysLabel}
                    </label>
                    <input
                      id="cfg-ville"
                      disabled={lectureSeulePlateforme}
                      readOnly={lectureSeulePlateforme}
                      value={cityCountry}
                      onChange={(e) => setCityCountry(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-devise" className="block font-semibold mb-1">
                      {p.deviseDefautLabel}
                    </label>
                    <select
                      id="cfg-devise"
                      disabled={lectureSeulePlateforme}
                      value={defaultCurrency}
                      onChange={(e) => setDefaultCurrency(e.target.value as CodeDevise)}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    >
                      {devisesIso.map((d) => (
                        <option key={d.code} value={d.code}>
                          {libelleDeviseSelonLangue(d.code, langue)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="cfg-copy" className="block font-semibold mb-1">
                      {p.copyrightLabel}
                    </label>
                    <input
                      id="cfg-copy"
                      disabled={lectureSeulePlateforme}
                      readOnly={lectureSeulePlateforme}
                      value={copyrightText}
                      onChange={(e) => setCopyrightText(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-legal" className="block font-semibold mb-1">
                      {p.mentionConformiteLabel}
                    </label>
                    <input
                      id="cfg-legal"
                      disabled={lectureSeulePlateforme}
                      readOnly={lectureSeulePlateforme}
                      value={legalNotice}
                      onChange={(e) => setLegalNotice(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="cfg-annonce" className="block font-semibold mb-1">
                    {p.messageInfoPublicLabel}
                  </label>
                  <input
                    id="cfg-annonce"
                    disabled={lectureSeulePlateforme}
                    readOnly={lectureSeulePlateforme}
                    value={maintenanceNotice}
                    onChange={(e) => setMaintenanceNotice(e.target.value)}
                    placeholder={p.messageInfoPublicPlaceholder}
                    className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${classeChampPlateforme}`}
                  />
                </div>

                <label
                  className={`flex items-center gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800 ${lectureSeulePlateforme ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                    }`}
                >
                  <input
                    type="checkbox"
                    disabled={lectureSeulePlateforme}
                    checked={allowPublicSignup}
                    onChange={(e) => setAllowPublicSignup(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed"
                  />
                  <span>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {p.autoriserInscriptionTitre}
                    </strong>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {p.autoriserInscriptionDesc}
                    </span>
                  </span>
                </label>

                <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                  <BoutonSecondaire
                    disabled={lectureSeulePlateforme}
                    className={lectureSeulePlateforme ? 'opacity-50 cursor-not-allowed' : undefined}
                    onClick={() => {
                      if (!lectureSeulePlateforme) reinitialiserConfigPlateforme();
                    }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> {p.retablirDefaut}
                  </BoutonSecondaire>
                  <BoutonPrincipal
                    type="submit"
                    disabled={lectureSeulePlateforme}
                    className={lectureSeulePlateforme ? 'opacity-50 cursor-not-allowed' : undefined}
                  >
                    {p.enregistrerPlateforme}
                  </BoutonPrincipal>
                </div>
              </form>
            </Carte>
          </div>
        </div>
      )}

      {onglet === 'entreprise' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Colonne gauche : Logo société pour PDF & sélecteur */}
          <Carte
            className="lg:col-span-4"
            title={p.logoDossierTitre}
            subtitle={p.logoDossierSousTitre}
          >
            <div className="space-y-4">
              <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center min-h-[120px]">
                {company.settings.logoDataUrl ? (
                  <img
                    src={company.settings.logoDataUrl}
                    alt={company.settings.name}
                    referrerPolicy="no-referrer"
                    className="max-h-20 max-w-full object-contain"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-slate-400">
                    <Building2 className="w-8 h-8" />
                    <span className="text-xs">{p.aucunLogo}</span>
                  </div>
                )}
              </div>

              <input
                ref={inputLogoEntrepriseRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => {
                  const fichier = e.target.files?.[0];
                  if (fichier) void televerserLogoEntreprise(fichier);
                }}
              />

              <div className="flex flex-wrap items-center gap-2">
                <BoutonPrincipal
                  onClick={() => inputLogoEntrepriseRef.current?.click()}
                  disabled={traitementLogoEntreprise}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {traitementLogoEntreprise
                    ? p.traitement
                    : company.settings.logoDataUrl
                      ? p.changerLogo
                      : p.ajouterLogo}
                </BoutonPrincipal>
                {company.settings.logoDataUrl && (
                  <BoutonSecondaire onClick={() => mettreAJourParametresEntreprise({ logoDataUrl: undefined })}>
                    <Trash2 className="w-3.5 h-3.5" /> {p.retirer}
                  </BoutonSecondaire>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex justify-between">
                  <span>{p.exerciceActif}</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {company.settings.fiscalYearLabel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{p.ecrituresScellees}</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                    {company.journalEntries.length}
                  </span>
                </div>
                {company.subscription && (
                  <div className="flex justify-between items-center pt-1.5 border-t border-slate-100 dark:border-slate-800/80">
                    <span>{p.forfaitActif}</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {company.subscription.planNameSnapshot}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-2">
                <BoutonSecondaire
                  className="w-full"
                  onClick={() => definirRoute('abonnement')}
                >
                  <CreditCard className="w-3.5 h-3.5" /> {p.gererForfaitAbonnement}
                </BoutonSecondaire>
              </div>
            </div>
          </Carte>

          <Carte
            className="lg:col-span-8"
            title={p.identiteLegaleTitre}
            subtitle={t(p.dossierActifLabel, { nom: company.settings.name })}
          >
            <form onSubmit={sauvegarderEntreprise} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{p.raisonSocialeLabel}</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.secteurLabel}</label>
                  <select
                    value={sector}
                    onChange={(e) => setSector(e.target.value as ParametresEntreprise['sector'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="commerce">{p.secteurCommerce}</option>
                    <option value="services">{p.secteurServices}</option>
                    <option value="ong">{p.secteurOng}</option>
                    <option value="ecole">{p.secteurEcole}</option>
                    <option value="construction">{p.secteurConstruction}</option>
                    <option value="restaurant">{p.secteurRestaurant}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{taxIdLabel || p.identifiantFiscalFallback}</label>
                  <input
                    value={nif}
                    onChange={(e) => setNif(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.registreCommerceLabel}</label>
                  <input
                    value={registreCommerce}
                    onChange={(e) => setRegistreCommerce(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.courrielEntrepriseLabel}</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <ChampTelephoneInternational
                    id="parametres-telephone-entreprise"
                    label={p.telephoneLabel}
                    countryCode={phoneCountry}
                    value={phone}
                    onChangeCountry={setPhoneCountry}
                    onChangeValue={setPhone}
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.villeLabel}</label>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.paysLabel}</label>
                  <input
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  {p.regionalisationTitre}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">{p.profilPaysLabel}</label>
                    <select
                      value={countryPackCode}
                      onChange={(e) => appliquerPackPaysEntreprise(e.target.value as CodePackPays)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {packsPays.map((pack) => (
                        <option key={pack.code} value={pack.code}>
                          {pack.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{p.langueDossierLabel}</label>
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value as CodeLangue)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {LANGUES_SUPPORTEES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{p.formatDateLabel}</label>
                    <select
                      value={dateFormat}
                      onChange={(e) => setDateFormat(e.target.value as FormatDatePreference)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="DD/MM/YYYY">{p.formatDateDDMMYYYY}</option>
                      <option value="MM/DD/YYYY">{p.formatDateMMDDYYYY}</option>
                      <option value="YYYY-MM-DD">{p.formatDateYYYYMMDD}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{p.fuseauHoraireLabel}</label>
                    <select
                      value={FUSEAUX_HORAIRES_COURANTS.includes(timezone) ? timezone : 'UTC'}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {FUSEAUX_HORAIRES_COURANTS.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{p.localeNumeriqueLabel}</label>
                    <input
                      value={locale}
                      onChange={(e) => setLocale(e.target.value)}
                      placeholder="fr-FR, en-US, fr-HT…"
                      className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{p.libelleTaxeIndirecteLabel}</label>
                    <input
                      value={indirectTaxLabel}
                      onChange={(e) => setIndirectTaxLabel(e.target.value)}
                      placeholder={p.libelleTaxeIndirectePlaceholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{p.autoriteFiscaleLabel}</label>
                    <input
                      value={taxAuthorityName}
                      onChange={(e) => setTaxAuthorityName(e.target.value)}
                      placeholder={p.autoriteFiscalePlaceholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">{p.adresseCompleteLabel}</label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{p.deviseBaseLabel}</label>
                  <select
                    value={primaryCurrency}
                    onChange={(e) => setPrimaryCurrency(e.target.value as CodeDevise)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {devisesIso.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.stocksLabel}</label>
                  <select
                    value={costingMethod}
                    onChange={(e) => setCostingMethod(e.target.value as MethodeValorisationStock)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="CMUP">CMUP</option>
                    <option value="FIFO">FIFO</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.prefixeFactLabel}</label>
                  <input
                    value={invoicePrefix}
                    onChange={(e) => setInvoicePrefix(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.prefixeDevisLabel}</label>
                  <input
                    value={quotePrefix}
                    onChange={(e) => setQuotePrefix(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.seuilApprobLabel}</label>
                  <input
                    type="number"
                    value={threshold}
                    onChange={(e) => setThreshold(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{p.conditionsPaiementLabel}</label>
                  <textarea
                    rows={2}
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.mentionsLegalesLabel}</label>
                  <textarea
                    rows={2}
                    value={legalMentions}
                    onChange={(e) => setLegalMentions(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <BoutonPrincipal type="submit">{p.enregistrerEntreprise}</BoutonPrincipal>
              </div>
            </form>
          </Carte>
        </div>
      )}

      {onglet === 'systeme' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Carte
            className="lg:col-span-6"
            title={p.apparenceTitre}
            subtitle={p.apparenceSousTitre}
          >
            <div className="flex items-center justify-between gap-4 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {t(p.themeActuel, { theme: workspace.darkMode ? p.modeSombre : p.modeClair })}
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  {p.preferenceInterface}
                </div>
              </div>
              <BoutonSecondaire onClick={basculerModeSombre}>
                {workspace.darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {workspace.darkMode ? p.passerModeClair : p.passerModeSombre}
              </BoutonSecondaire>
            </div>
          </Carte>

          <Carte
            className="lg:col-span-6"
            title={p.persistanceApiTitre}
            subtitle={p.persistanceApiSousTitre}
          >
            <div className="space-y-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">{p.volumeInstantaneApi}</span>
                <span className="font-mono tabular-nums font-semibold">
                  {Math.round(quotaInfo.usedBytes / 1024)} KB ({quotaInfo.percentUsed} %)
                </span>
              </div>
              <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{ width: `${Math.max(2, quotaInfo.percentUsed)}%` }}
                />
              </div>
              <div className="pt-2 flex flex-wrap gap-2">
                <BoutonSecondaire onClick={() => definirRoute('utilisateurs')}>
                  <ShieldCheck className="w-3.5 h-3.5" /> {p.exporterRestaurerJson}
                </BoutonSecondaire>
                {isSuperuser && (
                  <BoutonSecondaire onClick={reinitialiserDonneesDemo}>
                    <RotateCcw className="w-3.5 h-3.5" /> {p.reinitDemo}
                  </BoutonSecondaire>
                )}
              </div>
            </div>
          </Carte>

          <Carte
            className="lg:col-span-12"
            title={p.notifsOpTitre}
            subtitle={p.notifsOpSousTitre}
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {(
                  [
                    { key: 'stockAlerts', titre: p.notifStockTitre, desc: p.notifStockDesc },
                    { key: 'cashDiscrepancyAlerts', titre: p.notifCashTitre, desc: p.notifCashDesc },
                    { key: 'purchasingAlerts', titre: p.notifAchatsTitre, desc: p.notifAchatsDesc },
                    { key: 'overdueAlerts', titre: p.notifFacturesTitre, desc: p.notifFacturesDesc },
                    { key: 'bankAlerts', titre: p.notifBanqueTitre, desc: p.notifBanqueDesc },
                    { key: 'hrTaxAlerts', titre: p.notifRhTaxesTitre, desc: p.notifRhTaxesDesc },
                  ] as Array<{ key: keyof PreferencesNotifications; titre: string; desc: string }>
                ).map((item) => (
                  <label
                    key={item.key}
                    className={`flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 ${peutConfigurerNotifs ? 'cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/60' : 'opacity-70 cursor-not-allowed'
                      }`}
                  >
                    <input
                      type="checkbox"
                      checked={notifPrefs[item.key]}
                      disabled={!peutConfigurerNotifs}
                      onChange={(e) =>
                        setNotifPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                      className="mt-0.5 rounded border-slate-300 text-emerald-600"
                    />
                    <div className="space-y-0.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Bell className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        {item.titre}
                      </div>
                      <p className="text-slate-500 dark:text-slate-400 leading-relaxed">{item.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
              {peutConfigurerNotifs && (
                <div className="flex justify-end">
                  <BoutonPrincipal
                    type="button"
                    disabled={notifPrefsSaving}
                    onClick={async () => {
                      setNotifPrefsSaving(true);
                      try {
                        await enregistrerPreferencesOperationnelles({
                          notificationPreferences: notifPrefs,
                        });
                      } finally {
                        setNotifPrefsSaving(false);
                      }
                    }}
                  >
                    <Check className="w-3.5 h-3.5" />
                    {p.enregistrerNotifsOp}
                  </BoutonPrincipal>
                </div>
              )}
            </div>
          </Carte>
        </div>
      )}
    </div>
  );
}
