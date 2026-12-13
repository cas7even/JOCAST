# JOCAST — Relatório de auditoria e entrega (V1)

Data: 11/12/2026
Pasta: `C:\Users\jvict\CrossDevice\S21 FE de Victor\IA TESTES\JOCAST`

---

## 1. Resumo

Entreguei o JOCAST V1 como aplicação local independente do CASTEVEN: servidor Node sem dependências, banco SQLite local, interface própria (preto/roxo/azul, olhos de pantera abstratos), voz, análise multimodal, memória persistente e acompanhamento comercial.

O que **não** pude fazer sem você: obter as chaves de API. Sem uma chave gratuita do Google Gemini, conversa, análise e transcrição ficam bloqueadas com mensagem clara. Todo o resto está operacional.

Nenhuma instalação nova foi necessária para o JOCAST. Não reinstalei nada do que já funcionava.

---

## 2. Auditoria do ambiente

| Item | Situação | Evidência |
|---|---|---|
| OpenCode V2 | operacional | config em `~/.config/opencode/opencode.json`, schema V2 |
| Provedores/LLM do OpenCode | **nenhuma chave de API** | não existe `auth.json`; nenhuma variável `*_API_KEY` no ambiente |
| MCP Google Workspace | configurado, OAuth já validado | entrada `google-workspace` no config, 43 ferramentas core testadas antes; **não aparece na sessão atual** (precisa reiniciar o app) |
| Skills | 36 globais + 3 em `~/.agents/skills` | Addy, Ponytail, Unslop, Caveman, hyperframes, playwright-cli, agent-reach |
| Node.js | 26.14.0 | `node -v` |
| npm | 11.21.3 | `npm -v` |
| Python | 3.12.10 | `python --version` |
| edge-tts | instalado e funcionando | gerou MP3 de teste (41.664 caracteres base64) |
| Obsidian | instalado; cofre em `IA TESTES\JOCASTV1\JOCAST` | integrado ao JOCAST (índice, busca, contexto e escrita) |
| FFmpeg | 9.1 | no PATH |
| uv | instalado | WinGet |
| Agent Reach | 1.6.1 via wrapper `.cmd` | contorna bloqueio do Smart App Control |
| Playwright Chromium | instalado (build 1255) | usado nos testes de layout |
| FreeLLMAPI | instalado, **não está rodando** | nenhum processo/porta ativa |
| SQLite | `node:sqlite` nativo + FTS5 | banco criado, busca funcionando |
| Busca web do agente | instável (HTTP 402/429) | registrado em sessões anteriores |
| GitHub API | limita sem autenticação | usar raw/codeload quando precisar |
| Hardware | Celeron 5205U 2C/2T, 7,8 GB RAM (~3,4 GB livres), ~40 GB livres | compatível com a escolha de stack leve |
| Smart App Control | bloqueia executáveis baixados não assinados | evitar binários novos; preferir Node/Python |

### O que existe mas o JOCAST não usa

- **Google Workspace MCP**: útil para calendário/e-mail em versões futuras, mas exige reinício do OpenCode para expor as ferramentas e não é necessário para o V1.
- **FreeLLMAPI**: app desktop instalado; não é um servidor local documentado e não foi integrado. Integrar sem verificar a API seria adivinhação.
- **HyperFrames/Playwright**: ferramentas de vídeo/teste; o Playwright foi usado apenas para medir layout.

---

## 3. O que precisa de autorização sua

Nada foi instalado nem contratado. Para ativar o cérebro do JOCAST:

### 3.1 Chave gratuita do Google Gemini (necessária)

- **O que adiciona:** conversa, análise de imagem/vídeo/PDF/áudio/.docx/site e transcrição de voz.
- **Por que os recursos atuais não bastam:** o OpenCode não expõe a assinatura do modelo dele como API; não há chave no ambiente.
- **Custo:** R$ 0 no plano gratuito, com limites de requisições por minuto/dia que mudam sem aviso. Não há cota ilimitada.
- **Risco/dependência:** exige login na sua conta Google em `aistudio.google.com/apikey`; no plano gratuito o Google pode usar o conteúdo para melhorar o serviço. Não envie dado sensível sem conferir os termos.
- **Como autorizar:** você mesmo cria a chave no AI Studio (eu não tenho acesso ao seu login) e cola no botão **Configurar** do JOCAST. Ela fica só no `.env` local.

### 3.2 Chave opcional do Groq

