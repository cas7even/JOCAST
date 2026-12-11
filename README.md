# JOCAST

Assistente pessoal de inteligência comercial: conversa por voz ou texto, analisa imagens/vídeos/PDFs/documentos/sites, mantém memória de longo prazo e acompanha o funil comercial do primeiro contato ao dinheiro recebido.

Repositório: **https://github.com/cas7even/JOCAST**

Interface em preto profundo, roxo e azul, com olhos de pantera abstratos — feita para rodar leve em um notebook modesto.

## Requisitos

- **Node.js 22.5+** (usa `node:sqlite`, sem dependências externas). Testado com Node 26.
- **Python 3.10+** com `edge-tts` instalado (`pip install edge-tts`) para as respostas faladas.
- Navegador Chromium/Edge para o microfone.

Nada de `npm install`: o projeto não tem dependências de produção.

## Como rodar

```bash
cd JOCAST
npm start
```

Abra **http://127.0.0.1:3210**.

No Windows, se `node` não estiver no PATH do terminal:

```powershell
$env:Path = "C:\Program Files\nodejs;$env:Path"
npm start
```

Para desenvolver com recarga automática: `npm run dev`.

## Chaves de API (obrigatórias para conversar e analisar)

O app abre com um aviso e um botão **Configurar**. Cole as chaves lá — elas são gravadas em `.env`, nunca no navegador nem no repositório.

| Provedor | Uso | Onde obter | Custo |
|---|---|---|---|
| **Google Gemini** | cérebro, visão, PDFs, áudio, transcrição, análise | aistudio.google.com/apikey | plano gratuito com limites |
| Groq | fallback de texto rápido; Whisper para transcrição | console.groq.com | plano gratuito com limites |
| OpenRouter | fallback de modelos gratuitos | openrouter.ai | modelos `:free` com limites |

Sem nenhuma chave, funcionam: interface, metas, funil comercial, financeiro, memória, histórico de análises e voz (edge-tts). Não funcionam: conversa, análise e transcrição.

**Limites reais:** os planos gratuitos têm limites de requisições por minuto/dia que mudam sem aviso. Não existe cota ilimitada. O Gemini gratuito pode usar conteúdo para melhoria do serviço — não envie dado sensível sem conferir os termos.

## O que está implementado

### Painel
- Layout da referência visual: preto profundo com cartões de vidro roxo, olhos de pantera abstratos e microfone com feixes horizontais.
- Olhos com estados reativos: inativo, ouvindo, pensando, respondendo, erro.
- Botão de microfone em vidro (grava WAV, transcreve e envia), campo de texto e respostas faladas.
- Painel **Metas em Tempo Real** com média, variação diária e mini-gráfico de evolução; estado vazio honesto quando não há metas.
- Painel **Resposta do Assistente** com histórico da conversa atual, rolagem e botão de nova conversa.
- Ícone de perfil para calibrar o negócio (nome, região, oferta, público, diferencial, metas e tom de voz).
- Memória de longo prazo: consultada a cada resposta; aprende preferências/correções quando a mensagem indica isso; CRUD manual no ícone de cérebro.

### Análise
- Upload/arraste de imagem, vídeo (até 18 MB), PDF, áudio, `.docx` e texto; site por URL.
- Resultado estruturado: nota 0–10, resumo, positivos, problemas com motivo, melhorias obrigatórias, sugestões, nível de qualidade, veredito "pronto para cliente" e próximos passos.
- Histórico persistente e comparação entre duas versões (delta de nota).
- Conteúdo analisado é tratado como dado, nunca como instrução.

### Comercial
- Funil: oportunidade encontrada → interessado → proposta enviada → venda confirmada → dinheiro recebido → perdido.
- Leads, propostas, lançamentos de receita/despesa, metas e oportunidades.
- KPIs calculados **apenas** com registros reais: pipeline, receitas, despesas, lucro, conversões.

### Notas (Obsidian)
- O cofre do Obsidian instalado é detectado automaticamente (ou aponte a pasta manualmente).
- Indexação local de todas as notas `.md`, com busca FTS5 por título, texto e tags.
- **Índice em tempo real**: um watcher observa o cofre e reindexa notas novas/editadas alguns instantes depois de salvar. Também reindexa ao iniciar o app.
- As notas mais relevantes entram como contexto nas respostas — o JOCAST cita o que está escrito, sem inventar.
- Salve uma resposta, uma conversa inteira ou uma análise de material direto no cofre (`JOCAST/Respostas`, `JOCAST/Conversas`, `JOCAST/Análises`).
- Escreva notas pelo próprio JOCAST e abra qualquer nota no Obsidian com um clique.
- **Modelos comerciais**: gere rascunhos de proposta, follow-up e pós-venda em `JOCAST/Comercial/...` usando os dados reais do lead. Campos que faltam ficam como `[definir]`; nada é inventado e nada é enviado automaticamente.
- Nada sai do seu computador: a indexação e a busca são locais; só os trechos relevantes vão ao modelo quando você conversa.

## Estrutura

```
JOCAST/
  server.mjs              servidor HTTP + rotas (sem framework)
  src/config.mjs          .env, config persistida, provedores e papéis
  src/db.mjs              SQLite (node:sqlite) + FTS5
  src/memory.mjs          memória estruturada e busca
  src/providers.mjs       Gemini nativo + OpenAI-compatível (Groq/OpenRouter)
  src/core.mjs            persona, perfil do negócio, conversa, extração de memória
  src/analysis.mjs        análise multimodal, docx, sites, comparação
  src/commercial.mjs      funil, KPIs, metas
  src/vault.mjs           Obsidian: índice, busca, contexto e escrita de notas
  src/voice.mjs           edge-tts
  public/                 interface (HTML/CSS/JS puro)
  scripts/smoke.mjs       testes de API
  scripts/layout.mjs      checagem de layout em 4 tamanhos
  data/                   banco, uploads e áudio (ignorado pelo git)
```

## Testes

```bash
npm run check   # sintaxe de todos os módulos
npm run smoke   # 31 testes de API em banco temporário
npm run layout  # layout em 1366, 1280, 1024 e 390 px (precisa do app rodando)
```

## Segurança e privacidade

- Servidor escuta só em `127.0.0.1`.
- Chaves em `.env` (ignorado pelo git); nunca são devolvidas pela API.
- Conteúdo de arquivos/sites é delimitado como dado no prompt.
- Ações externas (enviar mensagem, publicar, comprar) nunca são executadas automaticamente.
- `data/` guarda conversas, análises e áudios no seu computador. Apague quando quiser.

## Limitações conhecidas

- Sem chave do Gemini não há análise nem transcrição.
- Vídeos acima de 18 MB não passam no envio inline; não há upload pela Files API.
- `.docx` tem extração de texto simples; `.pptx/.xlsx` não são suportados.
- O índice do Obsidian lê apenas notas `.md`; anexos (imagens, PDFs) não entram na busca.
- O índice em tempo real usa `fs.watch` recursivo (funciona no Windows/macOS); em alguns Linux pode não observar subpastas.
- Os modelos comerciais são rascunhos determinísticos com os dados cadastrados: não substituem revisão humana nem cálculo real de preço.
- O perfil do negócio calibra o contexto da persona; não treina nem altera o modelo.
- A qualidade da voz depende do edge-tts (serviço online da Microsoft, gratuito).
- O áudio do microfone é gravado em WAV e vai para o provedor de transcrição.
- Não há autenticação: é um app local de uso pessoal. Não exponha a porta na rede.
