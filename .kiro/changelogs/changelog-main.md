# Changelog — main

## [No publicado]

### Agregado
- Se creó microservicio de anuncios (`@tournament/announcements`) en puerto 3007 con CRUD completo, validación Zod y roles
- Se creó microservicio de pagos (`@tournament/payments`) en puerto 3008 con CRUD completo, validación Zod y roles
- Se creó microservicio de galería (`@tournament/gallery`) en puerto 3009 con operaciones GET/POST/DELETE, validación Zod y roles

### Seguridad
- Se implementó protección brute-force en login: max 5 intentos por email en 15 min, lockout de 15 min, respuesta 429 con Retry-After (`login-rate-limit.middleware.ts`)
- Se activó Content Security Policy (CSP) en Helmet: `default-src 'self'`, `script-src 'self'`, inline styles para Angular, WebSocket y Firebase en connect-src, frames y objects bloqueados
- Se implementó refresh token con rotación: tabla `refresh_tokens`, hash SHA-256 almacenado, revocación en logout/change-password, endpoint `POST /auth/refresh`
- Se creó flujo de recuperación de contraseña: tabla `password_reset_tokens`, endpoints `POST /auth/forgot-password` y `POST /auth/reset-password`, tokens de un solo uso con expiración de 1 hora
- Se refactorizó `auth.routes.ts` a factory pattern (`buildAuthRouter(pool)`) para usar el pool compartido de DB, eliminando la instancia duplicada de conexiones

### Agregado
- Se creó migración `1749600036000_create-refresh-tokens.js`: tablas `refresh_tokens` y `password_reset_tokens` con índices y constraints
- Se creó middleware `login-rate-limit.middleware.ts`: tracking en memoria con limpieza periódica, funciones exportadas `recordFailedAttempt`, `resetAttempts`, `isLockedOut`
- Se agregó endpoint `POST /auth/refresh` para renovar sesión sin re-login
- Se agregó endpoint `POST /auth/forgot-password` con prevención de enumeración de emails
- Se agregó endpoint `POST /auth/reset-password` con validación de token y revocación de refresh tokens

### Cambiado
- `server-unified.ts`: importa `buildAuthRouter` en vez de `authRouter`, construye auth router con pool compartido
- `server-unified.ts`: Helmet configurado con CSP completo en vez de `contentSecurityPolicy: false`
- Cookie de acceso ahora tiene `maxAge: 1h` (alineado con JWT expiry), refresh cookie en path `/auth` con `maxAge: 7d`

### Agregado
- Se creó `Dockerfile` multi-stage (builder + runner, `node:20-alpine`): compila TypeScript en el stage builder, instala solo dependencias de producción en el runner, usuario no-root `olimpic`, health check integrado
- Se creó `.dockerignore`: excluye `node_modules`, `dist-unified`, `.env`, archivos de test, `.git`, y herramientas de DB del contexto de imagen
- Se crearon tests unitarios para el gateway (`src/middleware/login-rate-limit.test.ts`): 9 tests cubriendo `recordFailedAttempt`, `isLockedOut` y `resetAttempts` incluyendo case-insensitivity
- Se crearon tests unitarios para esquemas de auth (`src/routes/auth.schemas.test.ts`): 15 tests cubriendo `loginSchema`, `forgotPasswordSchema`, `resetPasswordSchema` y `changePasswordSchema`
- Se agregó `vitest@3.2.1` a `services/gateway` con script `test` y `vitest.config.ts`
- Se agregó `PagedResult<T>` a `@tournament/shared` (`shared/src/types/index.ts`) para tipado consistente de respuestas paginadas

