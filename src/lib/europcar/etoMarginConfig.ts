/**
 * etoMarginConfig
 *
 * Módulo compartilhado (puro, sem Prisma) para resolução de margens ETO em 3 níveis:
 *   1. GLOBAL ("Mundo / Franquias") — chaves `eto_margin_percent` / `eto_zero_excess_margin_percent`
 *   2. CORPORATE ("Corporativos") — chaves `eto_margin_percent_CORPORATE` / `eto_zero_excess_margin_percent_CORPORATE`
 *   3. País corporativo individual (opcional) — chaves `eto_margin_percent_<ISO>` / `eto_zero_excess_margin_percent_<ISO>`
 *
 * Os 9 países corporativos Europcar são: PT, IT, ES, FR, GB (Inglaterra / Reino Unido), IE, BE, AU, DE.
 * Demais países (franqueados) utilizam sempre GLOBAL ("Mundo / Franquias").
 */

export const MARGIN_KEY = 'eto_margin_percent';
export const ZERO_MARGIN_KEY = 'eto_zero_excess_margin_percent';
export const CORPORATE_SCOPE = 'CORPORATE';

export interface CorporateCountryDef {
  code: CorporateCountryCode;
  name: string;
  flag: string;
}

export const CORPORATE_COUNTRIES = [
  { code: 'PT', name: 'Portugal', flag: '🇵🇹' },
  { code: 'IT', name: 'Itália', flag: '🇮🇹' },
  { code: 'ES', name: 'Espanha', flag: '🇪🇸' },
  { code: 'FR', name: 'França', flag: '🇫🇷' },
  { code: 'GB', name: 'Inglaterra (Reino Unido)', flag: '🇬🇧' },
  { code: 'IE', name: 'Irlanda', flag: '🇮🇪' },
  { code: 'BE', name: 'Bélgica', flag: '🇧🇪' },
  { code: 'AU', name: 'Austrália', flag: '🇦🇺' },
  { code: 'DE', name: 'Alemanha', flag: '🇩🇪' },
] as const;

export type CorporateCountryCode = (typeof CORPORATE_COUNTRIES)[number]['code'];
export type MarginScope = 'GLOBAL' | typeof CORPORATE_SCOPE | CorporateCountryCode;

export const CORPORATE_COUNTRY_CODES: CorporateCountryCode[] = CORPORATE_COUNTRIES.map((c) => c.code);
export const CORPORATE_COUNTRY_SET: Set<string> = new Set(CORPORATE_COUNTRY_CODES);

export const ALL_MARGIN_CONTENT_BLOCK_KEYS: string[] = [
  MARGIN_KEY,
  ZERO_MARGIN_KEY,
  `${MARGIN_KEY}_${CORPORATE_SCOPE}`,
  `${ZERO_MARGIN_KEY}_${CORPORATE_SCOPE}`,
  ...CORPORATE_COUNTRY_CODES.flatMap((c) => [`${MARGIN_KEY}_${c}`, `${ZERO_MARGIN_KEY}_${c}`]),
];

const COUNTRY_ALIASES: Record<string, string> = {
  // Escopos
  GLOBAL: 'GLOBAL',
  MUNDO: 'GLOBAL',
  FRANQUIA: 'GLOBAL',
  FRANQUIAS: 'GLOBAL',
  CORPORATE: CORPORATE_SCOPE,
  CORPORATIVO: CORPORATE_SCOPE,
  CORPORATIVOS: CORPORATE_SCOPE,
  // 9 países corporativos
  PT: 'PT',
  PORTUGAL: 'PT',
  IT: 'IT',
  ITALIA: 'IT',
  ITALY: 'IT',
  ES: 'ES',
  ESPANHA: 'ES',
  SPAIN: 'ES',
  FR: 'FR',
  FRANCA: 'FR',
  FRANCE: 'FR',
  GB: 'GB',
  UK: 'GB',
  INGLATERRA: 'GB',
  ENGLAND: 'GB',
  'REINO UNIDO': 'GB',
  REINOUNIDO: 'GB',
  'UNITED KINGDOM': 'GB',
  UNITEDKINGDOM: 'GB',
  IE: 'IE',
  IRLANDA: 'IE',
  IRELAND: 'IE',
  BE: 'BE',
  BELGICA: 'BE',
  BELGIUM: 'BE',
  AU: 'AU',
  AUSTRALIA: 'AU',
  DE: 'DE',
  ALEMANHA: 'DE',
  GERMANY: 'DE',
};

