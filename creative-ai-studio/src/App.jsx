import { useState, useRef, useCallback, useEffect } from "react";

// ─── Helpers ──────────────────────────────────────────────────────────────────
async function detectMimeType(file) {
  return new Promise((res) => {
    const reader = new FileReader();
    reader.onloadend = (e) => {
      const arr = new Uint8Array(e.target.result).subarray(0, 12);
      if (arr[0] === 0x89 && arr[1] === 0x50) return res("image/png");
      if (arr[0] === 0xFF && arr[1] === 0xD8) return res("image/jpeg");
      if (arr[0] === 0x47 && arr[1] === 0x49) return res("image/gif");
      if (arr[8] === 0x57 && arr[9] === 0x45) return res("image/webp");
      res(file.type || "image/jpeg");
    };
    reader.readAsArrayBuffer(file.slice(0, 12));
  });
}

const toBase64 = (f) => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result.split(",")[1]); r.onerror = rej; r.readAsDataURL(f);
});
const toDataURL = (f) => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f);
});

// ─── Load Puter.js dynamically ────────────────────────────────────────────────
function loadPuter() {
  return new Promise((res, rej) => {
    if (window.puter) return res(window.puter);
    const s = document.createElement("script");
    s.src = "https://js.puter.com/v2/";
    s.onload = () => { setTimeout(() => res(window.puter), 500); };
    s.onerror = () => rej(new Error("Falha ao carregar Puter.js"));
    document.head.appendChild(s);
  });
}

// ─── Claude: analyse + generate prompts ──────────────────────────────────────
async function analyzeWithClaude(productBase64, productMime, refs) {
  const refBlocks = refs.map((r) => ({
    type: "image",
    source: { type: "base64", media_type: r.type, data: r.base64 },
  }));

  const messages = [{
    role: "user",
    content: [
      {
        type: "text",
        text: `You are an expert creative director for CGI product photography ads.
Analyze: IMAGE 1 = CLIENT PRODUCT. IMAGES 2+ = STYLE REFERENCES.
Study references: lighting, colors, atmosphere, mood, environment, composition.
Generate 4 distinct image generation prompts placing the product in dramatic scenes inspired by the references.
Respond ONLY in raw JSON, no markdown:
{"mood":"PT","style_analysis":"PT","color_palette":["#111","#222","#333","#444"],"style_tags":["t1","t2","t3","t4","t5"],"composition_tip":"PT","prompts":[{"id":1,"headline":"PT title","scene":"scene","prompt":"English photorealistic CGI product ad dramatic lighting 8k"},{"id":2,"headline":"PT","scene":"scene","prompt":"English prompt"},{"id":3,"headline":"PT","scene":"scene","prompt":"English prompt"},{"id":4,"headline":"PT","scene":"scene","prompt":"English prompt"}]}`
      },
      { type: "image", source: { type: "base64", media_type: productMime, data: productBase64 } },
      ...refBlocks,
    ],
  }];

  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: 8192, messages }),
  });

  if (!resp.ok) {
    const err = await resp.text().catch(() => "");
    throw new Error(`Claude API error ${resp.status}: ${err}`);
  }

  const data = await resp.json();
  const raw = data.content.map((c) => c.text || "").join("");
  const clean = raw.replace(/```json|```/g, "").trim();

  try { return JSON.parse(clean); } catch (_) {}
  try {
    const s = clean.indexOf("{"), e = clean.lastIndexOf("}");
    if (s !== -1 && e > s) return JSON.parse(clean.slice(s, e + 1));
  } catch (_) {}

  // Regex fallback
  const getF = (k) => { const m = clean.match(new RegExp('"' + k + '":\\s*"([^"]*)"')); return m ? m[1] : ""; };
  const pArr = []; const hArr = []; const sArr = [];
  let pm;
  const pRe = /"prompt":\s*"([^"]+)"/g;
  const hRe = /"headline":\s*"([^"]+)"/g;
  const sRe = /"scene":\s*"([^"]+)"/g;
  while ((pm = pRe.exec(clean)) !== null) pArr.push(pm[1]);
  while ((pm = hRe.exec(clean)) !== null) hArr.push(pm[1]);
  while ((pm = sRe.exec(clean)) !== null) sArr.push(pm[1]);
  if (pArr.length > 0) return {
    mood: getF("mood") || "Épico", style_analysis: getF("style_analysis") || "Cinematográfico",
    color_palette: [], style_tags: [], composition_tip: getF("composition_tip") || "Produto em destaque",
    prompts: pArr.map((p, i) => ({ id: i+1, headline: hArr[i] || `Criativo ${i+1}`, scene: sArr[i] || `Cena ${i+1}`, prompt: p })),
  };

  throw new Error("Claude não retornou prompts válidos. Tente novamente.");
}

