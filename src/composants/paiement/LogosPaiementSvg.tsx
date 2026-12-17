// ============================================================================
// LOGOS VECTORIELS INLINE DES MOYENS DE PAIEMENT — CLAIRLIVRE
// Rendu net light/dark sans dépendance externe ni 404 statique.
// ============================================================================

import React from 'react';
import type { CodeMoyenPaiement, MarquePaiementEnLigne } from '../../services/moyensPaiement';

interface LogoSvgProps {
  className?: string;
}

export function LogoVisaSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 64 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Visa"
      role="img"
    >
      <rect width="64" height="20" rx="3" fill="#FFFFFF" />
      <path
        d="M25.6 15.6H22.2L24.3 4.4H27.7L25.6 15.6ZM40.3 4.7C39.6 4.4 38.6 4.1 37.3 4.1C34 4.1 31.7 5.7 31.7 8C31.7 9.7 33.4 10.6 34.7 11.2C36 11.8 36.4 12.2 36.4 12.7C36.4 13.5 35.3 13.9 34.3 13.9C32.9 13.9 32.1 13.7 30.9 13.2L30.4 13L29.9 15.9C30.8 16.3 32.4 16.6 34.1 16.6C37.6 16.6 39.9 15 39.9 12.5C39.9 11.1 39 10.1 36.9 9.2C35.7 8.6 35 8.2 35 7.6C35 7 35.7 6.5 37.1 6.5C38.3 6.5 39.1 6.7 39.8 7L40.1 7.1L40.3 4.7ZM48.9 4.4H46.3C45.5 4.4 44.9 4.6 44.5 5.4L39.6 15.6H43.1C43.1 15.6 43.7 14.1 43.8 13.8H48.1C48.2 14.2 48.5 15.6 48.5 15.6H51.6L48.9 4.4ZM44.8 11.4C45.1 10.7 46.1 8.1 46.1 8.1C46.1 8.1 46.4 7.4 46.5 7L46.7 8C46.7 8 47.4 10.8 47.5 11.4H44.8ZM19.5 4.4L16.2 12L15.8 10.2C15.2 8.4 13.3 6.4 11.2 5.4L14.2 15.6H17.7L23 4.4H19.5Z"
        fill="#1434CB"
      />
      <path
        d="M13.2 4.4H7.8L7.7 4.7C11.9 5.7 14.7 8 15.8 10.9L14.6 5.4C14.4 4.7 13.9 4.4 13.2 4.4Z"
        fill="#F9A51A"
      />
    </svg>
  );
}

export function LogoMastercardSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 48 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Mastercard"
      role="img"
    >
      <circle cx="17.5" cy="15" r="10.5" fill="#EB001B" />
      <circle cx="30.5" cy="15" r="10.5" fill="#F79E1B" />
      <path
        d="M24 6.72A10.48 10.48 0 0 1 28 15a10.48 10.48 0 0 1-4 8.28A10.48 10.48 0 0 1 20 15a10.48 10.48 0 0 1 4-8.28Z"
        fill="#FF5F00"
      />
    </svg>
  );
}

export function LogoAmexSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 48 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="American Express"
      role="img"
    >
      <rect width="48" height="30" rx="4" fill="#006FCF" />
      <text
        x="24"
        y="18.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="9.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.5"
      >
        AMEX
      </text>
    </svg>
  );
}

export function LogoPayPalSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 64 22"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="PayPal"
      role="img"
    >
      <text
        x="2"
        y="16.5"
        fill="#003087"
        fontSize="14.5"
        fontWeight="800"
        fontStyle="italic"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        Pay
      </text>
      <text
        x="29"
        y="16.5"
        fill="#0079C1"
        fontSize="14.5"
        fontWeight="800"
        fontStyle="italic"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        Pal
      </text>
    </svg>
  );
}