### Cambiado
- **Paginación real en backend**: `TournamentsRepository.findAll`, `TeamsRepository.findAll` y `MatchesRepository.findAll` ahora usan `COUNT(*) OVER()` + `LIMIT/OFFSET` — devuelven `PagedResult<T>` con `{data, total, page, pageSize}`
- `TournamentsService.getAll`, `TeamsService.getAll` y `MatchesService.getAll` retornan `PagedResult<T>` en vez de arrays
- Routers de tournaments, teams y matches: endpoint `GET /` devuelve `{data, total, page, pageSize}` en lugar de solo `{data}`
- `TeamsRepository.findAll`: corregido bug de índice incorrecto en parámetros LIMIT/OFFSET del query
- `backend/.github/workflows/ci.yml`: se agregó paso `Test gateway` al final del pipeline de CI

### Verificado como ya implementado
- PWA: `manifest.webmanifest`, `sw.js` con estrategias cache-first/network-first, registro en `index.html` — ya estaba completo
- Frontend CI: `frontend/.github/workflows/ci.yml` ya existía con build production + check bundle size

### Seguridad
- Se refactorizó `authorization.middleware.ts` a factory pattern (`buildAuthorizationMiddleware(pool)`) — elimina pool duplicado, reutiliza el pool compartido de `server-unified.ts`
- Se agregó header `Retry-After` en la respuesta 429 del rate-limit global, con segundos restantes del window y mensaje en español

### Agregado
- Se creó tabla `audit_log` (migración `1749600037000`): registra INSERT/UPDATE/DELETE con `old_data`, `new_data` (JSONB), `performed_by`, `performed_at`, y `metadata`
- Se agregó columna `modified_by` (UUID FK → users) a tablas `tournaments`, `teams` y `matches`
- Se creó `AuditService` en `@tournament/shared` (`shared/src/audit/audit.service.ts`): métodos `log()` y `logBatch()` para insertar en `audit_log` de forma no-blocking
- Se creó endpoint `GET /teams/:id/players/:playerId/stats` — retorna estadísticas agregadas por jugador: goles, tarjetas, partidos jugados, promedio por partido, cambios, y ratio V/E/D

### Cambiado
- `server-unified.ts`: usa `buildAuthorizationMiddleware(pool)` en vez de importar middleware estáticos (elimina pool duplicado)
- `rate-limit.middleware.ts`: custom handler con `Retry-After` header y respuesta JSON en español

### Agregado
- Se integró `AuditService` en los routers de tournaments, teams y matches: cada POST/PUT/DELETE registra la acción en `audit_log` con `performed_by` del usuario autenticado
- Se creó `email.service.ts` en gateway: envía emails transaccionales vía SMTP (Nodemailer) en producción, log en desarrollo
- Se creó función `sendPasswordResetEmail` con template HTML responsive para el enlace de reset
- Se creó migración `1749600038000_add-composite-indexes`: 6 índices compuestos para `matches`, `match_events`, `match_scorers`, `match_sanctions` y `standings`
- Se agregaron variables SMTP al `.env.example` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `FRONTEND_URL`)

### Cambiado
- `buildTournamentsRouter`, `buildTeamsRouter`, `buildMatchesRouter`: aceptan segundo parámetro opcional `AuditService` para audit logging
- `server-unified.ts`: instancia `AuditService` con pool compartido y lo pasa a los 3 routers principales
- `auth.routes.ts` → `forgot-password`: reemplazado TODO por llamada real a `sendPasswordResetEmail()`

### Seguridad
- Se creó módulo de sanitización HTML (`shared/src/sanitize/sanitize.ts`): funciones `stripHtml()` (elimina todo tag) y `sanitizeHtml()` (allowlist: b, i, em, strong, u, br, p, ul, ol, li, a)
- Se integró `stripHtml()` en mensajes de chat (WebSocket): todo contenido se sanitiza antes de persistir
- Se integró `sanitizeHtml()` en el router de announcements (POST y PUT): permite formato inline pero elimina scripts/eventos

### Agregado
- Health endpoint enriquecido: `/health/live` (liveness — siempre responde), `/health/ready` (readiness — verifica DB), `/health` (detallado — pool stats, memory, uptime, version)
- Se creó tabla `seasons` (migración `1749600039000`): agrupa torneos por temporada con nombre, slug, fechas, y flag `is_active`
- Se agregó columna `season_id` (UUID FK → seasons) en `tournaments` para vincular torneos a temporadas históricas
- Se creó módulo `shared/src/sanitize/sanitize.ts` exportado desde `@tournament/shared`