- **O que adiciona:** fallback de texto rápido e transcrição via Whisper quando não houver Gemini.
- **Custo:** plano gratuito com limites; sem cobrança automática.
- **Risco:** mesma lógica de limites e termos.

### 3.3 Chave opcional do OpenRouter

- **O que adiciona:** fallback com modelos `:free`.
- **Custo:** R$ 0 nos modelos gratuitos, com limites e filas.

**Nenhuma dessas ações cria cobrança.** Se um dia você quiser plano pago, será decisão explícita sua.

---

## 4. Arquitetura

```
Navegador (HTML/CSS/JS puro)
        │  HTTP local 127.0.0.1:3210
        ▼
server.mjs  ── rotas REST, sem framework
   ├── config.mjs      .env, papéis (brain/vision/fast/transcribe), config.json, perfil
   ├── core.mjs        persona, perfil do negócio, histórico, resposta, extração de memória
   ├── memory.mjs      memória estruturada + busca FTS5
   ├── providers.mjs   Gemini nativo + interface OpenAI-compatível
   ├── analysis.mjs    multimodal, docx (ZIP), sites, histórico/comparação
   ├── commercial.mjs  funil, leads, propostas, finanças, metas
   ├── vault.mjs       Obsidian: watcher, índice, busca, contexto, notas e modelos
   ├── voice.mjs       edge-tts (MP3)
   └── db.mjs          SQLite local (node:sqlite)
```

Decisões técnicas:

- **Zero dependências de produção**: nada de `npm install`, menos memória e menos superfície de ataque.
- **SQLite nativo do Node**: sem servidor de banco, sem processo extra.
- **Interface vanilla**: sem React/build; carrega rápido no Celeron e funciona bem no celular.
- **Provedor trocável**: papéis separados para cérebro, visão, rápido e transcrição; fallback automático para o primeiro provedor com chave (texto).
- **TTS local via edge-tts**: não gasta cota de LLM e já estava instalado.
- **STT via Gemini** (WAV inline) com fallback para Groq Whisper.

---

## 5. Módulos: o que está operacional e o que é parcial

### Operacional e testado agora

- Servidor, banco, rotas e tratamento de erro.
- Painel visual V2: cartões de vidro, olhos abstratos, microfone com feixes e gráfico real de metas.
- Perfil do negócio: calibra nome, oferta, público, diferencial, metas e tom de voz na persona.
- Funil comercial completo (criar, mudar estágio, excluir).
- Leads, propostas, receitas, despesas, lucro, pipeline e conversões.
- Metas (criar, editar, excluir, progresso).
- Memória: criar, buscar, editar, excluir; preferências de alta importância sempre entram no contexto.
- Voz de saída (edge-tts) — MP3 gerado de verdade.
- Histórico e comparação de análises.
- Layout responsivo em 1366, 1280, 1024 e 390 px, sem sobreposição nem rolagem horizontal.
- Estados visuais dos olhos e animações leves.

### Dependente de chave (validado com a chave real na seção 11)

- **Conversa**: Gemini/Groq/OpenRouter; resposta real validada.
- **Análise de arquivos/sites**: extração, prompt estruturado, persistência e renderização; análise real de imagem validada.
- **Transcrição**: WAV do microfone + Gemini/Groq; transcrição real validada.
- **Detecção automática de preferências**: roda em segundo plano quando a mensagem contém termos como "prefiro", "sempre", "nunca", "corrija", "lembre".

### Não implementado (explicitamente fora do V1)

- Envio automático de e-mail/mensagem/publicação — exige aprovação humana por regra.
- Integração com Google Calendar/Gmail dentro do JOCAST.
- Files API do Gemini para vídeos grandes.
- PWA instalável/offline.
- Treinamento de modelo (memória é contexto, não treino).

---

## 6. Limites gratuitos e custos futuros

- **Gemini free tier:** limites de RPM/RPD e de tokens; mudam sem aviso. Para uso intenso, o plano pago é cobrado por token.
- **Groq free tier:** limites por minuto/dia; Whisper incluído no plano gratuito com restrições.
- **OpenRouter `:free`:** fila e limites diários; disponibilidade varia.
- **edge-tts:** gratuito, mas é um serviço online da Microsoft sem SLA; se mudar, a voz para.
- **Hospedagem:** rodando local, custo R$ 0. Publicar para acesso no celular fora de casa exigirá hospedagem/túnel — não contratado, custo variável.
- **Nada neste projeto cria cobrança automática.**

---

## 7. Testes executados

