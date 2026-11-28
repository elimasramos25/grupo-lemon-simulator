# Como publicar no GitHub e gerar Web, APK e Windows

Tudo acontece nos servidores do GitHub. Você não instala nada.

## 1. Enviar o código (só pelo navegador)
1. Entre em https://github.com/new, crie um repositório chamado `lemon-simulator` (pode ser privado).
2. **Extraia o ZIP** no seu aparelho.
3. No repositório: **Add file → Upload files** e arraste o *conteúdo* da pasta extraída (inclua as pastas `src`, `electron`, `docs`, `scripts`, `.github` e o arquivo `package-lock.json`). Depois clique em **Commit changes**.
   - O envio pelo navegador aceita até 100 arquivos por vez; este projeto tem menos que isso.
   - Pastas que começam com ponto (`.github`) podem ficar ocultas no celular. Se não aparecerem, crie os 3 arquivos em **Add file → Create new file**, digitando o caminho (ex.: `.github/workflows/ci.yml`) e colando o conteúdo.

### Alternativa pelo Codespaces (terminal no navegador)
No repositório, botão verde **Code → Codespaces → Create codespace**. Arraste a pasta extraída para o painel de arquivos e, no terminal, rode:
```
cd /workspaces/lemon-simulator
git add -A
git commit -m "Etapa 1: base do simulador"
git push
```

## 2. Conferir testes e build
Aba **Actions** → workflow **CI**. Verde = testes e build web passaram. Vermelho = abra a execução para ver o erro.

## 3. Versão web jogável (opcional, link público)
**Settings → Pages → Source: GitHub Actions**. Na próxima atualização do repositório o workflow *Publicar versão web* gera o link `https://SEU-USUARIO.github.io/lemon-simulator/`.

## 4. Gerar APK + instalador Windows
1. Aba **Releases → Draft a new release**.
2. Em *Choose a tag*, digite `v0.1.0` e **Create new tag**. Clique **Publish release**.
3. A aba **Actions → Release** compila Web, Android e Windows (de 10 a 20 minutos).
4. Ao terminar, a Release passa a ter:
   - `grupo-lemon-simulator-web.zip` (versão web)
   - `grupo-lemon-simulator.apk` (instalar no Android; permita "fontes desconhecidas")
   - `grupo-lemon-simulator-Setup-0.1.0.exe` (instalador) e `...-Portable-0.1.0.exe` (sem instalar)

Para testar sem criar tag: **Actions → Release → Run workflow**. Os arquivos ficam em *Artifacts* da execução.

## 5. Publicar novas versões
1. Edite os arquivos no GitHub (ou via github.dev, apertando `.` no repositório) e faça commit na `main`.
2. Confira o CI verde.
3. Crie uma nova Release com a tag seguinte (`v0.1.1`, `v0.2.0`...).

## Avisos honestos
- O APK é *debug* (assinado com chave de depuração): instala normalmente, mas não serve para a Play Store. Para a loja será preciso configurar uma chave de assinatura (etapa futura).
- O EXE do Windows não é assinado digitalmente; o Windows pode mostrar o aviso "SmartScreen" (clique em *Mais informações → Executar assim mesmo*).

## Atualizações do dia a dia (só web)
A versão web é o ambiente principal. Para cada atualização: envie os arquivos alterados (Add file → Upload files, mantendo as pastas) e faça commit na `main`. O CI roda os testes e o workflow *Publicar versão web* atualiza o link do jogo. Só crie uma Release (APK/EXE) quando quiser um marco instalável.