### Cambiado
- `MatchesRepository.finishMatch`: envuelto en transacción explícita (BEGIN/COMMIT/ROLLBACK) — si falla cualquier paso, el match permanece en `in_progress`
- `TournamentsRepository.deletePhase`: ahora permite eliminar fases con partidos solo-programados (los elimina automáticamente), pero bloquea eliminación si hay partidos `in_progress` o `finished`
- Mensaje de error en eliminación de fase mejorado: ahora indica en español qué hacer

### Agregado
- Se creó `CircuitBreaker` en `@tournament/shared` (`shared/src/resilience/circuit-breaker.ts`): estados CLOSED/OPEN/HALF_OPEN, configurable por threshold y recovery timeout, métodos `exec()` y `execWithFallback()`
- Se creó `writeLoggerMiddleware` que registra todas las operaciones de escritura (POST/PUT/PATCH/DELETE) con userId, correlationId, statusCode y duración en ms
- Se creó migración `1749600040000_add-soft-delete`: columnas `is_deleted`, `deleted_at`, `deleted_by` en tournaments y teams, con partial indexes para registros activos

### Cambiado
- `TournamentsRepository.delete`: ahora realiza soft-delete (SET is_deleted = true) en vez de DELETE físico
- `TournamentsRepository.findAll`: filtra automáticamente registros con `is_deleted = false`
- `TeamsRepository.delete`: ahora realiza soft-delete; solo bloquea si hay partidos `in_progress` (antes bloqueaba con cualquier match)
- `TeamsRepository.findAll`: filtra automáticamente registros con `is_deleted = false`
- `server-unified.ts`: se agregó `writeLoggerMiddleware` global después de `express.json`

### Agregado
- Se creó `contentTypeMiddleware`: valida que POST/PUT/PATCH tengan `Content-Type: application/json` o `multipart/form-data`; retorna 415 si es inválido
- Se creó `apiVersionMiddleware`: agrega header `X-API-Version: 1.1.0` a todas las respuestas para detección de versión en clientes
- Se agregó `statement_timeout: 30s` e `idle_in_transaction_session_timeout: 60s` al pool de PostgreSQL para prevenir queries runaway

### Cambiado
- Graceful shutdown mejorado: timeout de 15s para drain, logging de progreso por fase (HTTP close, DB close), force-exit si se excede el timeout
- Orden de middleware actualizado: `apiVersionMiddleware` después de correlationMiddleware, `contentTypeMiddleware` después de `express.json`

### Agregado
- Se creó endpoint `POST /tournaments/:id/advance-knockout` — avanza fase eliminatoria: toma ganadores de la ronda actual y crea partidos de la siguiente ronda (semifinal → final). Opcionalmente crea partido por 3er puesto con los perdedores
- Se creó endpoint `POST /tournaments/:id/cups/:cupId/generate` — genera eliminatoria por copa: filtra equipos por rango de posiciones del grupo (e.g., Copa Oro posiciones 1-2, Copa Plata posiciones 3-4) con seeding cruzado entre grupos (1A vs 2B, 1B vs 2A)
- Se agregó parámetro opcional `?phaseId=X` a `GET /matches/scorers` y `GET /matches/sanctions` para filtrar estadísticas por fase/copa específica
- Se creó namespace WebSocket público `/spectator` sin autenticación: permite a espectadores anónimos recibir actualizaciones en tiempo real de marcadores y posiciones (events: `match:score_update`, `match:finished`, `standings:refresh`)
- Se implementó broadcast de eventos de standings al namespace público `/spectator` automáticamente cuando un árbitro finaliza un partido

### Cambiado
- `findTournamentSanctions` y `findTournamentScorers`: aceptan `phaseId` opcional con queries parametrizadas (seguras contra SQL injection)
- Las funcionalidades de generación automática (`generate-fixture`, `generate-knockout`, `cups/:cupId/generate`, `advance-knockout`) coexisten con la creación manual (`POST /phases`, `POST /matches`) — el organizador puede elegir entre ambos modos