const STATION_PREFIX_TO_CORPORATE_COUNTRY: Record<string, CorporateCountryCode> = {
  // Portugal (PT)
  LIS: 'PT', OPO: 'PT', FAO: 'PT', FNC: 'PT', PXO: 'PT', PDL: 'PT', HOR: 'PT', SMA: 'PT', TER: 'PT',
  // Itália (IT)
  FCO: 'IT', CIA: 'IT', MXP: 'IT', LIN: 'IT', BGY: 'IT', VCE: 'IT', TSF: 'IT', BLQ: 'IT', FLR: 'IT',
  PSA: 'IT', NAP: 'IT', PMO: 'IT', CTA: 'IT', VRN: 'IT', CAG: 'IT', ROM: 'IT', MIL: 'IT', TRN: 'IT',
  OLB: 'IT', BARI: 'IT', BRI: 'IT',
  // Espanha (ES)
  MAD: 'ES', BCN: 'ES', AGP: 'ES', PMI: 'ES', ALC: 'ES', VLC: 'ES', SVQ: 'ES', BIO: 'ES', IBZ: 'ES',
  TFS: 'ES', TFN: 'ES', LPA: 'ES', ACE: 'ES', FUE: 'ES', MAH: 'ES', GRO: 'ES', SCQ: 'ES', OVD: 'ES',
  // França (FR)
  CDG: 'FR', ORY: 'FR', BVA: 'FR', NCE: 'FR', LYS: 'FR', MRS: 'FR', TLS: 'FR', BOD: 'FR', NTE: 'FR',
  PAR: 'FR', LIL: 'FR', SXB: 'FR', MPL: 'FR', BIQ: 'FR', AJA: 'FR', BIA: 'FR', FSC: 'FR',
  // Inglaterra / Reino Unido (GB)
  LHR: 'GB', LGW: 'GB', STN: 'GB', LTN: 'GB', LCY: 'GB', LON: 'GB', MAN: 'GB', EDI: 'GB', BHX: 'GB',
  GLA: 'GB', BRS: 'GB', LPL: 'GB', NCL: 'GB', BFS: 'GB', BHD: 'GB', ABZ: 'GB', CWL: 'GB', EMA: 'GB',
  // Irlanda (IE)
  DUB: 'IE', SNN: 'IE', ORK: 'IE', NOC: 'IE', KIR: 'IE',
  // Bélgica (BE)
  BRU: 'BE', CRL: 'BE', ANR: 'BE', OST: 'BE', LGG: 'BE',
  // Austrália (AU)
  SYD: 'AU', MEL: 'AU', BNE: 'AU', PER: 'AU', ADL: 'AU', CBR: 'AU', OOL: 'AU', CNS: 'AU', HBA: 'AU',
  DRW: 'AU', TSV: 'AU', MCY: 'AU',
  // Alemanha (DE)
  FRA: 'DE', MUC: 'DE', BER: 'DE', TXL: 'DE', SXF: 'DE', DUS: 'DE', HAM: 'DE', CGN: 'DE', STR: 'DE',
  HAJ: 'DE', NUE: 'DE', LEJ: 'DE', DRS: 'DE', BRE: 'DE', DTM: 'DE', FMM: 'DE',
};

export function normalizeMarginCountry(raw: string | null | undefined): string {
  const clean = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (!clean) return '';
  return COUNTRY_ALIASES[clean] || clean;
}

export function isCorporateCountry(country: string | null | undefined): boolean {
  const norm = normalizeMarginCountry(country);
  return CORPORATE_COUNTRY_SET.has(norm);
}

export function inferMarginCountryFromStation(stationCode: string | null | undefined): CorporateCountryCode | '' {
  const code = String(stationCode || '').trim().toUpperCase();
  if (!code) return '';
  const p3 = code.slice(0, 3);
  if (STATION_PREFIX_TO_CORPORATE_COUNTRY[p3]) {
    return STATION_PREFIX_TO_CORPORATE_COUNTRY[p3];
  }
  return '';
}

export function getMarginStorageKeys(scopeInput: string | null | undefined): {
  scope: MarginScope;
  marginKey: string;
  zeroMarginKey: string;
} | null {
  const norm = normalizeMarginCountry(scopeInput || 'GLOBAL') || 'GLOBAL';
  if (norm === 'GLOBAL') {
    return {
      scope: 'GLOBAL',
      marginKey: MARGIN_KEY,
      zeroMarginKey: ZERO_MARGIN_KEY,
    };
  }
  if (norm === CORPORATE_SCOPE) {
    return {
      scope: CORPORATE_SCOPE,
      marginKey: `${MARGIN_KEY}_${CORPORATE_SCOPE}`,
      zeroMarginKey: `${ZERO_MARGIN_KEY}_${CORPORATE_SCOPE}`,
    };
  }
  if (CORPORATE_COUNTRY_SET.has(norm)) {
    const code = norm as CorporateCountryCode;
    return {
      scope: code,
      marginKey: `${MARGIN_KEY}_${code}`,
      zeroMarginKey: `${ZERO_MARGIN_KEY}_${code}`,
    };
  }
  return null;
}

