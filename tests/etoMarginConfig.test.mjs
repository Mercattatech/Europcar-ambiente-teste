import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORPORATE_COUNTRY_CODES,
  CORPORATE_SCOPE,
  buildMarginApiPayload,
  getMarginStorageKeys,
  inferMarginCountryFromStation,
  isCorporateCountry,
  normalizeMarginCountry,
  resolveEtoMarginFromMap,
} from '../src/lib/europcar/etoMarginConfig.ts';

test('CORPORATE_COUNTRY_CODES contem exatamente os 9 paises corporativos', () => {
  assert.deepEqual([...CORPORATE_COUNTRY_CODES].sort(), [
    'AU', 'BE', 'DE', 'ES', 'FR', 'GB', 'IE', 'IT', 'PT',
  ]);
});

test('paises franqueados ou vazios usam sempre GLOBAL (Mundo / Franquias)', () => {
  const map = new Map([
    ['eto_margin_percent', '15'],
    ['eto_zero_excess_margin_percent', '30'],
    ['eto_margin_percent_CORPORATE', '22'],
    ['eto_zero_excess_margin_percent_CORPORATE', '40'],
    ['eto_margin_percent_PT', '18'],
  ]);

  for (const country of ['US', 'CH', 'NL', 'GR', 'AT', 'BR', '', undefined, null]) {
    const res = resolveEtoMarginFromMap(map, country);
    assert.equal(res.percent, 15, `expected GLOBAL percent for ${String(country)}`);
    assert.equal(res.zeroExcessPercent, 30, `expected GLOBAL zero for ${String(country)}`);
    assert.equal(res.sourceScope, 'GLOBAL');
    assert.equal(res.isCorporate, false);
  }
});

test('todos os 9 paises corporativos herdam CORPORATE quando configurado', () => {
  const map = new Map([
    ['eto_margin_percent', '10'],
    ['eto_zero_excess_margin_percent', '20'],
    ['eto_margin_percent_CORPORATE', '25'],
    ['eto_zero_excess_margin_percent_CORPORATE', '50'],
  ]);

  for (const code of CORPORATE_COUNTRY_CODES) {
    const res = resolveEtoMarginFromMap(map, code);
    assert.equal(res.percent, 25, code);
    assert.equal(res.zeroExcessPercent, 50, code);
    assert.equal(res.sourceScope, CORPORATE_SCOPE, code);
    assert.equal(res.isCorporate, true, code);
  }
});

test('todos os 9 paises corporativos herdam GLOBAL quando CORPORATE nao esta configurado', () => {
  const map = new Map([
    ['eto_margin_percent', '12'],
    ['eto_zero_excess_margin_percent', '0'],
  ]);

  for (const code of CORPORATE_COUNTRY_CODES) {
    const res = resolveEtoMarginFromMap(map, code);
    assert.equal(res.percent, 12, code);
    assert.equal(res.zeroExcessPercent, 0, code);
    assert.equal(res.sourceScope, 'GLOBAL', code);
    assert.equal(res.isCorporate, true, code);
  }
});

test('override individual por pais sobrescreve CORPORATE e heranca eh independente por campo', () => {
  const map = new Map([
    ['eto_margin_percent', '10'],
    ['eto_zero_excess_margin_percent', '20'],
    ['eto_margin_percent_CORPORATE', '25'],
    ['eto_zero_excess_margin_percent_CORPORATE', '50'],
    ['eto_margin_percent_PT', '18'],
    // PT sem zero_excess proprio -> deve herdar 50 de CORPORATE
    ['eto_zero_excess_margin_percent_IT', '0'],
    // IT sem percent proprio -> deve herdar 25 de CORPORATE, zero = 0 (NET)
  ]);

  const pt = resolveEtoMarginFromMap(map, 'PT');
  assert.deepEqual(pt, { percent: 18, zeroExcessPercent: 50, sourceScope: 'PT', isCorporate: true });

  const it = resolveEtoMarginFromMap(map, 'IT');
  assert.deepEqual(it, { percent: 25, zeroExcessPercent: 0, sourceScope: 'IT', isCorporate: true });

  const es = resolveEtoMarginFromMap(map, 'ES');
  assert.deepEqual(es, { percent: 25, zeroExcessPercent: 50, sourceScope: 'CORPORATE', isCorporate: true });

  // Ao remover PT, volta a herdar CORPORATE
  map.delete('eto_margin_percent_PT');
  const ptAfter = resolveEtoMarginFromMap(map, 'PT');
  assert.deepEqual(ptAfter, { percent: 25, zeroExcessPercent: 50, sourceScope: 'CORPORATE', isCorporate: true });
});