### Agregado
- Se creó tabla `venue_courts` (migración `1749600041000`): sub-espacios dentro de una sede (un coliseo puede tener 2+ canchas). Campos: `venue_id`, `tournament_id`, `name`, `court_number`, `is_active`
- Se agregó columna `venue_court_id` (UUID FK → venue_courts) en `matches` para vincular un partido a un espacio específico
- Se agregaron campos de configuración de descanso en `tournaments`: `enable_rest_validation` (boolean, default false) y `min_rest_between_matches` (integer, minutos)
- Se creó `SchedulingValidator` en `@tournament/shared` (`shared/src/scheduling/scheduling-validator.ts`): valida conflictos de cancha (solapamiento de horario), descanso mínimo entre partidos de un equipo, y disponibilidad de árbitros
- Se creó endpoint `POST /tournaments/:id/auto-draw`: sorteo automático de grupos con modos `random` (aleatorio), `serpentine` (snake draft) y `seeded` (distribución por pots). Distribuye equipos equitativamente. Resultado modificable después con drag-and-drop (manual override vía POST /groups)
- Se crearon endpoints `GET/POST /tournaments/:id/venues/:venueId/courts` para gestionar sub-espacios por sede
- Comentario en POST /groups: clarifica que es la opción manual (drag-and-drop) que coexiste con auto-draw

### Cambiado
- `num_venues` constraint ampliado conceptualmente: ahora cada venue puede tener múltiples courts (un coliseo dividido en 2 espacios = 1 venue, 2 courts)

### Agregado
- Se agregó campo `club_name` (varchar 200) a la tabla `teams`: identifica a qué club pertenece un equipo (e.g., "Club Deportivo Juventud CEDIJ"). Equipos con el mismo club_name son del mismo club
- Se agregó campo `enforce_club_separation` (boolean, default true) a `tournaments`: cuando está activo, el sorteo automático garantiza que equipos del mismo club queden en grupos diferentes
- Algoritmo de separación por club en `autoDrawGroups`: agrupa equipos por club, los distribuye primero en grupos diferentes (constraint-satisfaction), valida que ningún club tenga más equipos que grupos disponibles
- Se actualizó `createTeamSchema` y `CreateTeamInput` para incluir `clubName` como campo opcional

### Cambiado
- `autoDrawGroups`: ahora distingue entre distribución con separación de club (constraint-aware) y distribución simple. Retorna también `clubName` en la respuesta para que el frontend muestre la afiliación al club
- La creación de equipos (`POST /teams`) ahora acepta `clubName` opcional en el body

### Cambiado
- `enrollTeam` (inscripción pública): ahora acepta campos adicionales: `clubName`, `imageUrl`, `colorPrimary`, `colorSecondary`, `instagramUrl`, `facebookUrl`, `tiktokUrl`, `youtubeUrl`
- Algoritmo de separación por club: ya no lanza error cuando un club tiene más equipos que grupos — distribuye de la mejor manera posible y retorna `warnings[]` en la respuesta
- `autoDrawGroups` respuesta: ahora incluye `{ groups, warnings }` donde warnings contiene advertencias de separación parcial

### Agregado
- Se creó migración `1749600043000_expand-players-enrollment`: agrega a tabla `players` los campos `document_type`, `document_number`, `email`, `phone`, `birth_date`, `photo_url`, `document_front_url`, `document_back_url`, `eps_file_url`
- Inscripción pública ahora crea cuenta de usuario automáticamente para cada jugador que tenga número de documento. Contraseña inicial = número de documento. `must_change_password = true` obliga a cambiarla en el primer ingreso
- Se asigna automáticamente el rol `player` al usuario creado
- Si el jugador ya existe (mismo document_number), se vincula al usuario existente sin crear duplicado

