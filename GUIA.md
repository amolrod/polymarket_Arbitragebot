# 🤖 Polymarket Arbitrage Bot — Guía de Uso

---

## 1. ¿Qué hace este bot?

El bot escanea **todos los mercados activos** de [Polymarket](https://polymarket.com) cada 15 segundos buscando **oportunidades de arbitraje**.

### La estrategia: Sum-of-Probabilities Arbitrage

En Polymarket, cada mercado tiene dos tokens: **YES** y **NO**. Cuando el mercado se resuelve, el token ganador vale **$1.00** y el perdedor **$0.00**.

Si puedes comprar YES + NO por **menos de $1.00 en total**, tienes un profit garantizado:

```
Ejemplo:

  Mercado: "¿Ganará el Real Madrid la Champions?"
  YES ask: $0.47    ← precio más bajo al que alguien VENDE tokens YES
  NO ask:  $0.48    ← precio más bajo al que alguien VENDE tokens NO
  ─────────────────
  Total:   $0.95    ← pagas $0.95 por algo que siempre vale $1.00

  Inversión: $10 en YES + $10 en NO = $20 total
  Payout:    ~$20.53 (el lado ganador paga $1/token)
  Fees:      ~$0.02 (0.1% taker fee)
  Profit:    ~$0.51 (~2.5% ROI)
```

> ⚠️ **Nota importante sobre bid vs ask:**
> - **Ask** = precio al que los vendedores ofrecen tokens → **lo que tú pagas al comprar**
> - **Bid** = precio al que los compradores quieren comprar → **lo que tú recibirías al vender**
>
> El bot usa **precios ask** (sell side) porque eso es lo que realmente pagas.
> Si Polymarket muestra un precio de $0.53 para YES, eso es el ask. El bid podría ser $0.47.
> La suma de bids casi siempre es < $1.00 (eso es normal, no es arbitraje).
> Solo cuando la **suma de asks < $1.00** hay una oportunidad real.

**¿Por qué funciona?** Porque los orderbooks de YES y NO son independientes. A veces la suma de los mejores asks (precios de venta) baja temporalmente por debajo de $1.00 — especialmente en mercados con menor liquidez o en momentos de volatilidad.

---

## 2. Iniciar el Bot

### Primera vez (setup completo)

```bash
# 1. Instalar Bun (si no lo tienes)
curl -fsSL https://bun.sh/install | bash

# 2. Instalar dependencias
cd ~/Desktop/polymarket
bun install

# 3. Copiar y configurar variables de entorno (ya hecho)
cp .env.example .env
```

### Arrancar en modo DRY RUN (sin dinero real)

```bash
bun run dry-run
```

Esto es lo **recomendado** para empezar. El bot escanea mercados reales y detecta oportunidades reales, pero **no ejecuta trades**. Solo simula.

### Arrancar con hot-reload (desarrollo)

```bash
bun run dev
```

Se reinicia automáticamente cuando editas el código.

### Arrancar en producción

```bash
bun run start
```

### Detener el bot

Pulsa `Ctrl+C`. El bot se apaga limpiamente y muestra un resumen de la sesión.

---

## 3. Leer los Logs (qué significan)

Cuando arrancas el bot, ves algo así:

```
[INFO ] [Bot] 🚀 Starting Polymarket Arbitrage Bot...
[INFO ] [Bot]    Mode: 🧪 DRY RUN (paper trading)     ← modo actual
[INFO ] [Bot]    Scan interval: 15000ms                ← escanea cada 15s
[INFO ] [Bot]    Threshold: 2.5%                       ← umbral mínimo de oportunidad
[INFO ] [Bot]    Max position: $100                    ← máximo por lado
```

### Durante un scan

```
[INFO ] [Bot] 📡 Scan #1 starting...                  ← empieza escaneo
[INFO ] [PolymarketAPI] Fetching active markets...     ← descargando mercados
[INFO ] [PolymarketAPI] Found 500 active markets...    ← mercados encontrados
```

### Cuando detecta una oportunidad

```
[INFO ] [SumArbitrage] 🎯 Opportunity detected!
  market: "Pisa SC vs. AC Milan: O/U 2.5"
  score: "0.0300"                                      ← 3% de descuento
  expectedProfit: "$3.88"                              ← profit estimado
  expectedROI: "1.94%"                                 ← retorno sobre inversión
  size: "$100.00/side"                                 ← cuánto invierte por lado
```

### Cuando ejecuta un trade (dry-run)

```
[INFO ] [OrderExecutor] 🧪 [DRY RUN] Simulated YES order
  tokenId: "7182184..."     price: 0.47 (ask)   size: 21.28 tokens
[INFO ] [OrderExecutor] 🧪 [DRY RUN] Simulated NO order
  tokenId: "1273896..."     price: 0.48 (ask)   size: 20.83 tokens
[INFO ] [OrderExecutor] ✅ Arbitrage executed successfully
  totalInvested: $20.00    expectedProfit: $0.51
```

### Resumen al cerrar

```
[INFO ] [Bot] 📈 Session Summary:
[INFO ] [Bot]    Uptime: 1.2h
[INFO ] [Bot]    Total scans: 288
[INFO ] [Bot]    Opportunities found: 5
[INFO ] [Bot]    Trades executed: 3
[INFO ] [Bot]    Estimated PnL: $11.64
```

### Errores y alertas

```
[WARN ] [Bot] ⏸️ Skipping scan – circuit breaker active     ← bot pausado por errores
[ERROR] [RiskManager] 🛑 Circuit breaker activated!          ← 3 errores seguidos
[ERROR] [RiskManager] 🛑 STOP-LOSS triggered! Loss: 6%      ← pérdidas excesivas
```

---

## 4. ¿Cuánto dinero mete a cada trade?

El bot calcula la cantidad óptima siguiendo estas reglas:

| Regla | Valor | Configurable |
|-------|-------|:---:|
| **Máximo por lado** | $100 | ✅ `MAX_POSITION_SIZE` |
| **No más del 50% de la liquidez** disponible | Automático | — |
| **Mínimo por trade** | $5 | — |
| **Se elige el menor** de los dos | Automático | — |

### Ejemplo práctico

```
Mercado: "¿Ganará Trump las elecciones?"
  YES orderbook: hay $300 en los 5 mejores asks (sell side)
  NO orderbook:  hay $180 en los 5 mejores asks (sell side)

  Cálculo:
    Max configurado:      $10
    50% liquidez YES:     $150
    50% liquidez NO:      $90   ← el más restrictivo

  → Tamaño final: $10 por lado ($20 total)
```

El bot mira la liquidez del **lado ask** (vendedores) porque es lo que necesita consumir para comprar.

---

## 5. Filtros: por qué descarta oportunidades

No toda oportunidad se ejecuta. El bot aplica 6 filtros en cascada:

```
Mercados escaneados: 500
  │
  ├─ ❌ sum of asks >= 1.00 o score < 2.5% → descartado (no hay edge)
  │
  ├─ ❌ Liquidez < $100/lado               → descartado (mercado muy fino)
  │
  ├─ ❌ Tamaño calculado < $5              → descartado (no vale la pena)
  │
  ├─ ❌ Slippage > 50 bps (0.5%)          → descartado (se comería el profit)
  │
  ├─ ❌ Profit < $0.50                     → descartado (mínimo rentable)
  │
  ├─ ❌ ROI < 0.5%                         → descartado (riesgo no justificado)
  │
  └─ ✅ Oportunidad válida → EJECUTAR
```

---

## 6. Gestión de Riesgo

| Protección | Qué hace | Config |
|------------|----------|--------|
| **Max posiciones** | No abre más de 3 trades simultáneos | `MAX_OPEN_POSITIONS=3` |
| **Max exposición** | No usa más del 80% del capital en trades abiertos | Automático |
| **Stop-loss** | Para el bot si pierde >5% del capital | `STOP_LOSS_PERCENT=5` |
| **Circuit breaker** | Pausa el bot tras 3 errores consecutivos seguidos | `MAX_CONSECUTIVE_ERRORS=3` |
| **Rate limiting** | Respeta los límites de la API de Polymarket | Automático |

---

## 7. Configuración (archivo `.env`)

```bash
# ===== LO QUE MÁS VAS A TOCAR =====

DRY_RUN=true                    # true = simulación, false = dinero real
MAX_POSITION_SIZE=100           # USD máximo por lado de cada trade
OPPORTUNITY_THRESHOLD=0.025     # Umbral mínimo (0.025 = 2.5%)
SCAN_INTERVAL_MS=15000          # Milisegundos entre scans (15s)
MAX_SCAN_PAGES=20               # Páginas de mercados a escanear (×100 = 2000 max)
MIN_LIQUIDITY=1000              # Liquidez mínima del mercado (USD)
LOG_LEVEL=info                  # error | warn | info | debug

# ===== PROTECCIÓN =====

MAX_OPEN_POSITIONS=3            # Máximo trades abiertos simultáneos
STOP_LOSS_PERCENT=5             # Para si pierde más de este % del capital
MAX_CONSECUTIVE_ERRORS=3        # Errores seguidos antes de pausar

# ===== AVANZADO (normalmente no tocar) =====

POLYMARKET_API_KEY=...          # Generado con: bun run generate-keys
POLYMARKET_API_SECRET=...       #
POLYMARKET_API_PASSPHRASE=...   #
POLYMARKET_PRIVATE_KEY=0x...    # Tu wallet de MetaMask
DATABASE_URL=...                # PostgreSQL (opcional)
ALERT_WEBHOOK_URL=...           # Webhook de Slack/Discord (opcional)
```

### Ajustes recomendados según perfil

| Perfil | `MAX_POSITION_SIZE` | `THRESHOLD` | `MIN_LIQUIDITY` |
|--------|:---:|:---:|:---:|
| 🐣 Principiante | $20 | 0.03 (3%) | 5000 |
| 🏃 Moderado | $100 | 0.025 (2.5%) | 1000 |
| 🦈 Agresivo | $500 | 0.015 (1.5%) | 500 |

> A menor threshold, más oportunidades detecta pero con menos margen.
> A menor liquidez mínima, más mercados escanea pero con más riesgo de slippage.

---

## 8. Pasar a LIVE Trading

⚠️ **Antes de activar trading real:**

1. Deja el bot en **dry-run al menos 24-48h** para ver cuántas oportunidades detecta
2. Verifica que tu wallet tiene **USDC en Polygon** (chain 137)
3. Empieza con `MAX_POSITION_SIZE=20` (cantidades pequeñas)
4. Ten una wallet **dedicada solo para el bot** con fondos limitados

### Activar:

```bash
# En .env, cambiar:
DRY_RUN=false
```

Y reiniciar el bot:

```bash
bun run start
```

Los logs dirán:
```
[INFO ] [Bot]    Mode: 💰 LIVE TRADING
```

---

## 9. Comandos Rápidos

| Comando | Qué hace |
|---------|----------|
| `bun run start` | Arranca el bot |
| `bun run dry-run` | Arranca en modo simulación |
| `bun run dev` | Arranca con hot-reload |
| `bun test` | Ejecuta los tests |
| `bun run typecheck` | Verifica el TypeScript |
| `bun run generate-keys` | Genera credenciales CLOB API |

---

## 10. Preguntas Frecuentes

**¿Necesito tener Polymarket abierto en el navegador?**
No. El bot se conecta directamente a las APIs.

**¿Cuánto profit puedo esperar?**
Depende del mercado. Las oportunidades reales (donde la suma de asks < $1.00) son **poco frecuentes** pero existen, especialmente en mercados con menor liquidez o durante momentos de alta volatilidad. Con €10/lado, los profits individuales serán pequeños ($0.10-$0.50 por trade) pero sin riesgo teórico.

**¿Puede perder dinero?**
En teoría la estrategia es libre de riesgo (compras ambos lados). En la práctica, los riesgos son:
- **Ejecución parcial**: solo se llena un lado → exposición direccional
- **Slippage**: el precio se mueve entre detección y ejecución
- **Fees**: si el margen es muy bajo, los fees se comen el profit
- **Smart contract risk**: el propio protocolo de Polymarket

**¿Qué pasa si cierro la terminal?**
El bot se detiene. Para dejarlo corriendo 24/7, usa `screen`, `tmux`, o un servidor.

```bash
# Con tmux:
tmux new -s polybot
bun run start
# Ctrl+B, luego D para desconectar
# tmux attach -t polybot para reconectar
```

**¿Cómo veo el historial de trades?**
Si configuras `DATABASE_URL` con PostgreSQL, todo se guarda en las tablas `trades` y `opportunities`. Sin DB, los logs en consola son tu registro.