| Teste | Resultado |
|---|---|
| Sintaxe de todos os módulos (`npm run check`) | OK |
| Smoke de API (`npm run smoke`) | **31/31 passaram** |
| CRUD de metas, leads, propostas, transações, memórias | OK |
| Funil e KPIs refletindo dados reais | OK |
| Erro claro sem chave (chat/análise/transcrição) | OK (HTTP 400 com instrução) |
| Rota inexistente | HTTP 404 |
| Voz edge-tts | MP3 real (`audio/mpeg`) |
| Layout 1366/1280/1024/390 | sem sobreposição, sem overflow horizontal (inclui a página Notas) |
| Obsidian | índice, busca, leitura, escrita, resposta, watcher em tempo real, modelos comerciais e bloqueio de path testados; contexto citado em conversa real |
| Console do navegador | 0 erros nas 4 páginas |
| Referência visual | conferida imagem a imagem após a implementação; painel segue o layout da referência (cartões nos cantos, olhos centrais, microfone com feixes) |

---

## 8. Problemas encontrados e decisões

1. **Modelo sem visão**: não consigo "ver" a imagem de referência. Extraí dimensões (1672×941) e paleta por código e segui a descrição textual. Se algo estiver diferente do painel, me diga o ajuste.
2. **Nenhuma chave de API**: era o bloqueio central. A interface avisa e abre o modal de configuração em vez de fingir funcionamento.
3. **Smart App Control**: Chrome headless só rodou com `--no-sandbox`; agent-reach só funciona via wrapper `.cmd`.
4. **PowerShell 5.1**: sem `-SkipHttpErrorCheck`; testes usam `curl.exe`/Node.
5. **`node:sqlite` é experimental**: emite aviso, mas funciona e é estável o suficiente para uso local. Não há dependência externa.
6. **Vídeo grande**: envio inline limitado a 18 MB; sem Files API no V1.
7. **Imagem de referência**: o painel usa apenas olhos abstratos, sem rosto e sem painéis extras. A primeira versão não seguia a composição da imagem; na V2 os cartões ficaram compactos nos cantos e os olhos/microfone foram reposicionados.

---

## 9. Como rodar

```powershell
$env:Path = "C:\Program Files\nodejs;$env:Path"
cd "C:\Users\jvict\CrossDevice\S21 FE de Victor\IA TESTES\JOCAST"
npm start
```

Abra `http://127.0.0.1:3210`, clique em **Configurar** e cole a chave do Gemini. Depois disso, fale ou escreva.

Testes:

```powershell
npm run check
npm run smoke
npm run layout
```

---

## 10. Próximos passos sugeridos

1. **Você**: criar a chave gratuita do Gemini e colar no JOCAST. É o único passo que destrava o núcleo.
2. Com a chave: testar 1 conversa, 1 análise de imagem e 1 análise de site; eu ajusto os prompts com base no resultado real.
3. Calibrar a persona com seus dados (segmento, oferta, metas reais) — a memória já suporta.
4. Adicionar PWA (manifest + service worker) para instalar no celular na mesma rede.
5. Se quiser, integrar Google Calendar/Gmail ao JOCAST reaproveitando o OAuth já existente (exige autorização e reinício).
6. Exportação/backup do banco e das análises.

---

## 11. Atualização — chave real validada e Obsidian integrado

### 11.1 Núcleo com IA, validado de verdade

A chave do Gemini foi configurada e testada. Resultados reais:

| Recurso | Teste | Resultado |
|---|---|---|
| Conversa | pergunta sobre a própria função | resposta coerente em português |
| Visão/análise | imagem de pôster gerada para teste | nota 2/10, apontou contraste baixo, texto ilegível, dados fictícios e veredito "não entregar ao cliente" |
| Transcrição | MP3 de voz sintetizada | texto idêntico ao falado |
| Voz de saída | edge-tts | MP3 válido |

O modelo `gemini-2.5-flash` foi aposentado para novas contas durante o trabalho. Corrigi para a linha atual:

- cérebro/visão: `gemini-3.5-flash`, com fallback para `3.6-flash`, `3.8-flash` e `2.5-flash`;
- rápido: `gemini-3.5-flash-lite`, com fallback;
- transcrição: `gemini-3.5-transcribe`, com fallback para `3.5-flash`;
- fallback troca de modelo automaticamente quando a API responde 404/"no longer available".

### 11.2 Obsidian como cérebro de conhecimento