### Cambiado
- Endpoint `POST /tournaments/:id/enroll`: los jugadores ahora aceptan campos completos (documentType, documentNumber, email, phone, birthDate, photoUrl, documentFrontUrl, documentBackUrl, epsFileUrl)
- Los datos del jugador se guardan tanto en la tabla `players` (visibles para el organizador) como en la tabla `users` (para autenticación)

### Corregido
- Se eliminaron campos personales duplicados de la tabla `players` (migración `1749600044000`): `document_type`, `document_number`, `email`, `phone`, `birth_date`, `photo_url`, `document_front_url`, `document_back_url`, `eps_file_url` — estos datos viven exclusivamente en la tabla `users`
- `enrollTeam`: corregido para guardar datos personales SOLO en `users` (la fuente de verdad) y en `players` solo `team_id`, `user_id`, `name`, `jersey_number`, `position`
- Si el jugador ya existe (mismo document_number), se actualizan sus datos en `users` con la info nueva proporcionada (COALESCE: no sobrescribe campos que ya tenían valor)

### Agregado
- Se creó tabla `subscription_plans` (migración `1749600045000`): 3 planes (Básico $49.900, Profesional $149.900, Premium $299.900 COP/mes) con límites de equipos, torneos, canchas y feature flags (chat, gallery, analytics, PDF, inscripción pública, notificaciones, branding, multi-copa)
- Se creó tabla `organizer_invitations`: registro de invitaciones enviadas por admin a organizadores
- Se agregaron campos `plan_id` y `subscription_expires_at` a la tabla `users` para asignación de plan
- Se creó endpoint `POST /api/users/invite-organizer` (admin only): crea cuenta de organizador con plan asignado, contraseña temporal, y fecha de expiración. Retorna credenciales al admin para compartir
- Se creó endpoint `PUT /api/users/:id/status` (admin only): activa/desactiva un usuario para controlar acceso
- Se creó endpoint `GET /api/users/plans/available` (público): lista los planes activos para la landing page
- Se creó `planLimitsMiddleware`: valida límites del plan del organizador antes de crear torneos/equipos. Retorna 403 con mensaje de upgrade cuando se excede el límite

### Agregado
- Se creó migración `1749600046000_tournament-lifecycle-rules`: agrega campos `player_change_deadline`, `player_change_max_matchday`, `archive_after_days`, `enrollment_closed_at` a tournaments
- Se creó `tournamentLifecycleMiddleware` que aplica reglas por estado del torneo:
  - **Finalizado/Archivado/Cancelado**: bloquea TODAS las escrituras (modo solo-lectura)
  - **Activo + inscripción cerrada**: bloquea inscripción de nuevos equipos (por fecha límite o cierre explícito)
  - **Activo + deadline de jugadores**: bloquea agregar/cambiar jugadores después de la fecha o jornada configurada
- El admin (rol `admin`) puede saltarse todas las restricciones de lifecycle
- Middleware integrado en rutas de tournaments, teams y matches

### Cambiado
- Rutas `/api/tournaments`, `/api/teams` y `/api/matches`: ahora pasan por `tournamentLifecycleMiddleware` además de los demás middlewares existentes

### Agregado
- Se implementó opción de ida y vuelta (double round-robin) en generación de fixture: parámetro `doubleRoundRobin` en `generateGroupFixture` genera partidos de vuelta con local/visitante invertido
- Se mejoró el balance local/visitante en el algoritmo circle method: contador de home games por equipo con swap automático para equilibrar la distribución
- Se creó endpoint `POST /api/tournaments/:tournamentId/import-fixture` para importar fixture desde CSV/JSON: acepta array de partidos con `homeTeamId`, `awayTeamId`, `scheduledAt`, `venue`, `round`

### Cambiado
- `circleMethodRoundRobin`: ahora trackea `homeCounts` por equipo y hace swap cuando un equipo tiene más partidos de local que su rival en ese enfrentamiento, mejorando la equidad
- `generateGroupFixture`: acepta `doubleRoundRobin?: boolean` — cuando es true, genera N-1 rondas de ida + N-1 rondas de vuelta (swapping home/away)

