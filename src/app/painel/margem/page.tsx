"use client";

import { useState, useEffect, useCallback } from "react";
import {
  CORPORATE_COUNTRIES,
  CORPORATE_SCOPE,
  type CorporateCountryCode,
  type MarginApiPayload,
  type MarginScope,
} from "@/lib/europcar/etoMarginConfig";

type MainTab = "GLOBAL" | typeof CORPORATE_SCOPE;

interface MarginState {
  percent: number;
  savedPercent: number;
  zeroMargin: number;
  savedZeroMargin: number;
  custom: boolean;
  inheritedFrom?: "GLOBAL" | typeof CORPORATE_SCOPE;
}

function buildInitialMargins(): Record<MarginScope, MarginState> {
  const init: Partial<Record<MarginScope, MarginState>> = {
    GLOBAL: { percent: 0, savedPercent: 0, zeroMargin: 0, savedZeroMargin: 0, custom: true },
    [CORPORATE_SCOPE]: {
      percent: 0,
      savedPercent: 0,
      zeroMargin: 0,
      savedZeroMargin: 0,
      custom: false,
      inheritedFrom: "GLOBAL",
    },
  };
  for (const c of CORPORATE_COUNTRIES) {
    init[c.code] = {
      percent: 0,
      savedPercent: 0,
      zeroMargin: 0,
      savedZeroMargin: 0,
      custom: false,
      inheritedFrom: "GLOBAL",
    };
  }
  return init as Record<MarginScope, MarginState>;
}

function mapPayloadToState(d: MarginApiPayload): Record<MarginScope, MarginState> {
  const globalPercent = d.global?.percent ?? d.percent ?? 0;
  const globalZero = d.global?.zeroExcessPercent ?? d.zeroExcessPercent ?? globalPercent;

  const corp = d.corporate;
  const corpPercent = typeof corp?.percent === "number" ? corp.percent : globalPercent;
  const corpZero = typeof corp?.zeroExcessPercent === "number" ? corp.zeroExcessPercent : globalZero;

  const next: Partial<Record<MarginScope, MarginState>> = {
    GLOBAL: {
      percent: globalPercent,
      savedPercent: globalPercent,
      zeroMargin: globalZero,
      savedZeroMargin: globalZero,
      custom: true,
    },
    [CORPORATE_SCOPE]: {
      percent: corpPercent,
      savedPercent: corpPercent,
      zeroMargin: corpZero,
      savedZeroMargin: corpZero,
      custom: !!corp?.custom,
      inheritedFrom: "GLOBAL",
    },
  };

  for (const def of CORPORATE_COUNTRIES) {
    const entry = d.countries?.[def.code];
    const p = typeof entry?.percent === "number" ? entry.percent : corpPercent;
    const z = typeof entry?.zeroExcessPercent === "number" ? entry.zeroExcessPercent : corpZero;
    next[def.code] = {
      percent: p,
      savedPercent: p,
      zeroMargin: z,
      savedZeroMargin: z,
      custom: !!entry?.custom,
      inheritedFrom: entry?.inheritedFrom || (corp?.custom ? CORPORATE_SCOPE : "GLOBAL"),
    };
  }

  return next as Record<MarginScope, MarginState>;
}

