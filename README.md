<a name="topo"></a>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.svg">
    <img alt="teiachat — chat em tempo real para a sua rede local e a sua VPN" src="docs/assets/banner-light.svg" width="640">
  </picture>
</div>

<p align="center">
  <a href="https://github.com/mathvll/teiachat/releases/latest"><img alt="release" src="https://img.shields.io/github/v/release/mathvll/teiachat?style=for-the-badge&color=4f6cf7&labelColor=161a24"></a>
  <a href="https://github.com/mathvll/teiachat/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/mathvll/teiachat/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=161a24"></a>
  <a href="LICENSE"><img alt="licença Sustainable Use 1.0" src="https://img.shields.io/badge/licen%C3%A7a-Sustainable%20Use%201.0-7c3aed?style=for-the-badge&labelColor=161a24"></a>
  <img alt="plataformas" src="https://img.shields.io/badge/macOS%20%C2%B7%20Linux%20%C2%B7%20Windows-3b4fd8?style=for-the-badge&labelColor=161a24">
  <a href="https://bun.sh"><img alt="feito com Bun" src="https://img.shields.io/badge/feito%20com-Bun-f9f1e1?style=for-the-badge&logo=bun&logoColor=f9f1e1&labelColor=161a24"></a>
</p>

<p align="center">
  Um binário, um arquivo SQLite, nada de nuvem e nada para configurar.<br>
  Quem entra na conversa <b>não instala nada</b>: basta abrir o endereço no navegador.
</p>

<p align="center">
  <a href="#instalacao"><b>Instalação</b></a> ·
  <a href="#uso"><b>Uso rápido</b></a> ·
  <a href="#recursos"><b>Recursos</b></a> ·
  <a href="#comandos"><b>Comandos</b></a> ·
  <a href="#identidade"><b>Identidade</b></a> ·
  <a href="#desenvolvimento"><b>Desenvolvimento</b></a>
</p>

<br>

<a name="demo"></a>
<img src="docs/assets/sections/01-demo.svg" alt="01 · Em ação" width="100%">

<p align="center">
  <img src="docs/assets/demo.gif" alt="Ana no notebook e Bruno no celular conversando no teiachat: mensagens em tempo real, resposta a uma mensagem e troca para o modo escuro" width="100%">
</p>

<p align="center"><sub>Notebook e celular na mesma Wi-Fi: mensagens em tempo real, respostas, quem está online com o seu recado e modo escuro, cada aparelho com o seu layout.</sub></p>

<p align="center">
  <img src="docs/assets/dashboard.gif" alt="Painel do teiachat no terminal: endereços de acesso, QR code, quem está online e atividade ao vivo" width="100%">
</p>

<p align="center"><sub>O painel do terminal mostra os endereços, um QR code para o celular, quem está online e a atividade ao vivo.</sub></p>

<p align="right"><a href="#topo">↑ voltar ao topo</a></p>

<a name="instalacao"></a>
<img src="docs/assets/sections/02-instalacao.svg" alt="02 · Instalação" width="100%">

**macOS e Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/mathvll/teiachat/main/install.sh | sh
```

**Windows 10/11 (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1 | iex
```

**Windows 10/11 (Prompt de Comando)**

```bat
powershell -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1 | iex"
```

O instalador detecta sistema e arquitetura, confere o SHA256 e, no macOS, libera o binário no Gatekeeper.