export function LogoApplePaySvg({ className = 'h-5 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 58 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Apple Pay"
      role="img"
    >
      <rect
        x="0.75"
        y="0.75"
        width="56.5"
        height="22.5"
        rx="4"
        fill="#FFFFFF"
        stroke="#CBD5E1"
        strokeWidth="1.2"
      />
      <path
        d="M15.8 11.4c0-1.5 1.2-2.2 1.3-2.3-.7-1-1.8-1.2-2.2-1.2-.9-.1-1.8.6-2.3.6-.5 0-1.2-.5-2-.5-1 0-1.9.6-2.5 1.5-1.1 1.9-.3 4.6.8 6.1.5.7 1.1 1.6 1.9 1.5.8 0 1.1-.5 2-.5.9 0 1.2.5 2 .5.8 0 1.4-.7 1.9-1.5.6-.9.8-1.7.9-1.8-.1 0-1.8-.7-1.8-2.4ZM14.3 6.8c.4-.5.7-1.2.6-1.9-.6 0-1.4.4-1.8.9-.4.4-.7 1.2-.6 1.9.7 0 1.4-.4 1.8-.9Z"
        fill="#0F172A"
      />
      <text
        x="22"
        y="16.2"
        fill="#0F172A"
        fontSize="11.5"
        fontWeight="600"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        Pay
      </text>
    </svg>
  );
}

export function LogoGooglePaySvg({ className = 'h-5 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 60 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Google Pay"
      role="img"
    >
      <rect
        x="0.75"
        y="0.75"
        width="58.5"
        height="22.5"
        rx="4"
        fill="#FFFFFF"
        stroke="#CBD5E1"
        strokeWidth="1.2"
      />
      <text
        x="11"
        y="16.2"
        fill="#4285F4"
        fontSize="11.5"
        fontWeight="700"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        G
      </text>
      <text
        x="22"
        y="16.2"
        fill="#3C4043"
        fontSize="11"
        fontWeight="600"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        Pay
      </text>
    </svg>
  );
}

export function LogoMoncashSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 92 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="MonCash"
      role="img"
    >
      <rect x="0.5" y="2" width="20" height="20" rx="5" fill="#E11D2E" />
      <path
        d="M5.5 15.5V8.8l3.2 4.1 3.2-4.1v6.7"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16.2" cy="7.5" r="1.4" fill="#FFFFFF" />
      <text
        x="25"
        y="16.2"
        fill="#111827"
        fontSize="12.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="-0.3"
      >
        Mon
      </text>
      <text
        x="52.5"
        y="16.2"
        fill="#E11D2E"
        fontSize="12.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="-0.3"
      >
        Cash
      </text>
    </svg>
  );
}

export function LogoNatcashSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 92 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="NatCash"
      role="img"
    >
      <rect x="0.5" y="2" width="20" height="20" rx="5" fill="#0066B3" />
      <path
        d="M6 15.5V8.5l6.5 7V8.5"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15.2 7.2c1.2 1 1.8 2.4 1.8 4.8"
        stroke="#F97316"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <text
        x="25"
        y="16.2"
        fill="#0066B3"
        fontSize="12.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="-0.3"
      >
        Nat
      </text>
      <text
        x="47.5"
        y="16.2"
        fill="#F97316"
        fontSize="12.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="-0.3"
      >
        Cash
      </text>
    </svg>
  );
}

export function LogoSogebankSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 102 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Sogebank"
      role="img"
    >
      <rect x="0.5" y="2" width="20" height="20" rx="3" fill="#004B87" />
      <rect x="4" y="5.5" width="13" height="13" rx="1.5" stroke="#FFFFFF" strokeWidth="1.5" />
      <path d="M4.5 12h12" stroke="#FFFFFF" strokeWidth="1.5" />
      <path d="M10.5 6v12" stroke="#93C5FD" strokeWidth="1.2" />
      <text
        x="25"
        y="16"
        fill="#004B87"
        fontSize="11.2"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.3"
      >
        SOGEBANK
      </text>
    </svg>
  );
}

export function LogoUnibankSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 96 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Unibank"
      role="img"
    >
      <rect x="0.5" y="2" width="20" height="20" rx="3" fill="#0053A0" />
      <path
        d="M6.2 7.5v5.3a4.3 4.3 0 0 0 8.6 0V7.5"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path d="M5 17.5h11" stroke="#CA8A4B" strokeWidth="1.8" strokeLinecap="round" />
      <text
        x="25"
        y="16"
        fill="#0053A0"
        fontSize="11.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.3"
      >
        UNIBANK
      </text>
    </svg>
  );
}

export function LogoZelleSvg({ className = 'h-4 w-auto' }: LogoSvgProps) {
  return (
    <svg
      viewBox="0 0 68 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Zelle"
      role="img"
    >
      <rect x="0.5" y="2" width="20" height="20" rx="5" fill="#6D1ED4" />
      <path d="M10.5 5.2v2.2M10.5 16.6v2.2" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
      <path
        d="M6.8 8h7.4l-7.4 8h7.4"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text
        x="25"
        y="16.4"
        fill="#6D1ED4"
        fontSize="13.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="-0.2"
      >
        zelle
      </text>
    </svg>
  );
}