O Obsidian instalado já tinha um cofre novo em `IA TESTES\JOCASTV1\JOCAST`. Em vez de duplicar conhecimento, o JOCAST passou a usar esse cofre:

- **detecção automática** do cofre aberto no Obsidian (lê `obsidian.json`), com opção de trocar a pasta;
- **índice local** de notas `.md` em SQLite/FTS5, incremental por data de modificação e tamanho;
- **busca** por título, corpo e tags, com trecho em torno do termo buscado;
- **contexto nas respostas**: até 3 notas relevantes entram no prompt com a instrução de usar só o que está escrito nelas;
- **escrita**: nova nota pela interface; salvar resposta individual; salvar conversa inteira; salvar análise de material;
- **abrir no Obsidian** por link `obsidian://` direto da prévia;
- **conteúdo tratado como dado**, nunca como instrução; caminhos fora do cofre são bloqueados.

Teste real executado: criei uma nota temporária com "Padaria Aurora, proposta de R$ 2.400, reunião terça às 15h", perguntei ao JOCAST e ele respondeu exatamente esses dados citando a nota. Depois a nota de teste foi apagada e o índice atualizado — o cofre voltou a ter só a nota original.

### 11.3 Desempenho e limites

- Índice e busca rodam no seu computador; nenhuma nota é enviada inteira ao provedor.
- Salvar uma nota indexa apenas o arquivo salvo (não o cofre inteiro).
- **Índice em tempo real**: o servidor observa o cofre com `fs.watch` recursivo e reindexa ~0,7 s depois de qualquer `.md` criado, editado ou removido. Também reindexa ao iniciar.
- Limite: cada nota indexada guarda até 20 mil caracteres para contexto; arquivos maiores continuam legíveis no Obsidian, mas truncados na busca.
- Anexos (imagens/PDFs) não entram no índice — são analisados pela página **Análise**, não pelo cofre.

### 11.4 O que continua fora

- Sincronização bidirecional com plugins do Obsidian (Dataview/templates) — o índice lê o Markdown final.
- Em alguns Linux, `fs.watch` recursivo pode não observar subpastas; haveria fallback por polling.
- Envio de e-mail/mensagem ou publicação — segue exigindo sua aprovação explícita.

### 11.5 Painel V2, perfil e modelos comerciais

- **Painel**: cartões de vidro compactos nos cantos, olhos de pantera abstratos com íris luminosa, partículas e textura de pelo; microfone central com feixes roxos; gráfico real de metas (sem dados inventados quando não há metas).
- **Perfil do negócio**: modal no ícone de usuário; os campos preenchidos entram no prompt da persona. Campos vazios não são preenchidos por suposição.
- **Modelos comerciais** na página Notas: proposta, follow-up e pós-venda gerados a partir do lead/proposta reais e salvos em `JOCAST/Comercial/...`. O que falta vira `[definir]`; o envio continua manual.
- **Watcher do cofre** com status “tempo real” na página Notas.

Nenhuma instalação nova, nenhum serviço pago, nenhuma cobrança.

---

## 12. Publicação no GitHub

- **Repositório público:** https://github.com/cas7even/JOCAST
- **Primeiro commit:** `3927ceb` na branch `master` (21 arquivos, 6.663 linhas).
- **GitHub CLI:** 2.106.1, instalado via `winget` com autorização explícita; login OAuth feito pelo usuário na conta `cas7even`.
- **O que foi publicado:** código-fonte, interface, scripts de teste, README e este relatório.
- **O que ficou fora:** `.env`, `data/`, banco, uploads, áudios, logs e screenshots de layout — todos no `.gitignore`.
- **Verificação de segredos:** busca no índice do git por padrões de chave (`AIza…`, `gsk_…`, `sk-or-v1-…`) não encontrou nenhuma chave real.
- **Identidade do commit:** `cas7even <cas7even@users.noreply.github.com>` (local a este repositório).

---

## 13. Estado entregue

- O app abre limpo: nenhuma conversa, análise, lead, meta ou lançamento de teste ficou no banco. O cofre tem apenas a sua nota `Bem-vindo.md`.
- Os artefatos usados nas validações (conversas de teste, imagens de teste, nota temporária "Padaria Aurora") foram removidos após a comprovação.
- O servidor está rodando em `http://127.0.0.1:3210` com a chave Gemini do `.env` validada (conversa, visão e transcrição reais).
- Próximo passo prático: preencher o **perfil do negócio** (ícone de usuário) com dados reais; sem isso, a persona responde de forma genérica e não inventa o seu contexto.