### Agregado

#### Sistema de Feature Flags por Plan
- Se creó tabla `platform_features`: catálogo maestro de 33 funcionalidades organizadas por categoría (sports, monetization, engagement, intelligence, operations, scalability)
- Se creó tabla `plan_features`: junction table que vincula features a planes con toggle `is_enabled` y config JSONB personalizable
- Se creó `feature-gate.middleware.ts`: middleware factory que valida si el plan del usuario incluye la feature solicitada antes de permitir acceso, con caché de 5 min por plan
- Se seedearon las 33 features y se asignaron a los 3 planes existentes (Básico: 3, Profesional: 15, Premium: todas)
- Se creó endpoint `GET /api/modules/features` para listar todas las features con sus planes asignados
- Se creó endpoint `PUT /api/modules/features/:code/plans/:planId` para activar/desactivar features por plan (admin only)

#### Gestión Deportiva Avanzada
- Se creó tabla `match_sheets`: planilla digital de partido con firmas del árbitro, delegados y capitanes
- Se creó tabla `player_transfers`: transferencias entre equipos con flujo de aprobación (pending → approved)
- Se creó tabla `player_injuries`: registro de lesiones con tipo, severidad, fecha y tiempo estimado de recuperación
- Se creó tabla `player_match_stats`: estadísticas avanzadas por jugador/partido (asistencias, aces, triples, etc.)
- Se creó tabla `fair_play_scores`: puntuación de fair play por equipo por partido (puntualidad, deportividad, uniforme, disciplina)
- Endpoints CRUD completos para cada módulo, gateados por feature flag

#### Monetización
- Se creó tabla `ad_spaces`: espacios publicitarios/patrocinadores por torneo con logo, URL y placement
- Se creó tabla `shop_products`: productos de tienda virtual con precio en COP, stock e imagen
- Se creó tabla `shop_orders` + `shop_order_items`: sistema de órdenes con cálculo automático de total
- Endpoints CRUD para sponsors y tienda, gateados por feature flag

#### Engagement y Comunidad
- Se creó tabla `prediction_pools` + `predictions`: sistema de polla con puntos configurables (exacto/ganador)
- Se creó tabla `live_polls` + `live_poll_options` + `live_poll_votes`: votaciones en vivo (MVP, mejor jugada)
- Se creó tabla `social_posts` + `social_post_likes` + `social_post_comments`: muro social por torneo
- Se creó tabla `referee_ratings`: calificación de árbitros por equipo post-partido con 4 dimensiones
- Se creó tabla `push_tokens`: registro de tokens FCM para push notifications
- Endpoint leaderboard para polla, endpoint de resultados para encuestas en vivo

#### Inteligencia y Datos
- Se creó endpoint `GET /api/modules/analytics/:tournamentId`: dashboard con métricas consolidadas (equipos, partidos, jugadores, goles, sanciones)
- Se creó endpoint `GET /api/modules/compare`: comparador de jugadores (radar de estadísticas)
- Se creó tabla `team_elo_ratings` + endpoint `POST /api/modules/elo/:tournamentId/recalculate`: sistema Elo completo con K=32

#### Operaciones y Logística
- Se creó tabla `match_checkins`: check-in QR de jugadores antes del partido
- Se creó tabla `training_sessions` + `training_attendance`: control de asistencia a entrenamientos
- Se creó tabla `team_uniforms`: registro de uniformes (local/visitante) con detección de conflicto de colores
- Se creó endpoint `GET /api/modules/calendar/:tournamentId.ics`: exportación iCal de fixture para Google Calendar
- Se creó tabla `match_incidents`: reportes de incidentes con severidad y flujo de resolución

#### Escalabilidad Técnica
- Se creó tabla `webhook_subscriptions` + `webhook_logs`: webhooks configurables por torneo/evento
- Se creó endpoint `GET /api/modules/data-export/my-data`: exportación de datos personales (Habeas Data)
- Se creó endpoint `DELETE /api/modules/data-export/my-data`: derecho al olvido (anonimización)
- Se creó endpoint `POST /api/modules/api-keys`: generación de API keys públicas con hash SHA-256
- Se creó endpoint público `GET /public/calendar/:tournamentId.ics` para suscripción sin auth

