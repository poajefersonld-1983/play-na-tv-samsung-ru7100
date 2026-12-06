# Play na TV — Mercado Play para Samsung RU7100 (Tizen 5.0)

Aplicativo Web independente (`Play na TV`, versão `1.0.3`, ID `MpTvRu7100.Launcher`) criado para rodar o catálogo e a reprodução protegida por DRM do **Mercado Play** diretamente na TV **Samsung UN65RU7100GXZD** (linha 2019, **Tizen 5.0 / Chromium 63 / armv7**), sem depender de servidor externo.

> **Status rápido:** O catálogo completo, a busca, o seletor de temporadas/episódios e a reprodução nativa em hardware (`Widevine DRM`, áudio e legendas TTML) funcionam diretamente na TV para todos os títulos gratuitos com classificação **Livre (`L` / ATP)**. O login na conta Mercado Livre para títulos `12+`/`14+`/`16+` esbarra em uma limitação de firmware do **Chromium 63** da TV (detalhada abaixo).

---

## Telas do Aplicativo (1920×1080)

### 1. Início e Catálogo (`Início`, `Grátis`, `Filmes`, `Séries`, `Infantil`)
Banner em destaque, cabeçalho com indicador de sessão (`Visitante (Gratuitos)` / `Conta conectada`) e grade em 5 colunas navegável pelas setas D-Pad do controle remoto.

![Tela inicial e catálogo](docs/screenshots/01-inicio-catalogo.png)

### 2. Detalhes do Título, Temporadas e Episódios
Exibe pôster, classificação indicativa, sinopse, botão **Assistir** e, no caso de séries, abas por temporada (`/api/season/<id>`) com lista de episódios.

![Tela de detalhes da série](docs/screenshots/02-detalhes-serie.png)

### 3. Busca com Teclado Virtual para Controle Remoto
Teclado na tela otimizado para navegação direcional D-Pad, consultando `/buscar/<termo>` diretamente em `play.mercadolivre.com.br`.

![Tela de busca com teclado virtual](docs/screenshots/03-busca-teclado.png)

### 4. Conta Mercado Play
Exibe o status atual da sessão e os passos para autenticação no fluxo oficial do Mercado Livre.

![Tela de conta](docs/screenshots/04-conta-login.png)

### 5. Player Nativo em Tela Cheia com Barra OSD
Reprodução via hardware (`webapis.avplay`) com barra OSD auto-ocultável (`Pausar/Reproduzir`, `-30s`, `+30s`, alternância de faixa de áudio e legendas TTML) e suporte às teclas físicas de mídia do controle Samsung (`Play`, `Pause`, `PlayPause`, `Rewind`, `FastForward`, `Stop`, `Return`).

![Player em tela cheia com controles OSD](docs/screenshots/05-player-osd.png)

---

## Como Funciona (Arquitetura & Desafios Resolvidos)

```mermaid
flowchart LR
  A["Play na TV (Tizen WRT / ES2018)"] -->|"XHR + UA Chrome/120 TV"| B["play.mercadolivre.com.br"]
  B -->|"HTML SSR (_n.ctx.s['nr'].q)"| C["parser.js (Catálogo, Séries, Player)"]
  C -->|"sessionInitUrl + bodyPayload"| D["AWS MediaTailor (.mpd DASH)"]
  D -->|"open + WIDEVINE_CDM"| E["webapis.avplay (Hardware TV)"]
  E -->|"ondrmevent Challenge (Fila FIFO)"| F["lic.drmtoday.com (x-dt-auth-token)"]
  F -->|"PARAM_START_POSITION + Licença B64"| E
```

### Principais barreiras técnicas superadas nesta TV (Tizen 5.0 / Chromium 63)

1. **User-Agent compatível (`tizen.websetting.setUserAgentString`)**:
   - Com o `Chrome/63` padrão da TV, o Mercado Play devolve uma página enxuta de navegador desatualizado (`outdated: true`).
   - Sem `Chrome/` no User-Agent, o servidor entrega HLS FairPlay (incompatível com Samsung Tizen).
   - O app define `Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 TV Safari/537.36`, recebendo catálogo completo e manifestos **MPEG-DASH (`.mpd`)** com **Widevine / PlayReady**.
