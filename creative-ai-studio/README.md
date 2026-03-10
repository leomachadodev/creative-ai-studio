# ✦ CreativeAI Studio


Gerador de criativos publicitários usando Claude Vision + IA de imagem.

## Como subir na Vercel (5 minutos)

### Pré-requisitos
- Conta gratuita em [vercel.com](https://vercel.com)
- Conta gratuita em [puter.com](https://puter.com) (para geração gratuita)

### Passo 1 — Instalar Vercel CLI
```bash
npm install -g vercel
```

### Passo 2 — Entrar na sua conta
```bash
vercel login
```

### Passo 3 — Fazer deploy
```bash
cd creative-ai-studio
vercel --prod
```

Pronto! A Vercel vai te dar um link como:
`https://creative-ai-studio-xxx.vercel.app`

---

## Como usar o app

1. Acesse o link gerado pela Vercel
2. Clique em **⚙ API Config** 
3. Selecione o gerador:
   - **Puter.js** → grátis, sem API key (recomendado para testar)
   - **Together AI** → FLUX gratuito com key
   - **Stability AI** → SDXL com key
   - **OpenAI** → DALL-E 3 com key
4. Suba a foto do produto
5. Suba 1-5 imagens de referência
6. Clique em **Gerar 4 Criativos**

---

## Geradores disponíveis

| Gerador | API Key | Custo | Modelo |
|---------|---------|-------|--------|
| Puter.js | ❌ Não precisa | Grátis | FLUX Schnell/Dev/Pro |
| Together AI | ✅ Sim | FLUX Free | FLUX.1 Schnell |
| Stability AI | ✅ Sim | ~$0.002/img | SDXL |
| OpenAI | ✅ Sim | ~$0.04/img | DALL-E 3 |

---

## Tecnologias
- React 18 + Vite
- Claude Vision (análise e prompts)
- Puter.js / Together AI / Stability AI / OpenAI (geração)
