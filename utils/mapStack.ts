/**
 * Stack de mapa do Peça Já (decisão de produto).
 *
 * Escolhido: OSM tiles + OSRM (rota por ruas) no web; react-native-maps + OSRM no nativo.
 *
 * Por quê (vs Google Maps JS/SDK e Mapbox):
 * - Zero custo / sem billing / sem API key obrigatória (Expo Go + staging).
 * - Polyline azul personalizada (entregador→loja / →cliente) 100% sob nosso controle.
 * - Cliente e entregador ficam DENTRO do app (sem deep link).
 * - Google Maps exige Cloud Billing + chave; CSP/Expo Go complicam JS API no web.
 * - Mapbox também exige token e cobrança após cota.
 *
 * Quando migrar para Google: só com EXPO_PUBLIC_GOOGLE_MAPS_API_KEY + billing e CSP
 * liberando maps.googleapis.com / *.gstatic.com no script-src.
 */

export const MAP_STACK = {
  webRenderer: 'osm-tiles+svg-polyline',
  nativeRenderer: 'react-native-maps',
  routing: 'osrm-public+local-fallback',
} as const;