test('aliases de paises/escopos e inferencia por prefixo de estacao', () => {
  assert.equal(normalizeMarginCountry('UK'), 'GB');
  assert.equal(normalizeMarginCountry('Inglaterra'), 'GB');
  assert.equal(normalizeMarginCountry('Reino Unido'), 'GB');
  assert.equal(normalizeMarginCountry('França'), 'FR');
  assert.equal(normalizeMarginCountry('Bélgica'), 'BE');
  assert.equal(normalizeMarginCountry('Austrália'), 'AU');
  assert.equal(normalizeMarginCountry('Alemanha'), 'DE');
  assert.equal(normalizeMarginCountry('Itália'), 'IT');
  assert.equal(normalizeMarginCountry('Espanha'), 'ES');
  assert.equal(normalizeMarginCountry('Portugal'), 'PT');
  assert.equal(normalizeMarginCountry('Irlanda'), 'IE');
  assert.equal(isCorporateCountry('UK'), true);
  assert.equal(isCorporateCountry('Inglaterra'), true);
  assert.equal(isCorporateCountry('CH'), false);

  assert.equal(inferMarginCountryFromStation('LIST01'), 'PT');
  assert.equal(inferMarginCountryFromStation('FCO01'), 'IT');
  assert.equal(inferMarginCountryFromStation('MADT01'), 'ES');
  assert.equal(inferMarginCountryFromStation('CDGT01'), 'FR');
  assert.equal(inferMarginCountryFromStation('LHR01'), 'GB');
  assert.equal(inferMarginCountryFromStation('DUBT01'), 'IE');
  assert.equal(inferMarginCountryFromStation('BRUT01'), 'BE');
  assert.equal(inferMarginCountryFromStation('SYDT01'), 'AU');
  assert.equal(inferMarginCountryFromStation('FRAT01'), 'DE');
  assert.equal(inferMarginCountryFromStation('MIAT01'), '');
});

test('getMarginStorageKeys aceita GLOBAL, CORPORATE e os 9 paises e rejeita outros', () => {
  assert.deepEqual(getMarginStorageKeys('GLOBAL'), {
    scope: 'GLOBAL',
    marginKey: 'eto_margin_percent',
    zeroMarginKey: 'eto_zero_excess_margin_percent',
  });
  assert.deepEqual(getMarginStorageKeys('CORPORATE'), {
    scope: 'CORPORATE',
    marginKey: 'eto_margin_percent_CORPORATE',
    zeroMarginKey: 'eto_zero_excess_margin_percent_CORPORATE',
  });
  assert.deepEqual(getMarginStorageKeys('UK'), {
    scope: 'GB',
    marginKey: 'eto_margin_percent_GB',
    zeroMarginKey: 'eto_zero_excess_margin_percent_GB',
  });
  assert.equal(getMarginStorageKeys('US'), null);
  assert.equal(getMarginStorageKeys('XX'), null);
});

test('buildMarginApiPayload mantem retrocompatibilidade e lista todos os 9 paises', () => {
  const map = new Map([
    ['eto_margin_percent', '10'],
    ['eto_zero_excess_margin_percent', '15'],
    ['eto_margin_percent_CORPORATE', '20'],
    ['eto_margin_percent_IT', '28'],
  ]);

  const payload = buildMarginApiPayload(map, 'IT');
  assert.equal(payload.percent, 28);
  assert.equal(payload.zeroExcessPercent, 15);
  assert.equal(payload.sourceScope, 'IT');
  assert.deepEqual(payload.global, { percent: 10, zeroExcessPercent: 15 });
  assert.deepEqual(payload.corporate, {
    percent: 20,
    zeroExcessPercent: 15,
    custom: true,
    savedPercent: 20,
    savedZeroExcessPercent: null,
  });
  assert.equal(Object.keys(payload.countries).length, 9);
  assert.equal(payload.countries.IT.custom, true);
  assert.equal(payload.countries.ES.custom, false);
  assert.equal(payload.countries.ES.percent, 20);
  assert.equal(payload.countries.ES.inheritedFrom, 'CORPORATE');
});