2. **Por que Shaka Player / MSE não funciona em `file://` no Chromium 63**:
   - Apps empacotados em `.wgt` rodam na origem `file:///index.html`. No Chromium 63 da RU7100, `URL.createObjectURL(new MediaSource())` gera URLs `blob:null/...` que são rejeitadas por `HTMLMediaElement::isSafeToLoadURL` (`MEDIA_ELEMENT_ERROR` / erro 3016).
   - A solução definitiva foi usar o player nativo **`webapis.avplay`** em hardware.
3. **Configuração oficial do `WIDEVINE_CDM` no `webapis.avplay`**:
   - Requer o privilégio `http://developer.samsung.com/privilege/drmplay` no `config.xml`.
   - Inicialização correta com `avplay.setDrm('WIDEVINE_CDM', 'SetProperties', JSON.stringify({ AppSession: '...', DataType: 'MPEG-DASH' }))`.
   - Resposta a **todos** os desafios `ondrmevent` (`Challenge`) em **fila FIFO** (sem deduplicar por `session_id` ou tamanho, pois múltiplos períodos SSAI/MediaTailor reutilizam o mesmo `session_id`).
   - Instalação da licença via `widevine_license_data` usando o delimitador oficial da Samsung **`PARAM_START_POSITION`**:
     ```js
     sessionId + 'PARAM_START_POSITION' + licenseBase64 + 'PARAM_START_POSITION'
     ```
   - Fallback automático para **`PLAYREADY`** (`GetChallenge: true` + `InstallLicense`) e configuração de bitrate adaptativo (`STARTBITRATE=HIGHEST|SKIPBITRATE=LOWEST`) para não excluir faixas iniciais em inserções de anúncio SSAI.
4. **Compatibilidade estrita ES2018 e CSS do Chromium 63**:
   - Todo o código em `polyfills.js`, `parser.js`, `player.js` e `app.js` evita sintaxes ES2019+ (`?.`, `??`, `||=`, `catch{}`) e é validado com `acorn` (`ecmaVersion: 2018`).
   - O `style.css` não usa `gap` em flexbox (não suportado no Chromium 63), utilizando margens explícitas.

---

## Limitação Conhecida: Login na Conta Mercado Livre (Tizen 5.0 / Chromium 63)

### O que funciona sem login
- Navegação completa pelas abas `Início`, `Grátis`, `Filmes`, `Séries`, `Infantil` e `Buscar`.
- Reprodução nativa em tela cheia (com áudio, legendas e controle remoto) de todos os títulos gratuitos com classificação **Livre (`L` / ATP)**, como *O Segredo dos Animais* e *The Nanny*.

### Por que o login falha na etapa de verificação (`login/challenges`) na RU7100
Títulos com classificação `12+`, `14+`, `16+` ou vinculados à conta exigem sessão autenticada no Mercado Livre. Ao tentar autenticar diretamente na TV:

1. **Motor web fixo no firmware**: na Samsung RU7100 (2019 / Tizen 5.0), o **Chromium 63** faz parte do firmware da TV e **não pode ser atualizado** pela Samsung nem substituído por outro navegador.
2. **Etapa 2 exige JavaScript ES2019/ES2020**:
   - Na `v1.0.3`, o fluxo móvel de login (`Chrome/120 Mobile` em `www.mercadolivre.com/jms/mlb/lgz/login`) carrega o bundle `auth-login-frontend/identification`, compatível com ES2018/Chromium 63, permitindo digitar o e-mail e avançar.
   - Porém, a tela seguinte de verificação de identidade (`www.mercadolivre.com.br/login/challenges`, onde o usuário escolhe *Reconhecimento facial*, *SMS*, *WhatsApp*, *E-mail* ou *Código QR*) carrega o frontend **`auth-login-challenges-frontend`**, cujos bundles — **inclusive os marcados como `.legacy.js`** — contêm operadores **ES2019 (`catch{}`) e ES2020 (`??`)**.
   - O Chromium 63 falha ao interpretar esses scripts e os botões da tela de verificação ficam sem ação mesmo com mouse USB (`pointing-device-support="enable"`).