// ─── Image generation via Puter.js (free) or custom API ──────────────────────
async function generateWithPuter(prompts, model) {
  const puter = await loadPuter();
  const results = await Promise.all(
    prompts.slice(0, 4).map(async (p) => {
      const img = await puter.ai.txt2img(p.prompt, { model });
      // img is an HTMLImageElement
      return new Promise((res) => {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width || 1024;
        canvas.height = img.naturalHeight || img.height || 1024;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        res(canvas.toDataURL("image/png"));
      });
    })
  );
  return results.filter(Boolean);
}

async function generateWithCustomAPI(prompts, provider, apiKey) {
  if (provider === "together") {
    const results = await Promise.all(prompts.slice(0, 4).map(async (p) => {
      const r = await fetch("https://api.together.xyz/v1/images/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "black-forest-labs/FLUX.1-schnell-Free", prompt: p.prompt, width: 1024, height: 1024, steps: 4, n: 1, response_format: "b64_json" }),
      });
      const d = await r.json();
      return d.data?.[0]?.b64_json ? `data:image/png;base64,${d.data[0].b64_json}` : null;
    }));
    return results.filter(Boolean);
  }
  if (provider === "stability") {
    const results = await Promise.all(prompts.slice(0, 4).map(async (p) => {
      const r = await fetch("https://api.stability.ai/v1/generation/stable-diffusion-xl-1024-v1-0/text-to-image", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ text_prompts: [{ text: p.prompt, weight: 1 }], cfg_scale: 7, height: 1024, width: 1024, samples: 1, steps: 30 }),
      });
      const d = await r.json();
      return d.artifacts?.[0]?.base64 ? `data:image/png;base64,${d.artifacts[0].base64}` : null;
    }));
    return results.filter(Boolean);
  }
  if (provider === "openai") {
    const results = await Promise.all(prompts.slice(0, 4).map(async (p) => {
      const r = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "dall-e-3", prompt: p.prompt, n: 1, size: "1024x1024", response_format: "b64_json" }),
      });
      const d = await r.json();
      return d.data?.[0]?.b64_json ? `data:image/png;base64,${d.data[0].b64_json}` : null;
    }));
    return results.filter(Boolean);
  }
  throw new Error("Provider não reconhecido");
}

// ─── Upload Zone ──────────────────────────────────────────────────────────────
function UploadZone({ label, icon, onFile, preview, multiple = false }) {
  const ref = useRef(); const [drag, setDrag] = useState(false);
  const handle = async (files) => {
    if (!files.length) return;
    if (multiple) {
      const arr = await Promise.all(Array.from(files).map(async (f) => ({
        file: f, preview: await toDataURL(f), base64: await toBase64(f), type: await detectMimeType(f),
      })));
      onFile(arr.slice(0, 5));
    } else {
      const f = files[0];
      onFile({ file: f, preview: await toDataURL(f), base64: await toBase64(f), type: await detectMimeType(f) });
    }
  };
  const hasPreview = preview && (Array.isArray(preview) ? preview.length > 0 : true);
  return (
    <div onClick={() => ref.current.click()}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); handle(e.dataTransfer.files); }}
      style={{ border: `2px dashed ${drag ? "#a78bfa" : hasPreview ? "#4ade80" : "#2d3748"}`, borderRadius: 16, padding: "28px 20px", cursor: "pointer", background: drag ? "rgba(167,139,250,0.08)" : hasPreview ? "rgba(74,222,128,0.04)" : "rgba(255,255,255,0.02)", transition: "all 0.2s", textAlign: "center", minHeight: 160, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8 }}>
      <input ref={ref} type="file" accept="image/*" multiple={multiple} style={{ display: "none" }} onChange={(e) => handle(e.target.files)} />
      {hasPreview ? <img src={Array.isArray(preview) ? preview[0].preview : preview} alt="preview" style={{ maxHeight: 110, maxWidth: "100%", borderRadius: 10, objectFit: "contain" }} />
        : <><span style={{ fontSize: 34 }}>{icon}</span><span style={{ color: "#6b7280", fontSize: 12 }}>{label}</span></>}
    </div>
  );
}