export default function MargemPage() {
  const [mainTab, setMainTab] = useState<MainTab>("GLOBAL");
  const [selectedCountry, setSelectedCountry] = useState<CorporateCountryCode | null>(null);
  const [showCountryOverrides, setShowCountryOverrides] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const [margins, setMargins] = useState<Record<MarginScope, MarginState>>(buildInitialMargins);

  const activeScope: MarginScope =
    mainTab === "GLOBAL" ? "GLOBAL" : selectedCountry ?? CORPORATE_SCOPE;

  const showToast = useCallback((msg: string, ms = 3000) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? "" : curr)), ms);
  }, []);

  useEffect(() => {
    fetch("/api/admin/margin", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.percent !== "number") {
          showToast("⚠️ Não foi possível ler a margem salva. Recarregue antes de salvar.", 6000);
          return;
        }
        setMargins(mapPayloadToState(d as MarginApiPayload));
      })
      .catch(() => showToast("⚠️ Não foi possível ler a margem salva. Recarregue antes de salvar.", 6000))
      .finally(() => setLoading(false));
  }, [showToast]);

  const current = margins[activeScope];
  const activeCountryDef =
    selectedCountry ? CORPORATE_COUNTRIES.find((c) => c.code === selectedCountry) || null : null;
  const customCountriesCount = CORPORATE_COUNTRIES.filter((c) => margins[c.code].custom).length;

  const scopeLabel =
    activeScope === "GLOBAL"
      ? "Mundo (Franquias)"
      : activeScope === CORPORATE_SCOPE
      ? "Corporativos"
      : activeCountryDef
      ? activeCountryDef.name
      : activeScope;

  const updateCurrent = (updater: (prev: MarginState) => MarginState) => {
    setMargins((prev) => ({
      ...prev,
      [activeScope]: updater(prev[activeScope]),
    }));
  };

  const handleSave = async (scopeMode: "all" | "eto" | "zero" = "all") => {
    setSaving(true);
    try {
      const payload: Record<string, any> = { country: activeScope };
      if (scopeMode === "all" || scopeMode === "eto") payload.percent = current.percent;
      if (scopeMode === "all" || scopeMode === "zero") payload.zeroExcessPercent = current.zeroMargin;

      const res = await fetch("/api/admin/margin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        if (data.snapshot) {
          setMargins(mapPayloadToState(data.snapshot as MarginApiPayload));
        } else {
          updateCurrent((prev) => ({
            ...prev,
            savedPercent: data.percent !== undefined ? data.percent : prev.savedPercent,
            savedZeroMargin:
              data.zeroExcessPercent !== undefined ? data.zeroExcessPercent : prev.savedZeroMargin,
            custom: activeScope !== "GLOBAL" ? true : prev.custom,
          }));
        }
        showToast(`✅ Margem de ${scopeLabel} salva com sucesso!`);
      } else {
        showToast("❌ Erro ao salvar: " + (data.error || ""), 5000);
      }
    } catch (e: any) {
      showToast("❌ Erro: " + e.message, 5000);
    } finally {
      setSaving(false);
    }
  };

  const handleResetScope = async (target: typeof CORPORATE_SCOPE | CorporateCountryCode) => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/margin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: target, reset: true }),
      });
      const data = await res.json();
      if (data.success) {
        if (data.snapshot) {
          setMargins(mapPayloadToState(data.snapshot as MarginApiPayload));
        }
        if (target !== CORPORATE_SCOPE) {
          setSelectedCountry(null);
          const def = CORPORATE_COUNTRIES.find((c) => c.code === target);
          showToast(`✅ ${def?.name || target} voltou a seguir o padrão Corporativos!`);
        } else {
          showToast("✅ Corporativos voltou a herdar o padrão Mundo (Franquias)!");
        }
      } else {
        showToast("❌ Erro ao restaurar padrão: " + (data.error || ""), 5000);
      }
    } catch (e: any) {
      showToast("❌ Erro: " + e.message, 5000);
    } finally {
      setSaving(false);
    }
  };

  const hasTopChanges = current.percent !== current.savedPercent;
  const hasZeroChanges = current.zeroMargin !== current.savedZeroMargin;

  // Escala dinâmica para a barra de Proteção Premium (permite quanto % o usuário quiser)
  const sliderZeroMax = Math.max(100, Math.ceil((current.zeroMargin || 0) / 50) * 50);
  const zeroFillPct =
    sliderZeroMax > 0 ? Math.min(100, Math.max(0, (current.zeroMargin / sliderZeroMax) * 100)) : 0;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="w-10 h-10 border-4 border-green-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto pb-12">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed top-20 right-6 z-50 px-6 py-3 rounded-xl shadow-2xl font-bold text-sm animate-pulse ${
            toast.startsWith("✅") ? "bg-green-600 text-white" : "bg-red-600 text-white"
          }`}
        >
          {toast}
        </div>
      )}

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-3xl font-black text-white flex items-center gap-3">
          💹 Controlador de Margem ETO
        </h1>
        <p className="text-gray-400 mt-2">
          Defina o markup sobre as tarifas corporativas Europcar (ETO) em dois grupos principais: <strong>Mundo (Franquias)</strong> e <strong>Corporativos</strong>. Se precisar, você também pode personalizar um país corporativo individualmente.
        </p>
      </div>

      {/* Main Tabs: Mundo (Franquias) & Corporativos */}
      <div className="flex items-center gap-2 p-1.5 bg-gray-900/90 border border-gray-800 rounded-2xl mb-5">
        <button
          type="button"
          onClick={() => {
            setMainTab("GLOBAL");
            setSelectedCountry(null);
          }}
          className={`flex-1 flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl font-bold text-sm transition-all cursor-pointer ${
            mainTab === "GLOBAL"
              ? "bg-[#e67e00] text-white shadow-lg shadow-[#e67e00]/25"
              : "text-gray-400 hover:text-white hover:bg-gray-800/60"
          }`}
        >
          <span className="text-base">🌍</span>
          <span>Mundo (Franquias)</span>
          <span className="text-[11px] opacity-80 font-normal hidden sm:inline">
            (demais países)
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMainTab(CORPORATE_SCOPE)}
          className={`flex-1 flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl font-bold text-sm transition-all cursor-pointer ${
            mainTab === CORPORATE_SCOPE
              ? "bg-[#e67e00] text-white shadow-lg shadow-[#e67e00]/25"
              : "text-gray-400 hover:text-white hover:bg-gray-800/60"
          }`}
        >
          <span className="text-base">🏢</span>
          <span>Corporativos</span>
          <span className="text-[11px] opacity-80 font-normal hidden sm:inline">
            ({CORPORATE_COUNTRIES.length} países)
          </span>
          {margins[CORPORATE_SCOPE].custom && (
            <span
              className="w-2 h-2 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400"
              title="Markup Corporativos personalizado"
            />
          )}
          {customCountriesCount > 0 && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-black/25 text-amber-100">
              {customCountriesCount} {customCountriesCount === 1 ? "exceção" : "exceções"}
            </span>
          )}
        </button>
      </div>

      {/* Scope Banner */}
      <div className="bg-gray-900/60 border border-gray-800 rounded-xl px-4 py-3.5 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-gray-300 leading-relaxed">
            <span className="text-base leading-none mt-0.5">
              {activeScope === "GLOBAL"
                ? "🌐"
                : activeScope === CORPORATE_SCOPE
                ? "🏢"
                : activeCountryDef?.flag || "🏳️"}
            </span>
            {activeScope === "GLOBAL" ? (
              <span>
                <strong>Escopo Mundo (Franquias):</strong> Aplica-se a todos os países franqueados fora da lista de Corporativos (e serve de base caso Corporativos não tenha valor próprio definido).
              </span>
            ) : activeScope === CORPORATE_SCOPE ? (
              <div>
                <span>
                  <strong>Escopo Corporativos:</strong> Aplica-se automaticamente aos{" "}
                  <strong>{CORPORATE_COUNTRIES.length} países corporativos</strong> (exceto onde houver exceção individual ativa):
                </span>
                <div className="flex flex-wrap gap-1.5 mt-2.5">
                  {CORPORATE_COUNTRIES.map((c) => {
                    const isCustom = margins[c.code].custom;
                    return (
                      <span
                        key={c.code}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                          isCustom
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-200"
                            : "bg-gray-800/80 border-gray-700/80 text-gray-300"
                        }`}
                        title={
                          isCustom
                            ? `${c.name} tem exceção individual ativa (ETO ${margins[c.code].savedPercent}% · Zero ${margins[c.code].savedZeroMargin}%)`
                            : `${c.name} segue o padrão Corporativos`
                        }
                      >
                        <span>{c.flag}</span>
                        <span>{c.code === "GB" ? "Inglaterra" : c.name}</span>
                        {isCustom && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : (
              <span>
                <strong>Exceção individual — {activeCountryDef?.name}:</strong> Aplica-se{" "}
                <strong>exclusivamente</strong> às estações de {activeCountryDef?.name} ({activeCountryDef?.code}). Os demais países corporativos continuam seguindo o padrão Corporativos.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeScope === CORPORATE_SCOPE && (
              <>
                <span className="text-[11px] font-semibold text-gray-400">
                  {current.custom ? "✓ Markup Corporativos ativo" : "Herdando Mundo (Franquias)"}
                </span>
                {current.custom && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleResetScope(CORPORATE_SCOPE)}
                    className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-gray-800 border border-gray-700 text-gray-300 hover:text-white hover:border-gray-500 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Voltar para Mundo
                  </button>
                )}
              </>
            )}

            {selectedCountry && (
              <>
                <span className="text-[11px] font-semibold text-amber-300">
                  {current.custom
                    ? "✓ Exceção individual ativa"
                    : `Herdando ${current.inheritedFrom === CORPORATE_SCOPE ? "Corporativos" : "Mundo"}`}
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    current.custom ? handleResetScope(selectedCountry) : setSelectedCountry(null)
                  }
                  className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-gray-800 border border-gray-700 text-gray-300 hover:text-white hover:border-gray-500 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {current.custom ? "Usar padrão Corporativos" : "Voltar para Corporativos"}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Collapsible Optional Per-Country Overrides (Option 2) */}
        {mainTab === CORPORATE_SCOPE && (
          <div className="mt-3.5 pt-3 border-t border-gray-800/80">
            <button
              type="button"
              onClick={() => setShowCountryOverrides((v) => !v)}
              className="flex items-center gap-2 text-xs font-bold text-gray-300 hover:text-white transition-colors cursor-pointer"
            >
              <span className="text-gray-400">{showCountryOverrides ? "▾" : "▸"}</span>
              <span>Personalizar país corporativo individualmente (opcional)</span>
              {customCountriesCount > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  {customCountriesCount} {customCountriesCount === 1 ? "ativo" : "ativos"}
                </span>
              )}
            </button>

            {showCountryOverrides && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCountry(null)}
                  className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                    selectedCountry === null
                      ? "bg-[#e67e00]/15 border-[#e67e00] text-white"
                      : "bg-gray-900/70 border-gray-800 text-gray-300 hover:border-gray-600"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold">🏢 Padrão Corporativos</span>
                    <span className="text-[10px] font-semibold text-gray-400">Todos os 9</span>
                  </div>
                  <div className="text-[11px] text-gray-400 mt-1">
                    ETO {margins[CORPORATE_SCOPE].savedPercent}% · Zero{" "}
                    {margins[CORPORATE_SCOPE].savedZeroMargin}%
                  </div>
                </button>

                {CORPORATE_COUNTRIES.map((c) => {
                  const st = margins[c.code];
                  const isSelected = selectedCountry === c.code;
                  return (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => setSelectedCountry(c.code)}
                      className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? "bg-[#e67e00]/15 border-[#e67e00] text-white"
                          : st.custom
                          ? "bg-amber-500/10 border-amber-500/40 text-amber-100 hover:border-amber-400"
                          : "bg-gray-900/70 border-gray-800 text-gray-300 hover:border-gray-600"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold truncate">
                          {c.flag} {c.name}
                        </span>
                        {st.custom ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 shrink-0">
                            Individual
                          </span>
                        ) : (
                          <span className="text-[10px] text-gray-500 shrink-0">Padrão</span>
                        )}
                      </div>
                      <div className="text-[11px] text-gray-400 mt-1">
                        ETO {st.savedPercent}% · Zero {st.savedZeroMargin}%
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Editing Individual Override Notice */}
      {selectedCountry && activeCountryDef && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2.5 mb-5 flex items-center justify-between gap-3 text-xs text-amber-200">
          <span>
            Editando exceção individual: <strong>{activeCountryDef.flag} {activeCountryDef.name}</strong>. Ao salvar, apenas este país será afetado.
          </span>
          <button
            type="button"
            onClick={() => setSelectedCountry(null)}
            className="text-[11px] font-bold underline hover:text-white shrink-0 cursor-pointer"
          >
            Voltar ao padrão Corporativos
          </button>
        </div>
      )}

      {/* Card 1: Tarifa ETO (Carro) */}
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-7 mb-6 shadow-xl">
        <label className="block text-base font-bold text-white mb-4">
          Margem de lucro (%) — Tarifa ETO (Carro) · <span className="text-[#e67e00]">{scopeLabel}</span>
        </label>

        {/* Slider */}
        <div className="mb-6">
          <input
            type="range"
            min="0"
            max="50"
            step="0.5"
            value={current.percent}
            onChange={(e) => {
              const val = parseFloat(e.target.value) || 0;
              updateCurrent((prev) => ({ ...prev, percent: val }));
            }}
            className="w-full h-3 rounded-full appearance-none cursor-pointer"
            style={{
              background: `linear-gradient(to right, #e67e00 0%, #e67e00 ${current.percent * 2}%, #374151 ${current.percent * 2}%, #374151 100%)`,
            }}
          />
          <div className="flex justify-between text-[11px] text-gray-500 font-bold mt-1.5">
            <span>0%</span>
            <span>10%</span>
            <span>20%</span>
            <span>30%</span>
            <span>40%</span>
            <span>50%</span>
          </div>
        </div>

        {/* Numeric input & Save */}
        <div className="flex items-center gap-4">
          <div className="relative">
            <input
              type="number"
              min="0"
              step="0.5"
              value={current.percent}
              onChange={(e) => {
                const val = Math.max(0, parseFloat(e.target.value) || 0);
                updateCurrent((prev) => ({ ...prev, percent: val }));
              }}
              className="w-36 bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-2xl font-black text-white text-center outline-none focus:border-[#e67e00] transition-colors"
            />
            <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-500 font-bold">%</span>
          </div>
          <button
            onClick={() => handleSave("eto")}
            disabled={saving || !hasTopChanges}
            className={`px-8 py-3 rounded-xl font-bold text-sm transition-all cursor-pointer ${
              hasTopChanges
                ? "bg-[#e67e00] hover:bg-[#cc6f00] text-white shadow-lg shadow-[#e67e00]/25 cursor-pointer"
                : "bg-gray-800 text-gray-600 cursor-not-allowed"
            }`}
          >
            {saving ? "Salvando..." : hasTopChanges ? "Salvar" : "Salvo ✓"}
          </button>
        </div>

        {/* Saved info */}
        <p className="text-xs text-gray-500 mt-4">
          Margem atual salva: <span className="text-[#e67e00] font-bold">{current.savedPercent}%</span>
          {activeScope !== "GLOBAL" && !current.custom && (
            <span className="text-gray-400 ml-2">
              (Herdado de{" "}
              {current.inheritedFrom === CORPORATE_SCOPE ? "Corporativos" : "Mundo (Franquias)"})
            </span>
          )}
        </p>
      </div>

      {/* Card 2: Proteção Premium (Franquia Zero — CID 56935495) */}
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-7 mb-6 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <span className="bg-blue-500/20 text-blue-400 text-xs font-bold px-2.5 py-1 rounded-md">
              CID 56935495
            </span>
            <h2 className="text-base font-black text-white">
              Markup da Proteção Premium (Franquia Zero) ·{" "}
              <span className="text-[#e67e00]">{scopeLabel}</span>
            </h2>
          </div>

          {/* Botão Deixar Valor NET (Habilitar / Desabilitar) */}
          <button
            type="button"
            onClick={() => {
              if (current.zeroMargin === 0) {
                const fallback = current.savedZeroMargin > 0 ? current.savedZeroMargin : 25;
                updateCurrent((prev) => ({ ...prev, zeroMargin: fallback }));
              } else {
                updateCurrent((prev) => ({ ...prev, zeroMargin: 0 }));
              }
            }}
            className={`flex items-center gap-2.5 px-4 py-2 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
              current.zeroMargin === 0
                ? "bg-emerald-500/20 border-emerald-500 text-emerald-300 shadow-md shadow-emerald-950"
                : "bg-gray-800 border-gray-700 text-gray-300 hover:text-white hover:border-gray-500"
            }`}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full transition-colors ${
                current.zeroMargin === 0 ? "bg-emerald-400 shadow-sm shadow-emerald-400" : "bg-gray-500"
              }`}
            />
            {current.zeroMargin === 0 ? "✓ Valor NET Ativo (0% de margem)" : "Deixar valor NET (custo XRS)"}
          </button>
        </div>

        <p className="text-xs text-gray-400 mb-4">
          O valor da franquia premium é obtido em tempo real da Europcar XRS. Você pode definir <strong>livremente a porcentagem de markup que desejar</strong> (ex.: 15%, 50%, 100%, 200%) ou ativar <strong>Deixar valor NET</strong> para repassar a franquia zero a preço de custo XRS.
        </p>

        {/* Atalhos rápidos de markup */}
        <div className="flex flex-wrap items-center gap-2 mb-6">
          <span className="text-[11px] text-gray-500 font-bold uppercase mr-1">Atalhos rápidos:</span>
          {[
            { label: "0% (NET)", val: 0 },
            { label: "15%", val: 15 },
            { label: "25%", val: 25 },
            { label: "50%", val: 50 },
            { label: "75%", val: 75 },
            { label: "100%", val: 100 },
            { label: "150%", val: 150 },
            { label: "200%", val: 200 },
          ].map((preset) => (
            <button
              key={preset.val}
              type="button"
              onClick={() => updateCurrent((prev) => ({ ...prev, zeroMargin: preset.val }))}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                current.zeroMargin === preset.val
                  ? "bg-[#e67e00] text-white border-[#e67e00] shadow-sm"
                  : "bg-gray-800/80 text-gray-400 border-gray-700 hover:text-white hover:border-gray-600"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Slider com escala dinâmica */}
        <label className="block text-sm font-bold text-gray-300 mb-4">
          Margem sobre a Proteção Premium (%)
        </label>

        <div className="mb-6">
          <input
            type="range"
            min="0"
            max={sliderZeroMax}
            step="0.5"
            value={current.zeroMargin}
            onChange={(e) => {
              const val = parseFloat(e.target.value) || 0;
              updateCurrent((prev) => ({ ...prev, zeroMargin: val }));
            }}
            className="w-full h-3 rounded-full appearance-none cursor-pointer"
            style={{
              background: `linear-gradient(to right, #e67e00 0%, #e67e00 ${zeroFillPct}%, #374151 ${zeroFillPct}%, #374151 100%)`,
            }}
          />
          <div className="flex justify-between text-[11px] text-gray-500 font-bold mt-1.5">
            <span>0% (NET)</span>
            <span>{Math.round(sliderZeroMax * 0.25)}%</span>
            <span>{Math.round(sliderZeroMax * 0.5)}%</span>
            <span>{Math.round(sliderZeroMax * 0.75)}%</span>
            <span>{sliderZeroMax}%</span>
          </div>
        </div>

        {/* Numeric input & Save */}
        <div className="flex items-center gap-4">
          <div className="relative">
            <input
              type="number"
              min="0"
              step="0.5"
              value={current.zeroMargin}
              onChange={(e) => {
                const val = Math.max(0, parseFloat(e.target.value) || 0);
                updateCurrent((prev) => ({ ...prev, zeroMargin: val }));
              }}
              placeholder="0"
              className="w-36 bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-2xl font-black text-white text-center outline-none focus:border-[#e67e00] transition-colors"
            />
            <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-500 font-bold">%</span>
          </div>
          <button
            onClick={() => handleSave("zero")}
            disabled={saving || !hasZeroChanges}
            className={`px-8 py-3 rounded-xl font-bold text-sm transition-all cursor-pointer ${
              hasZeroChanges
                ? "bg-[#e67e00] hover:bg-[#cc6f00] text-white shadow-lg shadow-[#e67e00]/25 cursor-pointer"
                : "bg-gray-800 text-gray-600 cursor-not-allowed"
            }`}
          >
            {saving ? "Salvando..." : hasZeroChanges ? "Salvar" : "Salvo ✓"}
          </button>
        </div>

        {/* Saved info */}
        <p className="text-xs text-gray-500 mt-4">
          Margem atual salva:{" "}
          <span className="text-[#e67e00] font-bold">{current.savedZeroMargin}%</span>
          {current.savedZeroMargin === 0 && (
            <span className="text-emerald-400 font-semibold ml-2">
              (Tarifa NET — Preço de custo XRS)
            </span>
          )}
          {activeScope !== "GLOBAL" && !current.custom && (
            <span className="text-gray-400 ml-2">
              (Herdado de{" "}
              {current.inheritedFrom === CORPORATE_SCOPE ? "Corporativos" : "Mundo (Franquias)"})
            </span>
          )}
        </p>
      </div>

      {/* Info cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
          <div className="text-2xl mb-2">🏷️</div>
          <h3 className="font-bold text-white text-sm mb-1">Tarifa POA</h3>
          <p className="text-xs text-gray-400">
            Tarifa pública. Mesmo preço que o site oficial. Aceita PIX, Cartão e Balcão.
          </p>
        </div>
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
          <div className="text-2xl mb-2">📊</div>
          <h3 className="font-bold text-white text-sm mb-1">Tarifa ETO</h3>
          <p className="text-xs text-gray-400">
            Tarifa corporativa com desconto. Margem aplicada sobre o preço base. Aceita PIX e Cartão.
          </p>
        </div>
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
          <div className="text-2xl mb-2">🛡️</div>
          <h3 className="font-bold text-white text-sm mb-1">Proteção Premium</h3>
          <p className="text-xs text-gray-400">
            Isenção total de franquia. Pode ser repassada a preço de custo (NET) ou com qualquer % de markup desejado.
          </p>
        </div>
      </div>
    </div>
  );
}
