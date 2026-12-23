# Back_FVL_CPN — Microservicio Control Prenatal (FVL / Hospital Padrino)

Microservicio Node.js 24 + Express 5 + TypeScript estricto con arquitectura hexagonal funcional, sincronización offline idempotente, cifrado de contenido OpenPGP con rotación de llaves (`ACTIVE` / `RETIRING` + `426 ENCRYPTION_KEY_ROTATED`) y RBAC fail-closed (`5` roles × `10` módulos CPN).

## Comandos

```powershell
npm.cmd install
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:coverage
```

## Endpoints Principales (`/cpn/{ambiente}/v1`)
- `GET /health` — Sonda pública de salud.
- `GET /crypto/get-public-keys` — Llaves públicas OpenPGP activas y en retiro (`X-API-Key`).
- `GET /rules/get-active-version?app=CPN` y `GET /rules/get-bundle?app=CPN&version={v}` — Motor de reglas CPN leído en cada petición desde `mat_parametro_valor` (`CPN.REGLAS.PAQUETE`, versión fija `51431ed5-1adf-4f64-b961-8258c0425aa7`) con un usuario de solo lectura; incluye `ruleSetId` (`cpn-reglas-` + huella SHA-256 del JSON canónico). Sin fila válida responde `503 RULES_UNAVAILABLE` y la app sigue con su versión. Carga: `node db/reglas-clinicas/generar-sql-motor.mjs` → el DBA ejecuta `migrations/001`, `migrations/002` y `data/cargar-motor-cpn.sql`.
- `POST /sync/push-batch` y `POST /sync/resolve-conflict` — Sincronización idempotente con sobre cifrado OpenPGP obligatorio (`X-Payload-Encrypted: openpgp-v1`) y control `ROWVERSION`.
- `GET /sync/pull-changes?cursor=...&limit=100` — Delta incremental con cursor compuesto opaco y enmascaramiento RBAC.
- `GET /terms/get-active-version`, `POST /terms/accept-version` — Aceptación idempotente Ley 1581/2012.
- `GET /patients/search-patients`, `GET /patients/get-clinical-history/:patientId` — Búsqueda e historial seudonimizado con auditoría append-only.
- `POST /exports/register-export`, `GET /audit/entries`, `POST /sivigila/:id/status` — Trazabilidad institucional y SIVIGILA.

## Verificación de los tokens del Login

| Variable | Uso |
| --- | --- |
| `JWT_JWKS_URL` | JWKS público de `Back_FVL_Login` (`/backend/{ambiente}/v1/.well-known/jwks.json`). Habilita los tokens RS256. Fuera de `dev` exige `https://`. |
| `JWT_SECRET` | Obsoleto. Mismo valor que `JWT_ACCESS_SECRET` del Login. Vacío: los tokens HS256 se rechazan. |

Fuera de `dev` el servicio no arranca si faltan las dos. Las llaves se guardan 5 minutos en memoria y un `kid` nuevo fuerza una consulta (máximo una cada 30 segundos), así que el Login puede rotar su llave sin redesplegar este servicio. Si el JWKS no responde y la llave no está en memoria, se responde 503 y no 401, para que la app reintente sin cerrar la sesión.

**Paso a RS256 sin cortar sesiones:** 1) desplegar este servicio con las dos variables; 2) definir `JWT_PRIVATE_KEY` en el Login; 3) pasada la vida útil del token (15 min), retirar el secreto HS256 de los dos servicios.

## Despliegue SQL Server 2022
Ejecutar `db/05-semilla-cpn.sql` después de los scripts base de `BD_CONTROL_PRENATAL.dbo` para sembrar `CPN_DESENLACE`, términos iniciales y el rol de mínimo privilegio `rl_cpn_app`.

## Sincronización: qué se guarda y dónde
Sin `DB_PASSWORD` el servicio usa un repositorio en memoria: acepta lotes, pero **no guarda nada al reiniciar**. Para guardar la información clínica configure `DB_SERVER`, `DB_PORT`, `DB_NAME`, `DB_USER` y `DB_PASSWORD` (ver `.env.example`).

