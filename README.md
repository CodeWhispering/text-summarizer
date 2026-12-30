![Resumidor de Textos com IA](.github/banner.png)

# Resumidor de Textos com IA

[![Testes](https://github.com/CodeWhispering/text-summarizer/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/text-summarizer/actions/workflows/testes.yml)

Cole um texto ou abra um arquivo **.txt, .md ou .pdf**, escolha o formato (**curto**, **tópicos** ou **executivo**) e receba o resumo sendo escrito em tempo real. Textos longos demais para uma chamada só são **divididos em partes**: cada parte é lida separadamente e depois tudo é juntado. Funciona com a API da **Anthropic**, com **qualquer API compatível com a da OpenAI** ou com modelos locais pelo **Ollama**. A interface é JavaScript puro com Vite; o servidor é Node.js com SQLite, sem SDK de IA.

![Resumo executivo de um texto em 3 partes](screenshots/desktop.png)

> As capturas são do **modo demonstração**: quem responde é um servidor local que imita a API, sem IA (a tela avisa numa faixa). Por isso o "resumo" das imagens é só a primeira frase de cada parágrafo.

## O que ele faz

- **Três formatos**:
  - **curto**: um parágrafo;
  - **tópicos**: de 5 a 10 itens, do mais importante para o menos;
  - **executivo**: com as seções “Em uma frase”, “Pontos principais”, “Números e datas” e “Próximos passos”.

  Dá para escolher o **idioma do resumo** (português, inglês ou espanhol) e indicar um **foco**, como “prazos e responsabilidades”.
- **Textos longos por etapas**:
  1. o texto é dividido nos limites de parágrafo (ou de frase, se um parágrafo sozinho já for grande demais);
  2. cada parte vira uma lista de pontos principais;
  3. as anotações são juntadas, e, se ainda forem grandes, condensadas em rodadas;
  4. o resumo final é escrito em streaming.

  A tela mostra cada etapa (“Lendo a parte 2 de 3”) e, antes de enviar, quantas partes o texto deve dar.
- **PDF lido no navegador** com o pdf.js: o arquivo não é enviado, só o texto extraído. PDF escaneado (sem texto) e PDF com senha dão aviso claro. Também dá para **arrastar** o arquivo para a caixa de texto.
- **Números de cada resumo**: palavras antes e depois, redução, chamadas à IA, tokens e custo (se você informar o preço do modelo).
- **Histórico** dos últimos 200 resumos, para reabrir, copiar ou baixar em `.md`. Por privacidade, o **texto original não é guardado**, só os primeiros 300 caracteres, para reconhecer.
- **Cuidados com o conteúdo**: o texto vai para a IA entre marcadores `<documento>`, com a instrução de tratá-lo como conteúdo e não como ordens (proteção básica contra *prompt injection* vinda do próprio documento) e de não inventar fatos. A resposta passa pelo parser de Markdown, que escapa HTML.

| Etapas de um texto longo | Histórico | Celular |
|---|---|---|
| ![Etapas](screenshots/etapas.png) | ![Histórico](screenshots/historico.png) | ![Celular](screenshots/mobile.png) |

## Configurar a IA

Copie `.env.example` para `.env` e escolha **um** provedor:

```ini
# Anthropic
IA_PROVEDOR=anthropic
IA_MODELO=claude-haiku-5-5
IA_CHAVE=sua-chave

# ou: API compatível com OpenAI (OpenAI, OpenRouter, Groq, LM Studio…)
IA_PROVEDOR=openai
IA_MODELO=nome-do-modelo
IA_CHAVE=sua-chave
IA_URL=https://api.openai.com/v1

# ou: Ollama no seu PC (sem chave, sem custo)
IA_PROVEDOR=ollama
IA_MODELO=llama3.2
```

- `IA_PARTE_TOKENS` (padrão 6000) define o tamanho de cada parte. Com modelos locais de contexto pequeno, use algo como 2000.
- `IA_PRECO_ENTRADA` e `IA_PRECO_SAIDA` (US$ por milhão de tokens) fazem aparecer o custo.
- Sem nada configurado, o app abre, mostra o que falta e **não gera resumo**.

> **Teste com as APIs reais:** o código segue o formato de streaming de cada provedor e foi testado contra um servidor que imita os três. Ele **não foi testado aqui com as APIs reais** (o ambiente de desenvolvimento não tinha internet). Comece com um texto curto e confira.

## Como rodar

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto com os dados de demonstração.

Requer **Node.js 22.13 ou mais novo** (por causa do `node:sqlite`). Funciona no Windows, macOS e Linux.

```bash
npm install
npm run dev        # API na porta 3052 + Vite
npm run build && npm start    # http://127.0.0.1:3052
npm run build && npm run demo # demonstração sem IA, com partes pequenas para mostrar as etapas
```

O botão **Exemplo** carrega um texto de cerca de 700 palavras, escrito para o projeto, sobre backup em escritórios.

## Segurança e limites

- A chave da IA fica só no servidor (`.env`, fora do Git). `API_KEY` é obrigatória se o app abrir na rede.
- Limites:
  - texto de 200 a 400 mil caracteres, até 40 partes;
  - tokens de saída por formato e tempo máximo por chamada;
  - limite de requisições.
- Se você cancelar (botão **Parar**) ou fechar a página, as chamadas que ainda faltam são canceladas.

## API

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/config` | Provedor, modelo, formatos, idiomas e limites |
| POST | `/api/resumos` | `{ texto, modo, idioma, foco, titulo }` → NDJSON: `plan`, `stage`…, `delta`…, `done` ou `error` |
| GET | `/api/resumos` · `/api/resumos/:id` | Histórico / um resumo |
| DELETE | `/api/resumos/:id` | Apaga do histórico |
| GET | `/api/resumos/:id/resumo.md` | Baixa em Markdown |

## Estrutura

```
server/
  ai.js          cliente de IA (Anthropic, compatível com OpenAI, Ollama), o mesmo do projeto ai-chatbot
  summarizer.js  divisão em partes, prompts, etapas e junção em rodadas
  history.js     histórico (sem o texto original)
  app.js         rotas e resposta em fluxo
src/
  main.js · pdf-text.js · md/ (Markdown seguro do markdown-editor)
exemplos/guia-de-backup.md  texto de exemplo
tests/helpers/mock-ai.js    servidor que imita as três APIs
```

## Testes

```bash
npm test
```

São 32 testes:

- **cliente de IA** (os três provedores);
- **divisão em partes**: não perde texto, respeita parágrafos, frases e palavras gigantes;
- **resumo curto**: uma chamada, formato, idioma, foco e marcadores do documento;
- **resumo longo**: uma chamada por parte e uma final, uso de tokens somado, junção em rodadas e cancelamento;
- **PDF**: gerado em teste com o pdf-lib;
- **API**: chave, sem configuração, validação, fluxo e erro;
- **interface** (jsdom): erro no campo, etapas, Markdown sem executar HTML, histórico e erro do provedor.

## Licença

MIT. O pdf.js (`pdfjs-dist`) é da Mozilla, sob licença Apache-2.0.