### Cambiado
- `server-unified.ts`: se integró `buildFeatureModulesRouter` montado en `/api/modules` con auth middleware
- Todas las rutas de módulos pasan por `featureGate(code)` que valida el plan del usuario antes de permitir acceso

### Agregado

#### Pasarela de Pagos Wompi
- Se creó `WompiService` (`modules/wompi.service.ts`): integración completa con Wompi Colombia incluyendo generación de firma SHA-256, Widget Checkout, API de transacciones, verificación de estado y validación de webhooks
- Se creó tabla `wompi_transactions` (migración `1749600053000`): almacena todos los intentos de pago con referencia única, estado, monto, método de pago, IP y metadata
- Se creó endpoint `POST /api/payments/wompi/checkout`: genera datos de checkout (publicKey, reference, signature) para el Widget frontend
- Se creó endpoint `GET /api/payments/wompi/status/:reference`: consulta estado de transacción en DB y actualiza desde Wompi API
- Se creó endpoint `POST /api/payments/wompi/webhook`: recibe eventos de Wompi, valida firma, actualiza estado y procesa confirmaciones automáticamente
- Se creó endpoint `GET /api/payments/wompi/history`: historial de pagos del usuario autenticado
- Procesamiento automático de pagos confirmados: inscripciones (ENROLL-*), órdenes de tienda (SHOP-*), suscripciones (SUB-*)
- Variables de entorno configurables: `WOMPI_PUBLIC_KEY`, `WOMPI_PRIVATE_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `WOMPI_SANDBOX`
- Soporte para sandbox (test) y producción según configuración

### Agregado

#### Sistema multi-pasarela de pagos (Strategy Pattern)
- Se creó interfaz `PaymentGatewayAdapter` (`modules/payment-gateway/gateway.interface.ts`): contrato unificado para todos los proveedores con métodos `createCheckout`, `getTransactionStatus`, `validateWebhook`
- Se creó `PaymentGatewayManager` (`modules/payment-gateway/gateway.manager.ts`): factory + strategy que resuelve el adapter correcto según configuración del admin
- Se creó `WompiAdapter`: integración con Widget Checkout, firma SHA-256, webhooks
- Se creó `EPaycoAdapter`: integración con ePayco Standard Checkout (PSE, Efecty, Baloto, Nequi, Daviplata)
- Se creó `MercadoPagoAdapter`: integración con Checkout Pro preferences API, HMAC-SHA256 webhooks
- Se creó `BoldAdapter`: integración con Payment Link API (tarjetas, Nequi, Daviplata, PSE)
- Se creó `PayUAdapter`: integración con WebCheckout + Reports API, firma MD5, multi-país (CO, MX, PE, EC)
- Se creó `StripeAdapter`: integración con Checkout Sessions (tarjetas internacionales, Apple Pay, Google Pay)
- Se creó tabla `payment_gateway_config` (migración `1749600054000`): configuración de proveedores por admin con credenciales JSONB, métodos soportados, comisión y flag sandbox
- Se creó endpoint `GET /api/payments/providers`: lista proveedores activos con métodos soportados
- Se creó endpoint `PUT /api/payments/providers/:provider` (admin): actualiza credenciales, activa/desactiva, marca como default
- Se creó endpoint `POST /api/payments/gateway/checkout`: checkout unificado — acepta `provider` opcional, usa default si no se especifica
- Se creó endpoint `POST /api/payments/gateway/webhook/:provider`: webhook handler genérico que rutea al adapter correcto
- Cada proveedor se activa solo si tiene env vars configuradas (lazy initialization)
- Procesamiento automático de pagos aprobados: inscripciones, tienda, suscripciones

### Agregado

#### Facturación Electrónica DIAN + Recibos Automáticos
- Se creó `InvoiceService` (`modules/invoicing/invoice.service.ts`): genera facturas electrónicas vía proveedores DIAN (Alegra, Siigo, Saphety, directo) o recibos/comprobantes cuando no hay proveedor configurado
- Se creó `generateReceiptHtml` (`modules/invoicing/receipt-pdf.service.ts`): genera HTML profesional de factura/recibo con formato DIAN (CUFE, resolución, datos empresa/cliente, items con IVA)
- Se creó tabla `invoices` (migración `1749600055000`): almacena facturas con número consecutivo, CUFE, items JSONB, totales, estado DIAN y respuesta del proveedor
- Se creó tabla `invoice_config`: configuración centralizada (proveedor, credenciales API, datos empresa, prefijo, resolución DIAN, rango autorizado, IVA)
- Se creó endpoint `GET /api/invoicing/config` (admin): obtiene configuración actual
- Se creó endpoint `PUT /api/invoicing/config` (admin): actualiza configuración (proveedor, datos empresa, resolución)
- Se creó endpoint `POST /api/invoicing/generate`: genera factura/recibo manualmente
- Se creó endpoint `GET /api/invoicing/list`: lista facturas con filtros
- Se creó endpoint `GET /api/invoicing/:id`: obtiene factura individual
- Se creó endpoint `GET /api/invoicing/:id/receipt`: retorna HTML del recibo imprimible (sin auth para compartir por link)
- Generación automática: cuando un pago es confirmado vía webhook, se genera factura/recibo automáticamente si `auto_invoice_on_payment = true`
- CUFE generado con SHA-384 (simplificado — producción requiere campos DIAN completos)
- Validación de rango: si el consecutivo excede el rango autorizado, lanza error pidiendo nueva resolución
- Integración con `PaymentGatewayManager.processApprovedPayment`: al confirmar pago, crea factura con datos del usuario y la transacción

### Agregado

#### Push Notifications FCM (completo)
- Se creó `PushNotificationService` (`modules/push-notification.service.ts`): envío real de notificaciones push vía FCM HTTP v1 API con autenticación JWT (service account)
- Métodos: `sendToUser`, `sendToUsers`, `sendToTournament`, `sendToTeam` con batching (máx 500 por request)
- Token caching OAuth2 (1 hora) para evitar re-autenticación en cada envío
- Limpieza automática de tokens inválidos/expirados (deactivate en DB)
- Templates predefinidos: `fixturePublished`, `matchReminder`, `matchFinished`, `scheduleChange`, `mvpSelected`, `enrollmentConfirmed`
- Modo dev: si no hay credenciales Firebase, logea la notificación sin enviar
- Se creó endpoint `POST /api/push/send` (admin/organizer): envío manual de push a tournament, team o user
- Se creó endpoint `POST /api/matches/:matchId/on-finished`: hook post-finish que dispara push a ambos equipos + matchday report
- Variables: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`

#### Reporte Post-Jornada por Email (completo)
- Se creó `MatchdayReportService` (`modules/matchday-report.service.ts`): detecta cuando todos los partidos de un torneo en una fecha están finalizados y envía resumen por email
- Email incluye: resultados de todos los partidos, tabla de posiciones actualizada (top 10), top 5 goleadores
- Destinatarios automáticos: todos los jugadores con email + organizador del torneo
- HTML responsive con diseño profesional (encabezado azul, tablas, colores por victoria/derrota)
- Se integra vía `POST /api/matches/:matchId/on-finished` — se ejecuta como side-effect al finalizar partido

#### API Pública Documentada (OpenAPI 3.0)
- Se creó `openapi.yaml` con documentación completa de 20+ endpoints: públicos, auth, pagos, facturación, módulos
- Se creó endpoint `GET /api/docs/openapi.yaml` para servir el spec
- Se creó endpoint `GET /api/docs` con Swagger UI embebido (CDN) para exploración interactiva
- Incluye schemas de respuesta (`PaginatedResponse`, `ApiResponse`), security schemes (cookie + bearer), y tags organizados por dominio