**Download manual:** baixe o arquivo do seu sistema em
[Releases](https://github.com/mathvll/teiachat/releases/latest) e confira com o `SHA256SUMS`.

| Sistema | Arquivo |
|---|---|
| macOS Apple Silicon (M1–M4) | `teiachat-macos-arm64.tar.gz` |
| macOS Intel | `teiachat-macos-x64.tar.gz` |
| Linux x64 / ARM64 | `teiachat-linux-x64.tar.gz` / `teiachat-linux-arm64.tar.gz` |
| Windows x64 | `teiachat-windows-x64.zip` |

> [!NOTE]
> Homebrew (`brew install mathvll/tap/teiachat`) estará disponível em breve.

<details>
<summary><b>Opções do instalador</b></summary>
<br>

| Variável / opção | Efeito |
|---|---|
| `TEIACHAT_VERSION=0.4.2` | instala uma versão específica (padrão: a mais recente) |
| `TEIACHAT_INSTALL_DIR=~/bin` | muda a pasta de instalação (padrão: `~/.local/bin`; no Windows, `%LOCALAPPDATA%\teiachat\bin`) |
| `--uninstall` / `-Uninstall` | remove o binário (seus dados ficam onde estão) |

Para instalar uma versão específica, inclusive de teste:

```bash
curl -fsSL https://raw.githubusercontent.com/mathvll/teiachat/main/install.sh | TEIACHAT_VERSION=0.5.0 sh
```

```powershell
$env:TEIACHAT_VERSION = '0.5.0'; irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1 | iex
```

Para desinstalar:

```bash
curl -fsSL https://raw.githubusercontent.com/mathvll/teiachat/main/install.sh | sh -s -- --uninstall
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1))) -Uninstall
```
</details>

<p align="right"><a href="#topo">↑ voltar ao topo</a></p>

<a name="uso"></a>
<img src="docs/assets/sections/03-uso.svg" alt="03 · Uso rápido" width="100%">

O banco fica em `data/`, dentro da pasta onde você roda o comando.

**macOS e Linux**

```bash
mkdir -p ~/teiachat && cd ~/teiachat
teiachat
```

**Windows (PowerShell)**, em uma janela nova depois de instalar

```powershell
mkdir -Force ~\teiachat; cd ~\teiachat
teiachat
```

O painel mostra os endereços de acesso, um **QR code** para abrir no celular, quem está online (com os
dispositivos), a atividade em tempo real e mensagens por minuto.

| Tecla | Ação |
|:---:|---|
| <kbd>o</kbd> | abrir no navegador |
| <kbd>c</kbd> | copiar a URL |
| <kbd>b</kbd> | fazer backup do banco |
| <kbd>l</kbd> | mostrar logs |
| <kbd>q</kbd> | sair |

As outras pessoas abrem o endereço no navegador, seja no computador, no celular ou no tablet:

| Quem acessa | Endereço |
|---|---|
| Mesma Wi-Fi | `http://<ip-da-rede>:7777` (ex.: `http://192.168.0.12:7777`) |
| Mesma tailnet, de qualquer rede | `https://<sua-maquina>.<tailnet>.ts.net:7443` (HTTPS com o certificado da Tailscale) |
| Mesma tailnet, sem HTTPS | `http://<sua-maquina>.<tailnet>.ts.net:7777` (redireciona para o HTTPS quando ele está ligado) |
| Só você | `http://127.0.0.1:7777` |

> [!IMPORTANT]
> **macOS:** na primeira vez, aceite o aviso de "conexões de entrada". Sem isso, os aparelhos da rede não
> conseguem conectar.
>
> **Windows:** na primeira vez, o Firewall pergunta se o teiachat pode receber conexões. Aceite para redes privadas.

<p align="right"><a href="#topo">↑ voltar ao topo</a></p>

<a name="recursos"></a>
<img src="docs/assets/sections/04-recursos.svg" alt="04 · Recursos" width="100%">

<table>
  <tr>
    <td width="50%" valign="top">
      <h4>⚡ Rápido</h4>
      Usa o servidor WebSocket e o SQLite nativos do Bun. Cada mensagem é gravada e entregue a todos em cerca de
      20 µs na mesma máquina.
    </td>
    <td width="50%" valign="top">
      <h4>🌐 LAN + tailnet ao mesmo tempo</h4>
      Detecta sozinho o IP da Tailscale e o nome MagicDNS. A mesma instância atende a Wi-Fi e a tailnet.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>🔐 Identidade pela Tailscale</h4>
      O servidor pergunta à Tailscale quem está conectando (<code>tailscale whois</code>). A tela de entrada já vem
      com nome, foto e dispositivo preenchidos, e ninguém se passa por outra pessoa.
    </td>
    <td valign="top">
      <h4>📱 Uma pessoa, vários dispositivos</h4>
      Na tailnet, um login da Tailscale é um usuário só. Suas mensagens, de qualquer aparelho, ficam do seu lado
      da conversa, com o dispositivo indicado discretamente em cada uma.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>💬 Conversa estilo mensageiro</h4>
      Responder, editar e apagar as próprias mensagens, "digitando…" em balão, segurar uma mensagem para copiar,
      histórico com rolagem infinita e links clicáveis.
    </td>
    <td valign="top">
      <h4>🟢 Presença e recado</h4>
      Todo mundo aparece como online, ausente ou offline ("visto há 2 h"). No perfil, um recado opcional como
      "🎧 focado · volto às 15h" fica embaixo do seu nome.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>👑 Anfitrião e canais</h4>
      Quem sobe o servidor é o Anfitrião, com selo próprio, e só ele cria canais: públicos (todo mundo, inclusive
      quem entrar depois) ou privados, com pessoas escolhidas. Nomes não se repetem.
    </td>
    <td valign="top">
      <h4>🔒 Conversas 1x1</h4>
      Toque em alguém para conversar a sós. O Anfitrião também pode abrir uma conversa entre duas outras pessoas.
      O servidor só entrega mensagens privadas a quem participa delas.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>🖥️ Layout para cada tela</h4>
      Celular, tablet e desktop têm layouts próprios, com menu de ações por toque no celular e modo escuro
      automático que segue o sistema.
    </td>
    <td valign="top">
      <h4>✨ Movimento natural</h4>
      Mensagens que crescem no lugar, toasts e janelas animadas e carregamento com esqueleto. Tudo respeita a
      opção "reduzir movimento" do sistema.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>🛡️ Seguro por padrão</h4>
      Cada dispositivo tem um token próprio, guardado só como hash. O servidor confere o dono de cada mensagem,
      bloqueia conexões vindas de outros sites e limita mensagens por conexão.
    </td>
    <td valign="top">
      <h4>📦 Tudo num arquivo só</h4>
      A interface web vai embutida no binário. Os dados ficam num único arquivo SQLite, com backup e restauração
      pelo próprio CLI.
    </td>
  </tr>
</table>

<p align="right"><a href="#topo">↑ voltar ao topo</a></p>

<a name="comandos"></a>
<img src="docs/assets/sections/05-comandos.svg" alt="05 · Comandos" width="100%">

```bash
teiachat help              # lista de comandos
teiachat <comando> --help  # detalhes de um comando
teiachat menu              # menu interativo
```

| Comando | O que faz |
|---|---|
| `teiachat` ou `teiachat start` | sobe o servidor com o painel ao vivo |
| `teiachat stop` | para o servidor que está rodando (em outro terminal, em segundo plano ou como serviço) |
| `teiachat check` | testa LAN, tailnet e MagicDNS e mostra a identidade que o servidor enxerga |
| `teiachat doctor` | diagnóstico completo (porta, Tailscale, firewall, banco, disco) com dica de correção |
| `teiachat anfitriao` | mostra quem é o Anfitrião; `set <login\|nome>` troca, `remove` volta ao automático. Funciona com o servidor rodando |
| `teiachat db backup` | cópia consistente do banco, mesmo com o servidor rodando |
| `teiachat db restore <arquivo>` | restaura um backup, fazendo antes uma cópia de segurança do banco atual |
| `teiachat db stats` · `teiachat db list` | números do banco · lista de backups |
| `teiachat service install` | inicia junto com o login (launchd no macOS, systemd no Linux) |
| `teiachat service status` · `logs` · `uninstall` | estado, logs e remoção do serviço |
| `teiachat --version` | versão instalada |

> [!TIP]
> Todos aceitam `--json` (saída para scripts), `--yes` (sem perguntas) e `--plain` (sem animação, bom para logs).

#### Opções do servidor

```bash
teiachat start --host tailnet      # só acessível pela tailnet (identidade automática para todos)
teiachat start --host local        # só esta máquina
teiachat start --port 8080 --db ~/chat.db
teiachat start --https off         # sem HTTPS, só HTTP
```

| Opção | Variável | Padrão | Valores |
|---|---|---|---|
| `--host` | `TEIA_HOST` | `all` | `all` (LAN + tailnet), `tailnet`, `local` ou um IP |
| `--port` | `TEIA_PORT` | `7777` | qualquer porta livre |
| `--db` | `TEIA_DB` | `data/teiachat.db` | caminho do arquivo SQLite |
| `--https` | `TEIA_HTTPS` | `auto` | `auto` (liga quando a tailnet permite), `on` (obrigatório) ou `off` |
| `--https-port` | `TEIA_HTTPS_PORT` | `7443` | porta do HTTPS |
| `--anfitriao` | `TEIA_ANFITRIAO` | login da Tailscale desta máquina | login da Tailscale de quem será o Anfitrião |

#### Anfitrião e canais

O Anfitrião é quem cria canais e pode abrir uma conversa 1x1 entre duas outras pessoas. Existe um só por vez.

- **Automático:** é o login da Tailscale da máquina onde o servidor roda. Vale para todos os aparelhos dessa
  pessoa, porque o papel fica no usuário, não no dispositivo.
- **Escolhido à mão:** útil num servidor compartilhado ou com tag na Tailscale. A escolha fica salva no banco e
  vale mais que o automático:

  ```bash
  teiachat start --anfitriao voce@gmail.com   # ao subir
  teiachat anfitriao set voce@gmail.com       # a qualquer momento, até com o servidor rodando (aplica em ~1 s)
  teiachat anfitriao set Ana                  # pelo nome de quem já entrou
  teiachat anfitriao remove                   # volta ao automático
  ```

  Se a pessoa ainda não entrou no chat, ela vira Anfitrião quando entrar.
- **Quem pode trocar:** só quem tem acesso ao terminal da máquina do servidor. O navegador nunca define papéis.

Os canais são de três tipos:

| Tipo | Quem vê | Quem cria |
|---|---|---|
| público (`#projetos`) | todo mundo, inclusive quem entrar depois | Anfitrião |
| privado (🔒) | só as pessoas escolhidas (o Anfitrião entra sempre) | Anfitrião |
| 1x1 | só as duas pessoas | qualquer pessoa com outra; o Anfitrião também entre duas outras pessoas |

As mensagens que já existiam ficam no `#geral`. Conversas privadas e 1x1 não aparecem no painel nem no log do
terminal, mas ficam no arquivo do banco como as demais: quem tem acesso à máquina do servidor consegue lê-las.

#### HTTPS na tailnet

Com HTTPS, o navegador libera recursos que exigem conexão segura (copiar com a API moderna e as
[notificações](#notificacoes)). O próprio teiachat serve o HTTPS com o certificado que a Tailscale emite para o nome
MagicDNS da máquina (Let's Encrypt, válido em qualquer navegador), em `https://<sua-maquina>.<tailnet>.ts.net:7443`.

- **Ative uma vez por tailnet:** no [painel de DNS da Tailscale](https://login.tailscale.com/admin/dns), ligue
  **MagicDNS** e **HTTPS Certificates**. No modo `auto`, sem isso o teiachat continua só em HTTP e o
  `teiachat doctor` mostra o que falta.
- **Identidade preservada:** o teiachat não usa o `tailscale serve`, que esconderia o IP de quem conecta. Ele
  continua vendo o IP da tailnet de cada pessoa e perguntando à Tailscale quem ela é.
- **Só na tailnet:** o HTTPS escuta apenas nos IPs da Tailscale. Na Wi-Fi, o acesso continua em HTTP pela porta 7777.
  O endereço HTTP com o nome MagicDNS redireciona para o HTTPS.
- **Renovação automática:** o certificado vale cerca de 90 dias. A Tailscale renova antes de vencer, e o teiachat
  troca o certificado sem reiniciar; quem está no HTTPS reconecta sozinho em um ou dois segundos.
- **A chave privada não vai para o disco:** o teiachat pede o certificado à Tailscale e o mantém só na memória.
- **Sem Tailscale ou sem login,** o teiachat funciona normalmente na rede local e em `127.0.0.1`, só que sem HTTPS e
  sem identidade automática. Quando a Tailscale conectar, os dois ligam sozinhos, sem reiniciar.
- **Ao trocar de tailnet,** o endereço HTTPS e o Anfitrião automático passam a ser os da nova. O banco continua o
  mesmo, então quem entrar pela nova tailnet vê os canais públicos. Para separar, rode o teiachat em outra pasta.
- **No Linux,** pedir o certificado exige root ou permissão de operador: `sudo tailscale set --operator=$USER`.

> [!NOTE]
> Todo certificado do Let's Encrypt fica registrado em logs públicos (Certificate Transparency), então o nome
> `<sua-maquina>.<tailnet>.ts.net` passa a ser público. Isso não dá acesso a nada: só quem está na sua tailnet
> alcança a máquina.

Ao trocar do endereço HTTP para o HTTPS, o navegador trata os dois como sites diferentes. Na tailnet isso não muda
quem você é: o perfil vem do login da Tailscale e o dispositivo vem da máquina, então o mesmo aparelho continua
sendo o mesmo dispositivo. Só o tema escolhido volta ao padrão uma vez.

<a name="notificacoes"></a>
#### Notificações

| Situação | O que acontece |
|---|---|
| teiachat aberto, em outra conversa | som curto e bolinha na conversa |
| aba em segundo plano | notificação do sistema, contador no título e bolinha no ícone da aba |
| app fechado ou celular bloqueado | notificação push (Web Push) |

- **Como ativar:** pelo aviso discreto que aparece uma vez, ou em **Perfil → Notificações** (vale por aparelho). O
  navegador só pede permissão depois de um clique seu. Ali também dá para testar, desligar o som e esconder o
  texto da mensagem.
- **iPhone e iPad (iOS 16.4+):** abra o endereço `https://`, toque em **Compartilhar → Adicionar à Tela de
  Início** e ative as notificações no app que aparece na tela inicial. No Safari comum o iOS não entrega push.
- **O que avisa, por conversa:** pelo sino 🔔 no topo da conversa. Padrão: conversas 1x1 e canais privados avisam
  toda mensagem; canais públicos só quando alguém te menciona (`@nome`, `@todos`) ou responde a você. Também dá
  para escolher "Todas" ou "Nada".
- **Sem duplicar:** o push só sai quando você não está com o teiachat aberto em nenhum aparelho; suas próprias
  mensagens nunca notificam.
- **Privacidade:** o servidor envia o push pelo serviço do seu navegador (Apple, Google, Mozilla ou Microsoft),
  criptografado de ponta a ponta até o seu aparelho: o serviço não lê o conteúdo. Com "Mostrar o texto"
  desligado, nem o texto cifrado sai do servidor, só "Fulano · Nova mensagem". O servidor precisa de acesso
  à internet para alcançar esses serviços.

<p align="right"><a href="#topo">↑ voltar ao topo</a></p>

<a name="identidade"></a>
<img src="docs/assets/sections/06-identidade.svg" alt="06 · Identidade: LAN × tailnet" width="100%">

| Acesso por | Quem você é | Tela de entrada |
|---|---|---|
| IP da tailnet, MagicDNS ou HTTPS | seu login da Tailscale | já preenchida; um segundo aparelho do mesmo login entra direto |
| IP da LAN ou localhost | um token por navegador | você digita o nome (o dispositivo é detectado pelo navegador) |

Se você entrou primeiro pela LAN, essa identidade é unida à sua conta da Tailscale na primeira vez que o mesmo
navegador acessar pela tailnet.

> [!TIP]
> Compartilhe o endereço MagicDNS: assim todo mundo entra com identidade automática.

> [!WARNING]
> Na LAN comum, qualquer pessoa que alcance a porta consegue entrar. Para controlar quem acessa, use
> `--host tailnet` junto com as ACLs da Tailscale. Mais detalhes em [SECURITY.md](SECURITY.md).

<p align="right"><a href="#topo">↑ voltar ao topo</a></p>

<a name="desenvolvimento"></a>
<img src="docs/assets/sections/07-desenvolvimento.svg" alt="07 · Desenvolvimento" width="100%">

Requer [Bun](https://bun.sh) 1.2 ou mais novo.

```bash
git clone https://github.com/mathvll/teiachat.git && cd teiachat
./scripts/setup.sh   # instala Bun (se faltar) e dependências, verifica tudo e registra o comando `teia`
teia                 # menu interativo
teia start           # servidor + painel, direto do código
bun dev              # servidor com recarga automática
bun test             # testes de ponta a ponta com clientes WebSocket reais
bun run typecheck
```

No código-fonte, o CLI se chama `teia` e tem os mesmos comandos do `teiachat`, mais dois de desenvolvimento:

| Comando | O que faz |
|---|---|
| `teia setup` | instala e verifica tudo em paralelo (com cache) |
| `teia release [mac\|mac-intel\|linux\|linux-arm\|windows]` | gera os binários e o `SHA256SUMS` em `releases/v<versão>/` |

**Publicar uma versão:** rode `teia release --bump patch`, faça o commit, depois
`git tag vX.Y.Z && git push origin vX.Y.Z` (envie a tag sozinha). O GitHub Actions compila e publica a release.
Detalhes em [DISTRIBUTING.md](DISTRIBUTING.md). Para contribuir, veja [CONTRIBUTING.md](CONTRIBUTING.md).

<details>
<summary><b>Estrutura de pastas</b></summary>
<br>

```
teiachat/
├── src/
│   ├── server.ts      servidor HTTP + WebSocket
│   ├── db.ts          SQLite: schema, migrações, consultas
│   ├── tailscale.ts   identidade via `tailscale whois`
│   ├── main.ts        entrada do binário `teiachat`
│   └── cli/           CLI: start (painel), check, doctor, db, service, setup, release
├── public/            interface web (JS sem build + CSS por dispositivo)
├── test/              testes (bun test)
├── scripts/           setup.sh · packaging.ts · set-owner.ts · readme-art.ts (banners do README)
├── packaging/         fórmula Homebrew · manifesto Scoop
├── docs/assets/       banners e GIFs do README
├── install.sh         instalador macOS/Linux (install.ps1 para Windows)
├── data/              banco + backups (fora do git)
└── releases/          binários gerados (fora do git)
```
</details>

<details>
<summary><b>Protocolo WebSocket</b></summary>
<br>

JSON em `ws://host:porta/ws`. O servidor envia `intro` primeiro, e o cliente responde com `hello`.

| cliente → servidor | |
|---|---|
| `{t:"hello", token?, name?, avatar?, device?, os?}` | entra no chat; sem `token`, cria um novo dispositivo |
| `{t:"profile", name?, avatar?, device?}` | atualiza o perfil ou o nome deste dispositivo |
| `{t:"send", channelId?, text, replyTo?}` | envia uma mensagem (sem `channelId`: `geral`) |
| `{t:"edit", id, text}` · `{t:"delete", id}` | só nas próprias mensagens |
| `{t:"history", channelId?, before?}` | sem `before`: as últimas 80; com `before`: a página anterior |
| `{t:"channel.create", name, members?}` | Anfitrião; sem `members` é público, com a lista é privado |
| `{t:"dm.open", userId, from?}` | abre (ou reabre) um 1x1; `from` (outra pessoa) só para o Anfitrião |
| `{t:"typing", channelId?}` · `{t:"activity", idle}` · `{t:"ping", at}` | |

Qualquer pedido pode levar `ref`; a resposta é `{t:"ok", ref, …}` ou `{t:"error", ref, code, msg}`.

| servidor → cliente | |
|---|---|
| `intro` | `{tailnet: {login, displayName, picture, host, os} \| null, existing}` |
| `welcome` | `{me, device, token, users, devices, channels, channelId, roles, messages, hasMore, online}` |
| `msg` / `edited` | `{msg}` com `channelId` e a prévia da resposta; só para quem vê o canal |
| `deleted` | `{id, channelId}` |
| `channel` | `{channel}` quando um canal ou 1x1 em que você está é criado |
| `roles` | `{roles: {anfitriao: userId \| null}}` quando o Anfitrião muda |
| `history` · `user` · `device` · `presence` · `typing` · `resync` · `pong` · `ok` · `error` | |
</details>

<details>
<summary><b>Arte do README</b></summary>
<br>

Os banners de seção em `docs/assets/sections/` são gerados por `bun scripts/readme-art.ts` (edite a lista
`SECTIONS` e rode de novo). O banner do topo (`banner-dark.svg` / `banner-light.svg`) é estático, com o texto
convertido em curvas (fonte Inter, licença OFL), e o GitHub escolhe a versão pelo tema de quem lê. Os GIFs foram
gravados com o servidor real, um banco de demonstração e endereços de exemplo.
</details>

<p align="right"><a href="#topo">↑ voltar ao topo</a></p>

<a name="licenca"></a>
<img src="docs/assets/sections/08-licenca.svg" alt="08 · Licença" width="100%">

[Sustainable Use License 1.0](LICENSE) © Matheus ([@mathvll](https://github.com/mathvll)) · mudanças de cada
versão no [CHANGELOG](CHANGELOG.md) · falhas de segurança: veja [SECURITY.md](SECURITY.md)

Em resumo: você pode **usar, clonar e modificar** o teiachat para uso pessoal, sem fins comerciais ou dentro da
sua empresa (por exemplo, para o seu time conversar), e **compartilhar de graça** sem fins comerciais. **Não pode
vender** o teiachat nem oferecê-lo comercialmente a terceiros (como serviço pago, por exemplo). Ao redistribuir,
mantenha os avisos de licença e de copyright. O texto da licença vale sobre este resumo.

Até a versão 0.4.2 o projeto era MIT; as cópias dessas versões continuam sob MIT.

<p align="center"><sub>Feito com 🕸 para conversas que não precisam sair de casa.</sub></p>