export function LogoMarqueEnLigneSvg({
  brand,
  className = 'h-4 w-auto',
}: {
  brand: MarquePaiementEnLigne;
  className?: string;
}) {
  switch (brand) {
    case 'visa':
      return <LogoVisaSvg className={className} />;
    case 'mastercard':
      return <LogoMastercardSvg className={className} />;
    case 'amex':
      return <LogoAmexSvg className={className} />;
    case 'apple_pay':
      return <LogoApplePaySvg className={className} />;
    case 'google_pay':
      return <LogoGooglePaySvg className={className} />;
    case 'paypal':
      return <LogoPayPalSvg className={className} />;
  }
}

export function WordmarkMoyenPaiementSvg({
  code,
  className = 'h-4 w-auto',
}: {
  code: CodeMoyenPaiement;
  className?: string;
}) {
  switch (code) {
    case 'carte_en_ligne':
      return (
        <span className="inline-flex items-center gap-1">
          <LogoVisaSvg className="h-3.5 w-auto" />
          <LogoMastercardSvg className="h-3.5 w-auto" />
          <LogoAmexSvg className="h-3.5 w-auto" />
        </span>
      );
    case 'paypal':
      return <LogoPayPalSvg className={className} />;
    case 'moncash':
      return <LogoMoncashSvg className={className} />;
    case 'natcash_agent':
      return <LogoNatcashSvg className={className} />;
    case 'sogebank_gds':
    case 'sogebank_usd':
      return <LogoSogebankSvg className={className} />;
    case 'unibank_usd':
    case 'unibank_gds':
      return <LogoUnibankSvg className={className} />;
    case 'zelle_usd':
      return <LogoZelleSvg className={className} />;
  }
}

export function IconeCarreeMoyenSvg({
  code,
  className = 'w-5 h-5',
}: {
  code: CodeMoyenPaiement;
  className?: string;
}) {
  switch (code) {
    case 'carte_en_ligne':
      return <LogoVisaSvg className={className} />;
    case 'paypal':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="PayPal" role="img">
          <rect width="24" height="24" rx="5" fill="#003087" />
          <text
            x="12"
            y="16.5"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="12"
            fontWeight="900"
            fontStyle="italic"
            fontFamily="system-ui, sans-serif"
          >
            P
          </text>
        </svg>
      );
    case 'moncash':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="MonCash" role="img">
          <rect width="24" height="24" rx="6" fill="#E11D2E" />
          <path
            d="M6.5 16V8.5l3.7 4.6 3.8-4.6V16"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="18" cy="7.5" r="1.6" fill="#FFFFFF" />
        </svg>
      );
    case 'natcash_agent':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="NatCash" role="img">
          <rect width="24" height="24" rx="6" fill="#0066B3" />
          <path
            d="M6.8 16V8l7.2 8V8"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M17.2 7c1.3 1.1 1.9 2.6 1.9 5.2"
            stroke="#F97316"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'sogebank_gds':
    case 'sogebank_usd':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="Sogebank" role="img">
          <rect width="24" height="24" rx="5" fill="#004B87" />
          <rect x="5" y="5" width="14" height="14" rx="2" stroke="#FFFFFF" strokeWidth="1.7" />
          <path d="M5.5 12h13" stroke="#FFFFFF" strokeWidth="1.6" />
          <path d="M12 5.5v13" stroke="#93C5FD" strokeWidth="1.3" />
        </svg>
      );
    case 'unibank_usd':
    case 'unibank_gds':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="Unibank" role="img">
          <rect width="24" height="24" rx="5" fill="#0053A0" />
          <path
            d="M7.2 7.2v6a4.8 4.8 0 0 0 9.6 0v-6"
            stroke="#FFFFFF"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path d="M6 18.2h12" stroke="#CA8A4B" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'zelle_usd':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="Zelle" role="img">
          <rect width="24" height="24" rx="6" fill="#6D1ED4" />
          <path
            d="M12 4.8v2.4M12 16.8v2.4"
            stroke="#FFFFFF"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M7.8 8h8.4l-8.4 8h8.4"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}
