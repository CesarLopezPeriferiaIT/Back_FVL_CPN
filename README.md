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

## Endpoints Principales (`/backend/{ambiente}/v1`)
- `GET /health` — Sonda pública de salud.
- `GET /crypto/get-public-keys` — Llaves públicas OpenPGP activas y en retiro (`X-API-Key`).
- `GET /rules/get-active-version?app=CPN` y `GET /rules/get-bundle?app=CPN&version={v}` — Distribución versionada de `reglas_cpn.json` con SHA-256.
- `POST /sync/push-batch` y `POST /sync/resolve-conflict` — Sincronización idempotente con sobre cifrado OpenPGP obligatorio (`X-Payload-Encrypted: openpgp-v1`) y control `ROWVERSION`.
- `GET /sync/pull-changes?cursor=...&limit=100` — Delta incremental con cursor compuesto opaco y enmascaramiento RBAC.
- `GET /terms/get-active-version`, `POST /terms/accept-version` — Aceptación idempotente Ley 1581/2012.
- `GET /patients/search-patients`, `GET /patients/get-clinical-history/:patientId` — Búsqueda e historial seudonimizado con auditoría append-only.
- `POST /exports/register-export`, `GET /audit/entries`, `POST /sivigila/:id/status` — Trazabilidad institucional y SIVIGILA.

## Despliegue SQL Server 2022
Ejecutar `db/05-semilla-cpn.sql` después de los scripts base de `BD_CONTROL_PRENATAL.dbo` para sembrar `CPN_DESENLACE`, términos iniciales y el rol de mínimo privilegio `rl_cpn_app`.
