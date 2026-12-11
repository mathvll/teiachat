# 🕸 teiachat

Chat em tempo real para a sua **rede local** e, se você usa Tailscale, para a sua **tailnet**.
Um binário, um arquivo SQLite, nada de nuvem e nada para configurar.

<p>
  <a href="https://github.com/mathvll/teiachat/releases/latest"><img alt="release" src="https://img.shields.io/github/v/release/mathvll/teiachat"></a>
  <a href="LICENSE"><img alt="licença Sustainable Use" src="https://img.shields.io/badge/licen%C3%A7a-Sustainable%20Use-blue"></a>
  <img alt="plataformas" src="https://img.shields.io/badge/macOS%20%C2%B7%20Linux%20%C2%B7%20Windows-informational">
</p>

---

## 📥 Instalação

**macOS e Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/mathvll/teiachat/main/install.sh | sh
```

**Windows 10/11 (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1 | iex
```

**Download manual:** baixe o arquivo do seu sistema em
[Releases](https://github.com/mathvll/teiachat/releases/latest) e confira com o `SHA256SUMS`.

| Sistema | Arquivo |
|---|---|
| macOS Apple Silicon (M1–M4) | `teiachat-macos-arm64.tar.gz` |
| macOS Intel | `teiachat-macos-x64.tar.gz` |
| Linux x64 / ARM64 | `teiachat-linux-x64.tar.gz` / `teiachat-linux-arm64.tar.gz` |
| Windows x64 | `teiachat-windows-x64.zip` |

> Homebrew (`brew install mathvll/tap/teiachat`) estará disponível em breve.

<details>
<summary>Opções do instalador</summary>

| Variável / opção | Efeito |
|---|---|
| `TEIACHAT_VERSION=0.4.1` | instala uma versão específica (padrão: a mais recente) |
| `TEIACHAT_INSTALL_DIR=~/bin` | muda a pasta de instalação (padrão: `~/.local/bin`; no Windows, `%LOCALAPPDATA%\teiachat\bin`) |
| `--uninstall` / `-Uninstall` | remove o binário (seus dados ficam onde estão) |

```bash
curl -fsSL https://raw.githubusercontent.com/mathvll/teiachat/main/install.sh | sh -s -- --uninstall
```

O instalador detecta sistema e arquitetura, confere o SHA256 e, no macOS, libera o binário no Gatekeeper.
</details>

## 🚀 Uso rápido

```bash
mkdir ~/teiachat && cd ~/teiachat   # o banco fica em ./data/ desta pasta
teiachat                            # sobe o servidor com o painel ao vivo
```

O painel mostra os endereços de acesso, um **QR code** para abrir no celular, quem está online (com os
dispositivos), a atividade em tempo real e mensagens por minuto.

| Tecla | Ação |
|---|---|
| `o` | abrir no navegador |
| `c` | copiar a URL |
| `b` | fazer backup do banco |
| `l` | mostrar logs |
| `q` | sair |

As outras pessoas **não instalam nada**: basta abrir o endereço no navegador, seja no computador, no celular ou
no tablet.

| Quem acessa | Endereço |
|---|---|
| Mesma Wi-Fi | `http://<ip-da-rede>:7777` (ex.: `http://192.168.0.12:7777`) |
| Mesma tailnet, de qualquer rede | `http://<sua-maquina>.<tailnet>.ts.net:7777` (MagicDNS) |
| Só você | `http://127.0.0.1:7777` |

> **macOS:** na primeira vez, aceite o aviso de "conexões de entrada". Sem isso, os aparelhos da rede não
> conseguem conectar.

## ✨ Recursos

- **Rápido.** Usa o servidor WebSocket e o SQLite nativos do Bun. Cada mensagem é gravada e entregue a todos em
  cerca de 20 µs na mesma máquina.
- **LAN + tailnet ao mesmo tempo.** Detecta o IP da Tailscale e o nome MagicDNS sozinho.
- **Identidade pela Tailscale.** O servidor pergunta à Tailscale quem está conectando (`tailscale whois`), então
  a tela de entrada já vem com nome, foto e dispositivo preenchidos, e ninguém se passa por outra pessoa.
- **Uma pessoa, vários dispositivos.** Na tailnet, um login da Tailscale é um usuário só. As suas mensagens,
  enviadas de qualquer aparelho, ficam do seu lado da conversa. Os outros veem você como uma pessoa só, com o
  dispositivo indicado discretamente em cada mensagem.
- **Conversa estilo mensageiro.** Você à direita e os outros à esquerda. Dá para responder, editar e apagar as
  próprias mensagens. Tem indicador de "digitando…", lista de quem está online, histórico com rolagem infinita e
  links clicáveis.
- **Layout próprio para cada tamanho de tela** (celular, tablet e desktop), com menu de ações por toque no
  celular.
- **Modo escuro automático** que segue o sistema, com opção manual salva em cada dispositivo.
- **Segurança.** Cada dispositivo tem um token próprio, guardado só como hash. O servidor confere quem é o dono
  de cada mensagem, bloqueia conexões vindas de outros sites e limita mensagens por conexão.
- **Tudo num arquivo só.** A interface web vai embutida no binário.

## 🧰 Comandos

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
| `teiachat db backup` | cópia consistente do banco, mesmo com o servidor rodando |
| `teiachat db restore <arquivo>` | restaura um backup, fazendo antes uma cópia de segurança do banco atual |
| `teiachat db stats` · `teiachat db list` | números do banco · lista de backups |
| `teiachat service install` | inicia junto com o login (launchd no macOS, systemd no Linux) |
| `teiachat service status` · `logs` · `uninstall` | estado, logs e remoção do serviço |
| `teiachat --version` | versão instalada |

Todos aceitam `--json` (saída para scripts), `--yes` (sem perguntas) e `--plain` (sem animação, bom para logs).

### Opções do servidor

```bash
teiachat start --host tailnet      # só acessível pela tailnet (identidade automática para todos)
teiachat start --host local        # só esta máquina
teiachat start --port 8080 --db ~/chat.db
```

| Opção | Variável | Padrão | Valores |
|---|---|---|---|
| `--host` | `TEIA_HOST` | `all` | `all` (LAN + tailnet), `tailnet`, `local` ou um IP |
| `--port` | `TEIA_PORT` | `7777` | qualquer porta livre |
| `--db` | `TEIA_DB` | `data/teiachat.db` | caminho do arquivo SQLite |

## 🔐 Identidade: LAN × tailnet

| Acesso por | Quem você é | Tela de entrada |
|---|---|---|
| IP da tailnet ou MagicDNS | seu login da Tailscale | já preenchida; um segundo aparelho do mesmo login entra direto |
| IP da LAN ou localhost | um token por navegador | você digita o nome (o dispositivo é detectado pelo navegador) |

Se você entrou primeiro pela LAN, essa identidade é unida à sua conta da Tailscale na primeira vez que o mesmo
navegador acessar pela tailnet. Dica: compartilhe o endereço MagicDNS, assim todo mundo entra com identidade
automática.

Para controlar quem acessa, use `--host tailnet` junto com as ACLs da Tailscale. Na LAN comum, qualquer pessoa
que alcance a porta consegue entrar. Mais detalhes em [SECURITY.md](SECURITY.md).

## 🛠️ Desenvolvimento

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
Detalhes em [DISTRIBUTING.md](DISTRIBUTING.md).

<details>
<summary>Estrutura de pastas</summary>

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
├── scripts/           setup.sh (primeira instalação) · packaging.ts · set-owner.ts
├── packaging/         fórmula Homebrew · manifesto Scoop
├── install.sh         instalador macOS/Linux (install.ps1 para Windows)
├── data/              banco + backups (fora do git)
└── releases/          binários gerados (fora do git)
```
</details>

<details>
<summary>Protocolo WebSocket</summary>

JSON em `ws://host:porta/ws`. O servidor envia `intro` primeiro, e o cliente responde com `hello`.

| cliente → servidor | |
|---|---|
| `{t:"hello", token?, name?, avatar?, device?, os?}` | entra no chat; sem `token`, cria um novo dispositivo |
| `{t:"profile", name?, avatar?, device?}` | atualiza o perfil ou o nome deste dispositivo |
| `{t:"send", text, replyTo?}` | envia uma mensagem |
| `{t:"edit", id, text}` · `{t:"delete", id}` | só nas próprias mensagens |
| `{t:"history", before}` | página anterior (80 mensagens) |
| `{t:"typing"}` · `{t:"ping", at}` | |

| servidor → cliente | |
|---|---|
| `intro` | `{tailnet: {login, displayName, picture, host, os} \| null, existing}` |
| `welcome` | `{me, device, token, users, devices, messages, hasMore, online}` |
| `msg` / `edited` | `{msg}` com a prévia da resposta |
| `deleted` | `{id}` |
| `history` · `user` · `device` · `presence` · `typing` · `resync` · `pong` · `error` | |
</details>

## 📄 Licença e histórico

[Sustainable Use License 1.0](LICENSE) © Matheus ([@mathvll](https://github.com/mathvll)) · mudanças de cada
versão no [CHANGELOG](CHANGELOG.md)

Em resumo: você pode **usar, clonar e modificar** o teiachat para uso pessoal, sem fins comerciais ou dentro da
sua empresa (por exemplo, para o seu time conversar), e **compartilhar de graça** sem fins comerciais. **Não pode
vender** o teiachat nem oferecê-lo comercialmente a terceiros (como serviço pago, por exemplo). Ao redistribuir,
mantenha os avisos de licença e de copyright. O texto da licença vale sobre este resumo.

Até a versão 0.4.2 o projeto era MIT; as cópias dessas versões continuam sob MIT.