Con SQL Server, cada operación de `POST /sync/push-batch` se escribe en su tabla clínica y luego en `mat_sync_operacion` y `mat_auditoria`, todo en una sola transacción (`src/infrastructure/sync/mssql-sync-materializer.ts`):

| Entidad | Tablas | Versión devuelta |
|---|---|---|
| `PACIENTE` | `mat_paciente`; `mat_gestacion` y `mat_episodio` (CPN) si llegan `gestacionId` y `episodioId` | `mat_paciente.version_fila` |
| `VISITA` | `mat_visita` (crea con `episodeId`; cierra con `finEn`, paso `P25`) | `mat_visita.version_fila` |
| `EVENTO_CLINICO` | `mat_evento` con la clase de la pantalla y el detalle clínico (ver abajo); sus `alertas` en `mat_alerta` y sus `notificaciones` como eventos `CPN_SIVIGILA` + `mat_cpn_sivigila` | `@@DBTS` |
| `ALERTA_GESTION` | `mat_alerta` (`gestionada_en`, `gestionada_por`, `resolucion`) | `mat_alerta.version_fila` |
| `SIVIGILA` | `mat_cpn_sivigila` (`estado`, `nota`) | `@@DBTS` |
| `DESENLACE` | evento `DESENLACE` en la última visita del episodio + `mat_desenlace`; cierra episodio y gestación | `mat_episodio.version_fila` |
| `TERMINO_ACEPTACION` | `mat_termino_aceptacion` | `@@DBTS` |

Reglas:
- El autor de cada fila es el usuario autenticado, nunca el del payload.
- Una operación que nunca podrá escribirse vuelve como `RECHAZADA_VALIDACION` y no se reintenta: alerta o notificación inexistente, dato faltante, o violación de llave foránea o CHECK (error SQL 547). Las fallas de infraestructura se propagan y la app reintenta el lote.
- `GESTACION`, `EPISODIO` y `ESTADO_VISITA` no se escriben por separado: llegan dentro de `PACIENTE` y `VISITA`.

### Detalle clínico por pantalla
`src/infrastructure/sync/cpn-detail-plan.ts` traduce los campos de cada pantalla (`stepData`) y los valores que calcula el motor (`derivadas`) a filas de detalle. Los valores se copian, no se interpretan: una etiqueta pasa a código del catálogo (`mat_opcion`) solo si nombra el mismo concepto.

| Pantalla | Evento principal | Eventos derivados y tablas |
|---|---|---|
| P01 | `CPN_CONFIRMACION` → `mat_cpn_confirmacion` | `CPN_DATACION` → `mat_cpn_datacion` (EG, FPP y trimestre del motor) |
| P02 | `ANTECEDENTE` → `mat_antecedente_obstetrico` | `SIGNOS` → `mat_signos` |
| P03 | `ANTECEDENTE` + selección `CPN_ANTECEDENTES` | `CPN_RIESGO` → `mat_cpn_riesgo` + selecciones `CPN_CRONICAS`, `CPN_COMPLICACIONES` |
| P04 | `CPN_CITA` (solo cabecera) | — |
| P05 | `SIGNOS` → `mat_signos` | `CPN_NUTRICION` → `mat_cpn_nutricion` (IMC y clasificación del motor) |
| P06–P18, P22 | `CPN_EVALUACION` → `mat_cpn_evaluacion` (módulo de la pantalla) | `RESULTADO_PRUEBA` → `mat_resultado_prueba` (una por prueba); `CPN_EXPOSICION` → `mat_cpn_exposicion`; P17 además `SIGNOS` |
| P19 | `CPN_ECOGRAFIA` → `mat_cpn_ecografia` | — |
| P20 | `CPN_VACUNA` (cabecera) | Un `CPN_VACUNA` → `mat_cpn_vacuna` por vacuna aplicada o pendiente |
| P21 | `CPN_BIENESTAR` → `mat_cpn_bienestar` | `MONITORIA` → `mat_monitoria_fetal` (CTG normal/anormal) |
| P23 | `MONITORIA` → `mat_monitoria_fetal` | `REANIMACION_FETAL` → `mat_reanimacion_fetal` |
| P24 | `CPN_EVALUACION` (solo cabecera) | — |
| P25 | `CPN_CIERRE_VISITA` → `mat_cpn_cierre_visita` (próxima cita = fecha + semanas del motor) | — |

