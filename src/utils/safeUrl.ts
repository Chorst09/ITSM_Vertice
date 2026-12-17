const SAFE_RASTER_DATA_URI_RE =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i;

const SAFE_SVG_DATA_URI_RE =
  /^data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)$/i;

function decodeBase64Utf8(b64: string): string | null {
  try {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
    return null;
  } catch {
    return null;
  }
}

export function stripDangerousSvgContent(svgText: string): string {
  return svgText
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/vbscript:/gi, '');
}

function hasDangerousSvgMarkup(svgText: string): boolean {
  return (
    /<script[\s>]/i.test(svgText) ||
    /<foreignObject[\s>]/i.test(svgText) ||
    /<iframe[\s>]/i.test(svgText) ||
    /\son[a-z]+\s*=/i.test(svgText) ||
    /javascript:/i.test(svgText) ||
    /vbscript:/i.test(svgText)
  );
}

/**
 * Valida URL ou Data URI de imagem para atributos <img src>,
 * bloqueando esquemas inseguros (javascript:, data:text/html, SVG com script).
 */
export function sanitizeSafeImageSrc(
  raw: string | undefined | null
): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500_000) return undefined;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    if (/[\r\n\0]/.test(trimmed)) return undefined;
    return trimmed;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  if (SAFE_RASTER_DATA_URI_RE.test(trimmed)) {
    return trimmed;
  }

  const svgMatch = trimmed.match(SAFE_SVG_DATA_URI_RE);
  if (svgMatch) {
    const decoded = decodeBase64Utf8(svgMatch[1]);
    if (!decoded || !decoded.toLowerCase().includes('<svg')) {
      return undefined;
    }
    if (hasDangerousSvgMarkup(decoded)) {
      return undefined;
    }
    return trimmed;
  }

  return undefined;
}
