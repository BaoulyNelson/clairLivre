// ============================================================================
// OPTIMISATION CÔTÉ NAVIGATEUR DES PHOTOS DE PROFIL — CLAIRLIVRE
// Recadre au carré (256x256) et compresse en JPEG pour préserver le quota local.
// ============================================================================

const TAILLE_CIBLE_PX = 256;
const TAILLE_MAX_FICHIER_OCTETS = 10 * 1024 * 1024; // 10 Mo avant compression

export async function preparerPhotoProfilDataUrl(fichier: File): Promise<string> {
  if (!fichier.type.startsWith('image/')) {
    throw new Error('Veuillez sélectionner un fichier image valide (JPG, PNG ou WebP).');
  }
  if (fichier.size > TAILLE_MAX_FICHIER_OCTETS) {
    throw new Error('Le fichier sélectionné dépasse 10 Mo.');
  }

  const urlObjet = URL.createObjectURL(fichier);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Impossible de lire l'image sélectionnée."));
      img.src = urlObjet;
    });

    const coteSource = Math.min(image.naturalWidth || image.width, image.naturalHeight || image.height);
    if (coteSource <= 0) {
      throw new Error("Dimensions d'image invalides.");
    }
    const sx = Math.floor(((image.naturalWidth || image.width) - coteSource) / 2);
    const sy = Math.floor(((image.naturalHeight || image.height) - coteSource) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = TAILLE_CIBLE_PX;
    canvas.height = TAILLE_CIBLE_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexte graphique indisponible dans le navigateur.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, TAILLE_CIBLE_PX, TAILLE_CIBLE_PX);
    ctx.drawImage(image, sx, sy, coteSource, coteSource, 0, 0, TAILLE_CIBLE_PX, TAILLE_CIBLE_PX);

    return canvas.toDataURL('image/jpeg', 0.84);
  } finally {
    URL.revokeObjectURL(urlObjet);
  }
}

export async function preparerLogoDataUrl(fichier: File): Promise<string> {
  if (!fichier.type.startsWith('image/')) {
    throw new Error('Veuillez sélectionner une image valide (PNG, JPG, WebP ou SVG).');
  }
  if (fichier.size > TAILLE_MAX_FICHIER_OCTETS) {
    throw new Error('Le fichier sélectionné dépasse 10 Mo.');
  }

  const urlObjet = URL.createObjectURL(fichier);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Impossible de lire le logo sélectionné."));
      img.src = urlObjet;
    });

    const largeurSrc = image.naturalWidth || image.width || 256;
    const hauteurSrc = image.naturalHeight || image.height || 256;
    if (largeurSrc <= 0 || hauteurSrc <= 0) {
      throw new Error("Dimensions d'image invalides.");
    }

    const maxLargeur = 360;
    const maxHauteur = 160;
    const ratio = Math.min(maxLargeur / largeurSrc, maxHauteur / hauteurSrc, 1);
    const largeurCible = Math.max(1, Math.round(largeurSrc * ratio));
    const hauteurCible = Math.max(1, Math.round(hauteurSrc * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = largeurCible;
    canvas.height = hauteurCible;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexte graphique indisponible dans le navigateur.');
    }

    ctx.clearRect(0, 0, largeurCible, hauteurCible);
    ctx.drawImage(image, 0, 0, largeurCible, hauteurCible);

    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(urlObjet);
  }
}

export function estimerTailleDataUrlKo(dataUrl?: string): number {
  if (!dataUrl) return 0;
  const base64 = dataUrl.split(',')[1] || dataUrl;
  return Math.max(1, Math.round((base64.length * 3) / 4 / 1024));
}