Garantías:
- Los eventos derivados usan un id estable (UUID v5 de `eventId` + sufijo): reenviar nunca duplica.
- Cada detalle se escribe en un punto de guardado. Si una regla de la tabla lo rechaza (por ejemplo `tas > tad`), solo ese detalle se omite y queda en `mat_auditoria` como `SYNC_DETALLE_OMITIDO`. La cabecera y el resto se guardan.
- `CPN_DATACION` y `CPN_RIESGO` exigen una versión de parámetros registrada en `mat_parametro_version` (`CK_mat_evento_10`). Si el `parametroVersionId` de la app no existe en el servidor, el detalle se omite y se audita como `SIN_PARAMETRO_<clase>`.
  - La app envía `00000000-0000-4000-8000-000000000002`: es el id que publica `/rules/get-active-version` para reglas v1.1.0 y el que siembra `General_catalogos_iniciales.sql`. **Ejecute ese script en cada ambiente**; sin él, datación y riesgo no se guardan.
  - Las visitas creadas con builds anteriores (id local `param-seed-v1.0.0`) se envían ya traducidas a ese id.

Campos sin columna en la base (se reciben, no se guardan en tablas; 21 de 117):

| Pantalla | Campos |
|---|---|
| P03 | `condiciones_sociales_riesgo`, `puntaje_biopsicosocial`, `factores_psicosociales_mayores`, `intervalo_intergenesico_meses` |
| P08 | `vih_prueba4_resultado` |
| P09 | `dm_pregestacional` |
| P10 | `tiroides_criterio_indicacion`, `trab` (sin código de prueba) |
| P11 | `inflamacion_pcr`, `anemia_signos_alarma` |
| P13 | `coombs_titulo_alto`, `evento_sensibilizante` |
| P14 | `cmv_indicacion` |
| P15 | `chagas_zona_endemica_manual`, `malaria_zona_endemica_manual`, `desparasitacion_indicada` |
| P17 | `ta_segunda_toma_confirmada`, `hta_sintomas_severidad` |
| P18 | `factores_riesgo_dtn` |
| P20 | `vacuna_virus_vivo_solicitada` |
| P24 | `remision_gestionada` |

Opciones de lista sin código en el catálogo (se omiten): crónicas como Epilepsia, Asma grave, Trombofilia, LES, SAF, Drepanocitosis, Cáncer e Hiper/hipotiroidismo; antecedentes Miomectomía, Muerte perinatal, Preeclampsia previa y Hemorragia posparto previa; complicaciones RCIU, Poli/oligohidramnios, Malformación fetal y Distocia; EGB «Prueba rápida NAAT positiva» y «Colonización EGB en embarazo previo».

Supuestos para validar con FVL:
- `mat_cpn_riesgo.riesgo` = `ALTO` cuando el motor marca `tiene_factor_riesgo_obstetrico`.
- P14 se guarda con módulo `TOXOPLASMA` y P15 con `CHAGAS` (cada pantalla cubre tres infecciones y el módulo es uno solo).
- Las pruebas sí/no (`vph_16_18`) se guardan como `SI`/`NO`; «Movimientos disminuidos» va como texto en `hallazgos_examen`.
- Vacuna «No indicada» no se guarda: no existe ese estado en `mat_cpn_vacuna`.