function readNum(blockMap: Map<string, string | number | null | undefined>, key: string): number | null {
  if (!blockMap.has(key)) return null;
  const raw = blockMap.get(key);
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export interface ResolvedEtoMargin {
  percent: number;
  zeroExcessPercent: number;
  sourceScope: MarginScope;
  isCorporate: boolean;
}

export function resolveEtoMarginFromMap(
  blockMap: Map<string, string | number | null | undefined>,
  country?: string | null
): ResolvedEtoMargin {
  const globalPercent = readNum(blockMap, MARGIN_KEY) ?? 0;
  const globalZero = readNum(blockMap, ZERO_MARGIN_KEY) ?? globalPercent;

  const savedCorpPercent = readNum(blockMap, `${MARGIN_KEY}_${CORPORATE_SCOPE}`);
  const savedCorpZero = readNum(blockMap, `${ZERO_MARGIN_KEY}_${CORPORATE_SCOPE}`);
  const corpPercent = savedCorpPercent ?? globalPercent;
  const corpZero = savedCorpZero ?? globalZero;
  const corpCustom = savedCorpPercent !== null || savedCorpZero !== null;

  const norm = normalizeMarginCountry(country);

  if (norm === CORPORATE_SCOPE) {
    return {
      percent: corpPercent,
      zeroExcessPercent: corpZero,
      sourceScope: corpCustom ? CORPORATE_SCOPE : 'GLOBAL',
      isCorporate: true,
    };
  }

  if (CORPORATE_COUNTRY_SET.has(norm)) {
    const code = norm as CorporateCountryCode;
    const savedCountryPercent = readNum(blockMap, `${MARGIN_KEY}_${code}`);
    const savedCountryZero = readNum(blockMap, `${ZERO_MARGIN_KEY}_${code}`);
    const countryCustom = savedCountryPercent !== null || savedCountryZero !== null;
    return {
      percent: savedCountryPercent ?? corpPercent,
      zeroExcessPercent: savedCountryZero ?? corpZero,
      sourceScope: countryCustom ? code : corpCustom ? CORPORATE_SCOPE : 'GLOBAL',
      isCorporate: true,
    };
  }

  return {
    percent: globalPercent,
    zeroExcessPercent: globalZero,
    sourceScope: 'GLOBAL',
    isCorporate: false,
  };
}

export interface CountryMarginApiEntry {
  code: CorporateCountryCode;
  name: string;
  flag: string;
  percent: number;
  zeroExcessPercent: number;
  custom: boolean;
  savedPercent: number | null;
  savedZeroExcessPercent: number | null;
  inheritedFrom: 'GLOBAL' | typeof CORPORATE_SCOPE;
}

export interface MarginApiPayload {
  percent: number;
  zeroExcessPercent: number;
  sourceScope: MarginScope;
  global: {
    percent: number;
    zeroExcessPercent: number;
  };
  corporate: {
    percent: number;
    zeroExcessPercent: number;
    custom: boolean;
    savedPercent: number | null;
    savedZeroExcessPercent: number | null;
  };
  countries: Record<CorporateCountryCode, CountryMarginApiEntry>;
}

export function buildMarginApiPayload(
  blockMap: Map<string, string | number | null | undefined>,
  requestedCountry?: string | null
): MarginApiPayload {
  const globalPercent = readNum(blockMap, MARGIN_KEY) ?? 0;
  const globalZero = readNum(blockMap, ZERO_MARGIN_KEY) ?? globalPercent;

  const savedCorpPercent = readNum(blockMap, `${MARGIN_KEY}_${CORPORATE_SCOPE}`);
  const savedCorpZero = readNum(blockMap, `${ZERO_MARGIN_KEY}_${CORPORATE_SCOPE}`);
  const corpPercent = savedCorpPercent ?? globalPercent;
  const corpZero = savedCorpZero ?? globalZero;
  const corpCustom = savedCorpPercent !== null || savedCorpZero !== null;

  const countries = {} as Record<CorporateCountryCode, CountryMarginApiEntry>;
  for (const def of CORPORATE_COUNTRIES) {
    const savedPercent = readNum(blockMap, `${MARGIN_KEY}_${def.code}`);
    const savedZero = readNum(blockMap, `${ZERO_MARGIN_KEY}_${def.code}`);
    countries[def.code] = {
      code: def.code,
      name: def.name,
      flag: def.flag,
      percent: savedPercent ?? corpPercent,
      zeroExcessPercent: savedZero ?? corpZero,
      custom: savedPercent !== null || savedZero !== null,
      savedPercent,
      savedZeroExcessPercent: savedZero,
      inheritedFrom: corpCustom ? CORPORATE_SCOPE : 'GLOBAL',
    };
  }

  const resolved = resolveEtoMarginFromMap(blockMap, requestedCountry);

  return {
    percent: resolved.percent,
    zeroExcessPercent: resolved.zeroExcessPercent,
    sourceScope: resolved.sourceScope,
    global: {
      percent: globalPercent,
      zeroExcessPercent: globalZero,
    },
    corporate: {
      percent: corpPercent,
      zeroExcessPercent: corpZero,
      custom: corpCustom,
      savedPercent: savedCorpPercent,
      savedZeroExcessPercent: savedCorpZero,
    },
    countries,
  };
}