function Swatch({ color }) {
  return <div title={color} style={{ width: 28, height: 28, borderRadius: 6, background: color, border: "2px solid rgba(255,255,255,0.1)", flexShrink: 0 }} />;
}

function Spinner({ label, sub }) {
  return (
    <div style={{ textAlign: "center", padding: "48px 0" }}>
      <div style={{ width: 52, height: 52, borderRadius: "50%", border: "3px solid rgba(124,58,237,0.15)", borderTop: "3px solid #7c3aed", margin: "0 auto 18px", animation: "spin 0.85s linear infinite" }} />
      <div style={{ fontSize: 15, fontWeight: 600, color: "#a78bfa" }}>{label}</div>
      <div style={{ fontSize: 11, color: "#4b5563", marginTop: 6 }}>{sub}</div>
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function CreativeAIStudio() {
  const [provider, setProvider] = useState("puter");
  const [puterModel, setPuterModel] = useState("black-forest-labs/FLUX.1-schnell");
  const [apiKey, setApiKey] = useState("");
  const [showCfg, setShowCfg] = useState(false);
  const [product, setProduct] = useState(null);
  const [refs, setRefs] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [images, setImages] = useState([]);
  const [step, setStep] = useState("upload");
  const [error, setError] = useState("");
  const [lightbox, setLightbox] = useState(null);

  const canRun = product && refs.length > 0 && (provider === "puter" || apiKey);

  const run = useCallback(async () => {
    if (!canRun) return;
    setError(""); setImages([]); setAnalysis(null);
    try {
      setStep("analyzing");
      const result = await analyzeWithClaude(product.base64, product.type, refs);
      setAnalysis(result);
      setStep("generating");
      let imgs;
      if (provider === "puter") {
        imgs = await generateWithPuter(result.prompts, puterModel);
      } else {
        imgs = await generateWithCustomAPI(result.prompts, provider, apiKey);
      }
      setImages(imgs);
      setStep("done");
    } catch (e) {
      setError(e.message || "Erro desconhecido");
      setStep("upload");
    }
  }, [product, refs, provider, puterModel, apiKey, canRun]);

  const reset = () => { setProduct(null); setRefs([]); setAnalysis(null); setImages([]); setStep("upload"); setError(""); };
  const dl = (src, i) => { const a = document.createElement("a"); a.href = src; a.download = `criativo-v${i}.png`; a.click(); };

  const PROVIDERS = [
    { id: "puter", label: "Puter.js", badge: "GRÁTIS", desc: "Sem API key — usa conta Puter do usuário", color: "#4ade80" },
    { id: "together", label: "Together AI", badge: "FLUX Free", desc: "FLUX.1 Schnell gratuito", color: "#a78bfa" },
    { id: "stability", label: "Stability AI", badge: "SDXL", desc: "Stable Diffusion XL 1024px", color: "#f59e0b" },
    { id: "openai", label: "OpenAI", badge: "DALL-E 3", desc: "Melhor qualidade, mais caro", color: "#60a5fa" },
  ];

  const PUTER_MODELS = [
    "black-forest-labs/FLUX.1-schnell",
    "black-forest-labs/FLUX.1-dev",
    "black-forest-labs/FLUX.1.1-pro",
    "stabilityai/stable-diffusion-xl-base-1.0",
    "dall-e-3",
  ];

  return (
    <div style={{ minHeight: "100vh", background: "#07070f", fontFamily: "'Segoe UI', system-ui, sans-serif", color: "#f3f4f6" }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg) } } * { box-sizing: border-box; margin: 0; padding: 0; } ::-webkit-scrollbar { width: 4px; } ::-webkit-scrollbar-thumb { background: rgba(124,58,237,0.5); border-radius: 4px; } button:hover { opacity: 0.82; }`}</style>

      {/* Header */}
      <div style={{ background: "rgba(255,255,255,0.025)", borderBottom: "1px solid rgba(255,255,255,0.05)", padding: "16px 28px", display: "flex", alignItems: "center", justifyContent: "space-between", position: "sticky", top: 0, zIndex: 50, backdropFilter: "blur(14px)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, fontSize: 16, fontWeight: 700, background: "linear-gradient(135deg,#7c3aed,#4ade80)", display: "flex", alignItems: "center", justifyContent: "center" }}>✦</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16, letterSpacing: "-0.4px" }}>CreativeAI Studio</div>
            <div style={{ fontSize: 10, color: "#4b5563" }}>Claude Vision × Geração de Imagem</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setShowCfg(!showCfg)} style={{ background: showCfg ? "rgba(124,58,237,0.2)" : "rgba(255,255,255,0.05)", border: `1px solid ${showCfg ? "rgba(124,58,237,0.5)" : "rgba(255,255,255,0.08)"}`, borderRadius: 8, padding: "6px 14px", color: showCfg ? "#a78bfa" : "#9ca3af", cursor: "pointer", fontSize: 12 }}>⚙ API Config</button>
          {step === "done" && <button onClick={reset} style={{ background: "rgba(124,58,237,0.18)", border: "1px solid rgba(124,58,237,0.4)", borderRadius: 8, padding: "6px 16px", color: "#a78bfa", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>↺ Novo</button>}
        </div>
      </div>

      <div style={{ maxWidth: 1100, margin: "0 auto", padding: "28px 20px 60px" }}>

        {/* Config Panel */}
        {showCfg && (
          <div style={{ background: "rgba(124,58,237,0.07)", border: "1px solid rgba(124,58,237,0.25)", borderRadius: 16, padding: 20, marginBottom: 28 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#a78bfa", marginBottom: 16 }}>⚙ Configuração do Gerador de Imagens</div>

            {/* Provider selector */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8, marginBottom: 16 }}>
              {PROVIDERS.map((p) => (
                <div key={p.id} onClick={() => setProvider(p.id)} style={{ padding: "12px 10px", borderRadius: 10, cursor: "pointer", border: `2px solid ${provider === p.id ? p.color : "rgba(255,255,255,0.06)"}`, background: provider === p.id ? `rgba(${p.color},0.08)` : "rgba(255,255,255,0.02)", transition: "all 0.2s" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: provider === p.id ? p.color : "#9ca3af" }}>{p.label}</span>
                    <span style={{ fontSize: 9, background: provider === p.id ? p.color : "rgba(255,255,255,0.1)", color: provider === p.id ? "#000" : "#6b7280", borderRadius: 4, padding: "1px 5px", fontWeight: 700 }}>{p.badge}</span>
                  </div>
                  <div style={{ fontSize: 10, color: "#4b5563" }}>{p.desc}</div>
                </div>
              ))}
            </div>

            {/* Puter model selector */}
            {provider === "puter" && (
              <div>
                <div style={{ fontSize: 11, color: "#6b7280", marginBottom: 8 }}>Modelo (Puter.js — grátis, usuário faz login na conta deles)</div>
                <select value={puterModel} onChange={(e) => setPuterModel(e.target.value)} style={{ width: "100%", background: "rgba(0,0,0,0.4)", border: "1px solid rgba(124,58,237,0.3)", borderRadius: 8, padding: "10px 14px", color: "#f3f4f6", fontSize: 13, outline: "none" }}>
                  {PUTER_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <div style={{ fontSize: 11, color: "#4ade80", marginTop: 8 }}>✓ Sem API key necessária — o usuário usa os créditos da conta Puter.com deles</div>
              </div>
            )}

            {/* API Key for other providers */}
            {provider !== "puter" && (
              <div>
                <div style={{ fontSize: 11, color: "#6b7280", marginBottom: 8 }}>
                  {provider === "together" && "Together AI Key — fal.ai/dashboard ou together.xyz"}
                  {provider === "stability" && "Stability AI Key — platform.stability.ai"}
                  {provider === "openai" && "OpenAI Key — platform.openai.com/api-keys"}
                </div>
                <input type="password" placeholder="Cole sua API key aqui..." value={apiKey} onChange={(e) => setApiKey(e.target.value)}
                  style={{ width: "100%", background: "rgba(0,0,0,0.4)", border: "1px solid rgba(124,58,237,0.35)", borderRadius: 8, padding: "10px 14px", color: "#f3f4f6", fontSize: 13, outline: "none" }} />
              </div>
            )}

            <button onClick={() => setShowCfg(false)} style={{ marginTop: 14, background: "linear-gradient(135deg,#7c3aed,#4ade80)", border: "none", borderRadius: 8, padding: "10px 24px", color: "white", cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
              ✓ Salvar e Fechar
            </button>
          </div>
        )}

        {/* Active provider badge */}
        {!showCfg && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 20 }}>
            <span style={{ fontSize: 11, color: "#4b5563" }}>Gerador ativo:</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: PROVIDERS.find(p => p.id === provider)?.color, background: "rgba(255,255,255,0.04)", border: `1px solid ${PROVIDERS.find(p => p.id === provider)?.color}40`, borderRadius: 6, padding: "2px 10px" }}>
              {PROVIDERS.find(p => p.id === provider)?.label} — {PROVIDERS.find(p => p.id === provider)?.badge}
            </span>
            {provider === "puter" && <span style={{ fontSize: 10, color: "#4ade80" }}>✓ Sem API key</span>}
          </div>
        )}

        {/* Error */}
        {error && <div style={{ background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 12, padding: "14px 18px", marginBottom: 24, color: "#f87171", fontSize: 13 }}>⚠ {error}</div>}

        {/* Upload */}
        {step !== "done" && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 24 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#a78bfa", letterSpacing: 1.5, textTransform: "uppercase", marginBottom: 10 }}>01 — Foto do Produto</div>
                <UploadZone label="Clique ou arraste a foto do produto" icon="📦" onFile={setProduct} preview={product?.preview} />
                {product && <div style={{ fontSize: 11, color: "#4ade80", marginTop: 6 }}>✓ {product.file.name}</div>}
              </div>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#f59e0b", letterSpacing: 1.5, textTransform: "uppercase", marginBottom: 10 }}>02 — Referências ({refs.length}/5)</div>
                <UploadZone label="Arraste imagens de referência (até 5)" icon="🎨" onFile={setRefs} preview={refs.length > 0 ? refs : null} multiple />
                {refs.length > 0 && (
                  <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    {refs.map((r, i) => (
                      <div key={i} style={{ position: "relative" }}>
                        <img src={r.preview} alt="" style={{ width: 44, height: 44, borderRadius: 8, objectFit: "cover", border: "2px solid rgba(245,158,11,0.35)" }} />
                        <button onClick={(e) => { e.stopPropagation(); setRefs(refs.filter((_, j) => j !== i)); }} style={{ position: "absolute", top: -5, right: -5, width: 16, height: 16, borderRadius: "50%", background: "#ef4444", border: "none", color: "white", fontSize: 9, cursor: "pointer", lineHeight: "16px", textAlign: "center" }}>✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {step === "analyzing" && <Spinner label="🔍 Claude analisando e gerando prompts..." sub="Identificando estilo, cores e atmosfera das referências" />}
            {step === "generating" && <Spinner label={`🎨 ${PROVIDERS.find(p => p.id === provider)?.label} gerando 4 imagens...`} sub="Renderizando cenas em alta resolução — pode levar 30-60s" />}

            {step === "upload" && (
              <div style={{ textAlign: "center", paddingTop: 8 }}>
                <button onClick={run} disabled={!canRun} style={{ background: canRun ? "linear-gradient(135deg,#7c3aed,#4ade80)" : "rgba(255,255,255,0.05)", border: "none", borderRadius: 14, padding: "14px 52px", color: canRun ? "white" : "#374151", fontSize: 15, fontWeight: 700, cursor: canRun ? "pointer" : "not-allowed", boxShadow: canRun ? "0 0 40px rgba(124,58,237,0.3)" : "none" }}>
                  {!product ? "📦 Adicione a foto do produto" : refs.length === 0 ? "🎨 Adicione referências" : !canRun ? "⚙ Configure a API Key" : "✦ Gerar 4 Criativos com IA"}
                </button>
                {canRun && <div style={{ fontSize: 11, color: "#374151", marginTop: 8 }}>Claude analisa → gera prompts → {PROVIDERS.find(p => p.id === provider)?.label} cria 4 imagens</div>}
              </div>
            )}
          </>
        )}

        {/* Results */}
        {step === "done" && analysis && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", gap: 24, alignItems: "start" }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#4ade80", letterSpacing: 1.5, textTransform: "uppercase", marginBottom: 16 }}>✦ 4 Criativos Gerados</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                {images.map((img, i) => (
                  <div key={i} style={{ borderRadius: 14, overflow: "hidden", cursor: "zoom-in", border: "1px solid rgba(74,222,128,0.12)", position: "relative", transition: "transform 0.2s, box-shadow 0.2s" }}
                    onMouseEnter={(e) => { e.currentTarget.style.transform = "scale(1.015)"; e.currentTarget.style.boxShadow = "0 0 28px rgba(74,222,128,0.18)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.transform = "scale(1)"; e.currentTarget.style.boxShadow = "none"; }}
                    onClick={() => setLightbox({ img, idx: i })}>
                    <img src={img} alt="" style={{ width: "100%", display: "block" }} />
                    <div style={{ position: "absolute", top: 8, left: 8, background: "rgba(0,0,0,0.65)", borderRadius: 6, padding: "2px 8px", fontSize: 10, fontWeight: 700, color: "#4ade80" }}>V{i + 1}</div>
                    <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "linear-gradient(transparent, rgba(0,0,0,0.8))", padding: "20px 10px 8px" }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: "white" }}>{analysis.prompts?.[i]?.headline}</div>
                      <div style={{ fontSize: 9, color: "#9ca3af", marginTop: 2 }}>{analysis.prompts?.[i]?.scene}</div>
                    </div>
                    <button onClick={(e) => { e.stopPropagation(); dl(img, i + 1); }} style={{ position: "absolute", top: 8, right: 8, background: "rgba(0,0,0,0.65)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 6, padding: "3px 8px", fontSize: 10, color: "white", cursor: "pointer" }}>⬇</button>
                  </div>
                ))}
              </div>
            </div>

            {/* Analysis */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#f59e0b", letterSpacing: 1.5, textTransform: "uppercase" }}>🔍 Análise do Claude</div>
              {[{ label: "Mood", value: analysis.mood, accent: "#f59e0b" }, { label: "Estilo", value: analysis.style_analysis, accent: "#a78bfa" }, { label: "💡 Composição", value: analysis.composition_tip, accent: "#4ade80" }].map(({ label, value, accent }) => (
                <div key={label} style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 12, padding: 14 }}>
                  <div style={{ fontSize: 10, color: accent, fontWeight: 700, marginBottom: 6, textTransform: "uppercase", letterSpacing: 1 }}>{label}</div>
                  <div style={{ fontSize: 12, color: "#d1d5db", lineHeight: 1.65 }}>{value}</div>
                </div>
              ))}
              <div style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 12, padding: 14 }}>
                <div style={{ fontSize: 10, color: "#9ca3af", fontWeight: 700, marginBottom: 10, textTransform: "uppercase", letterSpacing: 1 }}>Paleta</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{analysis.color_palette?.map((c, i) => <Swatch key={i} color={c} />)}</div>
              </div>
              <div style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 12, padding: 14 }}>
                <div style={{ fontSize: 10, color: "#9ca3af", fontWeight: 700, marginBottom: 8, textTransform: "uppercase", letterSpacing: 1 }}>Prompts Gerados</div>
                {analysis.prompts?.map((p, i) => (
                  <div key={i} style={{ marginBottom: 8, paddingBottom: 8, borderBottom: i < 3 ? "1px solid rgba(255,255,255,0.05)" : "none" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                      <span style={{ fontSize: 10, fontWeight: 700, color: "#4ade80" }}>V{i + 1} — {p.headline}</span>
                      <button onClick={() => navigator.clipboard.writeText(p.prompt)} style={{ background: "rgba(124,58,237,0.2)", border: "1px solid rgba(124,58,237,0.3)", borderRadius: 4, padding: "1px 7px", color: "#a78bfa", cursor: "pointer", fontSize: 9 }}>📋</button>
                    </div>
                    <div style={{ fontSize: 9, color: "#6b7280", lineHeight: 1.6, fontFamily: "monospace", maxHeight: 50, overflowY: "auto" }}>{p.prompt}</div>
                  </div>
                ))}
              </div>
              <button onClick={reset} style={{ background: "linear-gradient(135deg,#7c3aed,#4ade80)", border: "none", borderRadius: 10, padding: 12, color: "white", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>✦ Gerar Novo Criativo</button>
            </div>
          </div>
        )}
      </div>

      {lightbox && (
        <div onClick={() => setLightbox(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.93)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, cursor: "zoom-out" }}>
          <img src={lightbox.img} alt="" style={{ maxWidth: "88vw", maxHeight: "88vh", borderRadius: 16 }} />
          <button onClick={(e) => { e.stopPropagation(); dl(lightbox.img, lightbox.idx + 1); }} style={{ position: "fixed", bottom: 28, left: "50%", transform: "translateX(-50%)", background: "rgba(124,58,237,0.9)", border: "none", borderRadius: 10, padding: "10px 26px", color: "white", cursor: "pointer", fontSize: 13, fontWeight: 600 }}>⬇ Baixar em alta resolução</button>
        </div>
      )}
    </div>
  );
}
