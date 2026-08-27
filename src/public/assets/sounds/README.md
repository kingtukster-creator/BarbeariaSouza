# Efeitos sonoros (UI sounds)

Esta pasta deve conter os **4 arquivos de áudio** referenciados por
`src/public/js/audio.js`. Use formatos **MP3** (leve, ~5–30 KB cada),
curtos (0,2–1,2 s) e sutis — feedback de interface, NÃO música.

## Arquivos esperados

| Arquivo                     | Dispara em (app.js)                          | Caracteristica                                         |
|----------------------------|----------------------------------------------|--------------------------------------------------------|
| `sound_click_subtle.mp3`   | Selecionar slot (Etapa 3); botões "Continuar"  | Clique seco, elegante, curto (~0,15–0,3 s)             |
| `sound_snip_shaver.mp3`    | Botão "Confirmar Agendamento" (Etapa 4)        | Tesoura/maquina de barbear, bem curtinho (~0,3–0,6 s) |
| `sound_success_chime.mp3`  | Abertura do Modal de Sucesso                  | Chime suave de confirmação (~0,8–1,2 s)               |
| `sound_navigation_back.mp3`| Botão "Voltar"                                 | Clique mais grave (~0,2–0,4 s)                        |

## Onde conseguir (bancos gratuitos, com licença comercial)

- **Pixabay Sounds** — https://pixabay.com/sound-effects/  (CC0/royalty-free, busca
  por "click", "snip", "scissors", "success", "pop"). Recomendado.
- **Mixkit** — https://mixkit.co/free-sound-effects/  (licenca gratuita p/ comercial).
- **Freesound.org** — https://freesound.org/  (filtrar por "CC0"; exige conta).
- **Google Resonance Audio / terminaltools** — bons pops de UI sem copyright.

> Otimize o tamanho: converta para **mono, 128 kbps** (ou 96 kbps) com
> `ffmpeg -i entrada.wav -ac 1 -b:a 96k saida.mp3`. Suficiente para feedback de UI.

## Edição rápida (opcional)

- Recorte e fade-out: **Audacity** (gratis) ou https://www.audacityteam.org/
- Normalize o volume para -3 dB para evitar picos dessoros.

## Fallback se faltar um arquivo

O `AudioService` (`audio.js`) ignora silenciosamente arquivos ausentes —
a UI continua funcionando, apenas sem som naquele evento. Nenhum erro quebra a pagina.