3. **Sem fallback clássico do servidor**:
   - User-Agents mais antigos (`Chrome 63–89`, `SamsungBrowser 12`, `Firefox 85`) recebem resposta sem `<script>` (`scripts: []`), impossibilitando carregar o reCAPTCHA ou concluir o desafio.
   - Além disso, o servidor de login envia `X-Frame-Options: DENY`, usa **Google reCAPTCHA Enterprise** e os cookies do navegador **Samsung Internet** são isolados dos aplicativos Tizen instalados.

### Alternativa recomendada para assistir logado (`12+` / `14+` / `16+`)
Para reproduzir títulos que exigem conta Mercado Livre conectada nesta TV (já que o app oficial do Mercado Play na loja Samsung também requer Tizen 5.5+ / modelos 2020+):
- Utilize um dispositivo **HDMI** com sistema atualizado (como **Fire TV Stick**, **Chromecast com Google TV**, **Roku** ou **Mi Stick**, onde o app oficial faz login via código/QR no celular) ou conecte um computador à TV via cabo **HDMI**.

---

## Estrutura do Projeto

- [`config.xml`](config.xml) — Manifesto Tizen (`MpTvRu7100.Launcher`, versão `1.0.3`, privilégios `internet`, `tv.inputdevice`, `drmplay` e `pointing-device-support="enable"`).
- [`index.html`](index.html) — Estrutura da interface 1920×1080, `<object id="av-player" type="application/avplayer">` e overlay OSD.
- [`style.css`](style.css) — Layout escuro otimizado para TV (sem flexbox `gap`).
- [`polyfills.js`](polyfills.js) — Polyfills ES2019/ES2020 mínimos para o Chromium 63 (`globalThis`, `Object.hasOwn`, `Object.fromEntries`, `Array.flat`, `Array.flatMap`, `queueMicrotask`).
- [`parser.js`](parser.js) — Extração dos payloads SSR (`_n.ctx.s["nr"].q`) do catálogo, busca, detalhes, temporadas (`/api/season/<id>`) e fonte MediaTailor/DRM.
- [`player.js`](player.js) — Controlador nativo `webapis.avplay` com fila FIFO Widevine (`PARAM_START_POSITION`), fallback PlayReady, seleção de faixas de áudio/legendas TTML e watchdog de transição SSAI.
- [`app.js`](app.js) — Máquina de estados de navegação D-Pad, teclado virtual, histórico, controle OSD e alternância de User-Agent.

---

## Como Compilar, Assinar e Instalar na Sua TV Samsung

### Pré-requisitos
- **Tizen Studio / Tizen CLI** instalado no computador.
- **Certificado Samsung TV** (Author + Distributor) gerado com o **DUID da sua própria TV** (privilégio `Public`).
- TV Samsung em **Modo Desenvolvedor** apontando para o IP do seu computador na rede local.

### Passos

1. Compile e empacote o projeto usando o **seu** perfil de certificado:
   ```bash
   tizen build-web -- .
   tizen package -t wgt -s SEU_PERFIL_SAMSUNG -o ./out -- ./.buildResult
   ```
2. Renomeie o pacote gerado sem espaços (o `tizen install` falha se o arquivo `.wgt` contiver espaços):
   ```bash
   cp "./out/Play na TV.wgt" ./out/PlayNaTV.wgt
   ```
3. Conecte na TV e instale:
   ```bash
   sdb connect IP_DA_SUA_TV:26101
   tizen install -n PlayNaTV.wgt -t NOME_DO_DISPOSITIVO -- ./out
   tizen run -p MpTvRu7100.Launcher -t NOME_DO_DISPOSITIVO
   ```

## Segurança e Privacidade

Este repositório contém apenas código-fonte público e capturas de tela ilustrativas. Nenhuma chave privada (`.p12`), senha (`.pwd`), `profiles.xml`, DUID, IP local, cookie, token ou conta pessoal está incluída.

Licença: [MIT](LICENSE).
