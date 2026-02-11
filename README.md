# Polymarket Arbitrage Bot

Bot de trading automatizado que detecta y ejecuta oportunidades de arbitraje en [Polymarket](https://polymarket.com) — el mayor mercado de predicciones descentralizado.

## 🎯 Estrategia

**Sum-of-Probabilities Arbitrage**: El bot escanea mercados activos buscando casos donde la suma de los mejores bids de YES + NO sea significativamente menor a $1.00. Al comprar ambos lados, se garantiza un profit cuando el mercado se resuelva.

```
Ejemplo:
  YES bid: $0.48  |  NO bid: $0.48  |  Suma: $0.96
  Inversión: $100 YES + $100 NO = $200
  Payout: ~$208.33 (el lado ganador paga $1/token)
  Profit: ~$8 (~4% ROI) después de fees
```

## 📁 Estructura del Proyecto

```
src/
├── config/
│   ├── environment.ts    # Variables de entorno con validación Zod
│   └── constants.ts      # Endpoints, rate limits, constantes
├── services/
│   ├── PolymarketAPI.ts  # Wrapper Gamma + CLOB APIs
│   ├── RateLimiter.ts    # Token-bucket rate limiter
│   ├── OrderExecutor.ts  # Creación y firma de órdenes
│   ├── DatabaseService.ts# Logging PostgreSQL
│   └── RiskManager.ts    # Validaciones pre-trade
├── strategies/
│   ├── BaseStrategy.ts   # Clase abstracta
│   └── SumArbitrage.ts   # Estrategia de arbitraje
├── models/
│   ├── Market.ts         # Tipos de mercado y orderbook
│   ├── Order.ts          # Tipos de órdenes y trades
│   └── Opportunity.ts    # Tipos de oportunidades
├── utils/
│   ├── logger.ts         # Logging con colores + alertas webhook
│   ├── calculations.ts   # Funciones matemáticas
│   └── validation.ts     # Validación de inputs
├── bot.ts                # Loop principal del bot
└── index.ts              # Entry point
```

## 🚀 Quick Start

### Prerrequisitos

- [Bun](https://bun.sh) v1.1+
- PostgreSQL (local o Supabase)
- Cuenta de Polymarket con API key
- Wallet con USDC en Polygon

### Instalación

```bash
# Instalar Bun (si no lo tienes)
curl -fsSL https://bun.sh/install | bash

# Clonar e instalar
git clone <repo-url>
cd polymarket
bun install

# Configurar variables de entorno
cp .env.example .env
# Editar .env con tus credenciales
```

### Ejecutar

```bash
# Modo dry-run (paper trading) — RECOMENDADO para empezar
bun run dry-run

# Modo desarrollo con hot-reload
bun run dev

# Producción
bun run start
```

### Tests

```bash
bun test               # Ejecutar tests
bun test --watch       # Tests en modo watch
bun test --coverage    # Cobertura de código
```

## ⚙️ Configuración

| Variable | Default | Descripción |
|----------|---------|-------------|
| `POLYMARKET_API_KEY` | — | API key de Polymarket |
| `POLYMARKET_PRIVATE_KEY` | — | Private key de tu wallet (hex) |
| `DATABASE_URL` | — | Connection string PostgreSQL |
| `MIN_LIQUIDITY` | 5000 | Liquidez mínima del mercado (USD) |
| `OPPORTUNITY_THRESHOLD` | 0.025 | Threshold de oportunidad (2.5%) |
| `MAX_POSITION_SIZE` | 100 | Máximo USD por lado |
| `MAX_OPEN_POSITIONS` | 3 | Máximo posiciones abiertas |
| `SCAN_INTERVAL_MS` | 15000 | Intervalo de escaneo (ms) |
| `DRY_RUN` | true | Paper trading (sin ejecutar) |
| `STOP_LOSS_PERCENT` | 5 | Stop-loss % del capital |

## 🛡️ Gestión de Riesgo

- **Max exposure**: $100 por oportunidad (configurable)
- **Max posiciones**: 3 simultáneas
- **Stop-loss**: Se detiene si pierde >5% del capital
- **Circuit breaker**: Pausa automática después de 3 errores consecutivos
- **Rate limiting**: Token-bucket que respeta límites de la API
- **Retry logic**: Backoff exponencial (1s, 2s, 4s) con máximo 3 reintentos

## 🔐 Seguridad

- Las API keys y private keys **NUNCA** se hardcodean
- Validación de todas las respuestas de la API con Zod
- Circuit breaker para prevenir pérdidas en cascada
- Error 401/403 → alerta crítica + bot se detiene

## 📊 Monitoreo

- Logs estructurados con colores (console nativo de Bun)
- Métricas de cada scan: mercados, oportunidades, trades
- Alertas via webhook (Slack/Discord) para trades y errores críticos
- PostgreSQL para historial completo de trades y oportunidades

## ⚠️ Disclaimer

Este software es experimental y se proporciona "as-is". El trading de activos financieros conlleva riesgos. Úsalo bajo tu propia responsabilidad. Siempre empieza con el modo **dry-run** y cantidades pequeñas.

## 📄 Licencia

MIT
