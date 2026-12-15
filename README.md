# MapsGira

Página web (pensada para o telemóvel) que calcula percursos de bicicleta em Lisboa com prioridade a ciclovias e mostra as estações Gira mais próximas da partida e do destino.

## O que faz

- Mapa em ecrã inteiro com caixas **De** e **Para**: morada, estação Gira, localização atual (◎) ou toque no mapa. Os marcadores podem ser arrastados.
- **Gira**: a pé até à estação mais próxima → bicicleta até à estação mais próxima do destino → a pé até ao fim. Se for muito perto, sugere ir a pé.
- **Bicicleta própria**: rota direta, sem estações.
- Troço de bicicleta a **verde** (ciclovia) e **laranja** (rua); a pé a tracejado.
- Resumo com tempo, distância, % em ciclovia e nomes das estações.
- **Rigor**: de “Equilibrado” a “Só ciclovias” (muda o `road_penalty` do perfil: 1, 2, 4, 8, 25).
- **Posição ao vivo** (botão redondo): 1.º toque liga e centra, 2.º volta a centrar, 3.º desliga. Mantém o ecrã ligado onde o browser deixa.
- **Navegação** (“Iniciar navegação”): faixa com a próxima manobra e distância, voz opcional (🔊), aviso e recálculo automático quando sais da rota (> ~40 m, 3 leituras seguidas), e passagem automática a pé → bicicleta → a pé ao chegar às estações. Instruções do BRouter (`&timode=2`, `properties.voicehints`). Só funciona com a página aberta e o ecrã ligado.
- O percurso fica no endereço (`#de=…&para=…`), por isso dá para guardar ou partilhar o link.

## Como funciona

- Rotas: [BRouter](https://brouter.de) público. O perfil `data/ciclovias.brf` (copiado para `data/profile.js`; se mudares o .brf, gera de novo o .js) é o `trekking` com o parâmetro `road_penalty` e a regra `is_cycle_infra`. A página envia-o com `POST /brouter/profile` e passa o rigor com `&profile:road_penalty=N`.
- A % em ciclovia é calculada a partir de `properties.messages` (coluna `WayTags`) com a mesma regra do perfil.
- A pé: perfil `hiking-mountain` do BRouter, a 4,5 km/h.
- Moradas: [Photon](https://photon.komoot.io) (OpenStreetMap), limitado à zona de Lisboa.
- Estações: `data/stations.js`, 196 posições copiadas do CityBikes em 15/12/2026. Sem disponibilidade em tempo real (os dados estão parados desde 23/10/2026).
- Mapa: Leaflet. Mapas de fundo à escolha (botão de camadas): Limpo e Colorido (OpenFreeMap, vetoriais via MapLibre), Ciclismo (CyclOSM) e Satélite (Esri World Imagery). Todos sem chave.

## Limitações

- As ciclovias vêm do OpenStreetMap: as que ainda não estão mapeadas lá não entram nas rotas.
- Não mostra bicicletas/docas disponíveis; confirmar na app Gira.
- Depende de serviços públicos gratuitos (BRouter, Photon, mosaicos OSM) sem garantias de disponibilidade.

## Correr localmente

Basta abrir o `index.html` no browser. Para testar a localização, sirva por HTTP:

```sh
cd MapsGira
python3 -m http.server 8000
# abrir http://localhost:8000
```

A localização só funciona em `https://` ou em `localhost`.

**Simular a navegação no computador:** abre `http://localhost:8000/?sim` (ou `?sim=20` para ir 20x mais depressa, `?sim=20&desvio` para forçar um desvio e testar o recálculo), escolhe o percurso e carrega em “Iniciar navegação”.

## Publicar

É um site estático (sem build): basta pôr estes ficheiros em qualquer alojamento estático com HTTPS (GitHub Pages, Netlify, Cloudflare Pages…).
