import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  doublePrecision,
  jsonb,
} from "drizzle-orm/pg-core";

export interface StrategyParams {
  bbPeriod: number;
  bbStd: number;
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  emaFast: number;
  emaSlow: number;
  // MACD (estrategia "macd")
  macdFast?: number;
  macdSlow?: number;
  macdSignal?: number;
  // Canal Donchian (estrategia "donchian")
  donchianPeriod?: number;
  // Filtro ADX aplicable a cualquier estrategia
  adxFilter?: "off" | "trend" | "range";
  adxPeriod?: number;
  adxThreshold?: number;
}

export interface IndicatorsSnapshot {
  close?: number;
  rsi?: number;
  bbUpper?: number;
  bbMiddle?: number;
  bbLower?: number;
  emaFast?: number;
  emaSlow?: number;
  tradersMoodCallPct?: number;
  reason?: string;
}

/** Datos reales de IQ Option que publica el motor Python en cada ciclo. */
export interface LiveSnapshot {
  pair: string;
  market: string;
  payoutPct: number;
  moodCallPct: number;
  balance: number;
  accountType: string;
  timeframeSeconds: number;
  candles: {
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
  updatedAt: string;
}

/** Vela compacta: [timestamp (s), open, high, low, close]. */
export type CompactCandle = [number, number, number, number, number];

// ==========================================
// Better Auth Core Tables + Admin RBAC
// ==========================================

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  role: text("role").notNull().default("user"), // admin | user
  isSuspended: boolean("is_suspended").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// ==========================================
// IQ Option Trading Bot Configuration
// ==========================================

export const botConfig = pgTable("bot_config", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),

  // IQ Option Credentials & Session Auth (Password, SSID Token & 2FA)
  iqAuthMethod: text("iq_auth_method").notNull().default("PASSWORD"), // PASSWORD | SSID
  iqEmail: text("iq_email"),
  iqPasswordEncrypted: text("iq_password_encrypted"),
  iqSsidEncrypted: text("iq_ssid_encrypted"),
  iqTwoFactorCode: text("iq_two_factor_code"),
  accountType: text("account_type").notNull().default("PRACTICE"), // PRACTICE | REAL
  executionMode: text("execution_mode").notNull().default("CLOUD_DEMO"), // CLOUD_DEMO | IQ_WORKER
  isRunning: boolean("is_running").notNull().default(false),

  // Markets & Assets (Binarias, Digitales, Forex, Crypto + auto OTC)
  marketTypes: jsonb("market_types")
    .$type<string[]>()
    .notNull()
    .default(["binary", "digital", "crypto"]),
  activePairs: jsonb("active_pairs")
    .$type<string[]>()
    .notNull()
    .default(["EURUSD", "GBPUSD", "USDJPY", "EURJPY", "BTCUSD"]),
  preferOtc: boolean("prefer_otc").notNull().default(true),
  timeframeSeconds: integer("timeframe_seconds").notNull().default(60),
  expirationMinutes: integer("expiration_minutes").notNull().default(1),
  minPayout: integer("min_payout").notNull().default(80),

  // Pro Execution Features (Traders Mood, Non-Repainting Candle Sync, Webhook)
  useTradersMood: boolean("use_traders_mood").notNull().default(true),
  minMoodPct: integer("min_mood_pct").notNull().default(55),
  candleSyncMode: boolean("candle_sync_mode").notNull().default(true),
  webhookToken: text("webhook_token"),

  // Strategy Configuration
  strategy: text("strategy").notNull().default("bollinger_rsi"), // bollinger_rsi | ema_rsi | mhi | confluence
  strategyParams: jsonb("strategy_params")
    .$type<StrategyParams>()
    .notNull()
    .default({
      bbPeriod: 20,
      bbStd: 2.0,
      rsiPeriod: 14,
      rsiOversold: 30,
      rsiOverbought: 70,
      emaFast: 9,
      emaSlow: 21,
    }),

  // Dynamic Risk Management (Acorde al monto / balance)
  sizingMode: text("sizing_mode").notNull().default("percent_balance"), // percent_balance | fixed | soros | martingale
  riskPercent: doublePrecision("risk_percent").notNull().default(1.5),
  fixedAmount: doublePrecision("fixed_amount").notNull().default(2.0),
  maxMartingaleSteps: integer("max_martingale_steps").notNull().default(1),
  martingaleMultiplier: doublePrecision("martingale_multiplier")
    .notNull()
    .default(2.2),
  sorosLevels: integer("soros_levels").notNull().default(2),
  dailyStopWinPct: doublePrecision("daily_stop_win_pct").notNull().default(8.0),
  dailyStopLossPct: doublePrecision("daily_stop_loss_pct")
    .notNull()
    .default(5.0),

