// ============================================================================
// SÉCURITÉ URL & PROTECTION SSRF — INTÉGRATIONS ET WEBHOOKS EXTERNES
// ============================================================================

export function estIpv4PriveeOuReservee(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // Multicast & réservé (224.0.0.0+)
  return false;
}

export function estIpv6PriveeOuReservee(ipRaw: string): boolean {
  const ip = ipRaw.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase().trim();
  if (!ip) return true;
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    const v4 = ip.slice('::ffff:'.length);
    if (v4.includes('.')) return estIpv4PriveeOuReservee(v4);
    const hexParts = v4.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const reconstructed = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return estIpv4PriveeOuReservee(reconstructed);
      }
    }
    return true;
  }
  const premierBloc = ip.split(':')[0];
  const val = parseInt(premierBloc || '0', 16);
  if (Number.isNaN(val)) return true;
  // fc00::/7 (Unique Local Addresses)
  if ((val & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local)
  if ((val & 0xffc0) === 0xfe80) return true;
  // ff00::/8 (Multicast)
  if ((val & 0xff00) === 0xff00) return true;
  return false;
}

export function estIpPubliqueRoutable(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) {
    return !estIpv4PriveeOuReservee(clean);
  }
  if (clean.includes(':')) {
    return !estIpv6PriveeOuReservee(clean);
  }
  return false;
}

export function validerUrlIntegrationExterne(
  urlBrute: string
): { ok: true; url: URL } | { ok: false; error: string } {
  const brut = String(urlBrute || '').trim();
  if (!brut) {
    return { ok: false, error: "Veuillez saisir une URL d'API ou de webhook (https://...)." };
  }
  let parsed: URL;
  try {
    parsed = new URL(brut);
  } catch {
    return { ok: false, error: "L'URL saisie est invalide." };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Seuls les protocoles HTTPS ou HTTP sont autorisés.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "L'URL ne doit pas contenir d'identifiants intégrés." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return {
      ok: false,
      error: 'Les adresses locales, internes ou métadonnées cloud sont interdites pour des raisons de sécurité.',
    };
  }

  // Si URL hostname est une IP littérale (v4 ou v6 entre crochets)
  const hostSansCrochets = host.replace(/^\[|\]$/g, '');
  if (/^\d+$/.test(hostSansCrochets) || /^0x[0-9a-f]+$/i.test(hostSansCrochets)) {
    return {
      ok: false,
      error: "Les adresses IP numériques ou hexadécimales directes ne sont pas autorisées.",
    };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostSansCrochets)) {
    if (estIpv4PriveeOuReservee(hostSansCrochets)) {
      return {
        ok: false,
        error: 'Les adresses IP privées, loopback ou réservées sont interdites.',
      };
    }
  } else if (hostSansCrochets.includes(':')) {
    if (estIpv6PriveeOuReservee(hostSansCrochets)) {
      return {
        ok: false,
        error: 'Les adresses IPv6 privées ou locales sont interdites.',
      };
    }
  }

  return { ok: true, url: parsed };
}