  // Live Balance & Worker Telemetry
  currentBalance: doublePrecision("current_balance").notNull().default(10000.0),
  startingDayBalance: doublePrecision("starting_day_balance")
    .notNull()
    .default(10000.0),
  consecutiveLosses: integer("consecutive_losses").notNull().default(0),
  consecutiveWins: integer("consecutive_wins").notNull().default(0),
  lastWinProfit: doublePrecision("last_win_profit").notNull().default(0),
  workerStatus: text("worker_status").notNull().default("offline"),
  workerMessage: text("worker_message").default(
    "Listo en modo Demo (10,000 USD virtuales)"
  ),
  lastHeartbeatAt: timestamp("last_heartbeat_at"),
  liveSnapshot: jsonb("live_snapshot").$type<LiveSnapshot>(),

  // Controles de riesgo adicionales (ver src/lib/risk.ts y worker/risk.py)
  maxTradesPerDay: integer("max_trades_per_day").notNull().default(0), // 0 = sin límite
  lossStreakPause: integer("loss_streak_pause").notNull().default(0), // 0 = desactivado
  pauseMinutes: integer("pause_minutes").notNull().default(30),
  pausedUntil: timestamp("paused_until"),
  tradingHoursStart: integer("trading_hours_start").notNull().default(0),
  tradingHoursEnd: integer("trading_hours_end").notNull().default(0), // inicio == fin: todo el día
  tzOffsetMinutes: integer("tz_offset_minutes").notNull().default(0),
  maxDrawdownPct: doublePrecision("max_drawdown_pct").notNull().default(0), // 0 = sin tope
  peakBalance: doublePrecision("peak_balance").notNull().default(0),
  peakAccountType: text("peak_account_type"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Velas cerradas REALES de IQ Option que acumula el motor (una fila por usuario + par + temporalidad).
// Tabla aparte para no cargar miles de velas en cada consulta del panel.
export const candleHistory = pgTable("candle_history", {
  id: text("id").primaryKey(), // `${userId}:${pair}:${timeframeSeconds}`
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  pair: text("pair").notNull(),
  timeframeSeconds: integer("timeframe_seconds").notNull(),
  candles: jsonb("candles").$type<CompactCandle[]>().notNull(),
  candleCount: integer("candle_count").notNull().default(0),
  firstTs: doublePrecision("first_ts"),
  lastTs: doublePrecision("last_ts"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const tradeLog = pgTable("trade_log", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  externalOrderId: text("external_order_id"),
  accountType: text("account_type").notNull().default("PRACTICE"),
  marketType: text("market_type").notNull().default("binary"),
  asset: text("asset").notNull(),
  direction: text("direction").notNull(), // CALL | PUT | BUY | SELL
  strategy: text("strategy").notNull(),
  stakeAmount: doublePrecision("stake_amount").notNull(),
  balanceBefore: doublePrecision("balance_before").notNull(),
  payoutPct: doublePrecision("payout_pct").notNull().default(85),
  entryPrice: doublePrecision("entry_price").notNull(),
  exitPrice: doublePrecision("exit_price"),
  expirationMinutes: integer("expiration_minutes").notNull().default(1),
  martingaleStep: integer("martingale_step").notNull().default(0),
  status: text("status").notNull().default("OPEN"), // OPEN | WIN | LOSS | EQUAL
  profit: doublePrecision("profit").notNull().default(0),
  indicatorsSnapshot: jsonb("indicators_snapshot").$type<IndicatorsSnapshot>(),
  openedAt: timestamp("opened_at").notNull().defaultNow(),
  closedAt: timestamp("closed_at"),
});

export const accessLog = pgTable("access_log", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  userName: text("user_name").notNull(),
  userEmail: text("user_email").notNull(),
  eventType: text("event_type").notNull().default("SIGN_IN"), // SIGN_UP | SIGN_IN
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  deviceType: text("device_type").notNull().default("Escritorio"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const systemSettings = pgTable("system_settings", {
  id: text("id").primaryKey(), // "global"
  smtpSenderEmail: text("smtp_sender_email")
    .notNull()
    .default("lanxatechnology@gmail.com"),
  smtpAppPasswordEncrypted: text("smtp_app_password_encrypted"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
