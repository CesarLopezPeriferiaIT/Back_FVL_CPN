/**
 * OpenAPI 3.1 specification describing all Back_FVL_CPN endpoints, security
 * schemes (X-API-Key, Bearer JWT), and OpenPGP encrypted payload envelopes.
 *
 * @author Arquitectura Software FVL
 * @version 1.0.0
 */

import type { AppConfig } from '../../config/env.js';

export const buildOpenApiSpec = (config: AppConfig): Readonly<Record<string, unknown>> => {
  const prefix = `/backend/${config.ambiente}/v${config.apiVersion}`;

  return {
    openapi: '3.1.0',
    info: {
      title: 'Back_FVL_CPN — API Control Prenatal (FVL / Hospital Padrino)',
      version: `${config.apiVersion}.0.0`,
      description:
        'Microservicio de Control Prenatal (CPN) con sincronizacion offline idempotente, cifrado de contenido OpenPGP, distribucion versionada de reglas clinicas y RBAC fail-closed.',
    },
    servers: [
      {
        url: '/',
        description: `Ambiente ${config.ambiente} (prefijo ${prefix})`,
      },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
        },
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        EncryptedPayloadEnvelope: {
          type: 'object',
          required: ['kid', 'alg', 'armoredCiphertext'],
          properties: {
            kid: { type: 'string', example: 'fvl-cpn-2026-k1' },
            alg: { type: 'string', enum: ['OPENPGP_RSA4096_AES256'] },
            armoredCiphertext: { type: 'string', example: '-----BEGIN PGP MESSAGE-----...' },
            cleartextSha256Hex: { type: 'string', minLength: 64, maxLength: 64 },
          },
        },
        EnvelopeOk: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            error: { type: 'null' },
            code: { type: 'integer', example: 0 },
            data: { type: 'object' },
          },
        },
      },
    },
    paths: {
      '/health': {
        get: {
          tags: ['Salud'],
          summary: 'Verificacion publica de liveness/readiness',
          responses: {
            '200': { description: 'Servicio saludable' },
          },
        },
      },
      [`${prefix}/crypto/get-public-keys`]: {
        get: {
          tags: ['Criptografia'],
          summary: 'Lista llaves publicas OpenPGP activas y en retiro (ACTIVE / RETIRING)',
          security: [{ ApiKeyAuth: [] }],
          responses: {
            '200': { description: 'Llaves publicas recuperadas' },
            '401': { description: 'X-API-Key invalida o ausente' },
          },
        },
      },
      [`${prefix}/cpn/rule-sets/current`]: {
        get: {
          tags: ['Motor de Reglas'],
          summary: 'Referencia corta del motor vigente (ruleSetId por huella SHA-256 del JSON canonico)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [{ name: 'siteId', in: 'query', required: true, schema: { type: 'string', example: '*' } }],
          responses: {
            '200': { description: 'ruleSetId, version, siteId, validFrom, validUntil, evaluatorCompatibility' },
            '400': { description: 'siteId ausente' },
            '503': { description: 'Motor no disponible: la app sigue con su version activa' },
          },
        },
      },
      [`${prefix}/cpn/rule-sets/{ruleSetId}`]: {
        get: {
          tags: ['Motor de Reglas'],
          summary: 'Paquete completo: referencia + digest + payload (esquema rule-set.schema.json)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [
            { name: 'ruleSetId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'siteId', in: 'query', required: true, schema: { type: 'string', example: '*' } },
          ],
          responses: {
            '200': { description: 'Paquete completo del motor de reglas CPN' },
            '404': { description: 'ruleSetId no vigente' },
            '503': { description: 'Motor no disponible' },
          },
        },
      },
      [`${prefix}/rules/get-active-version`]: {
        get: {
          tags: ['Motor de Reglas'],
          summary: 'Metadatos y SHA-256 de la version vigente de reglas_cpn.json',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [
            {
              name: 'app',
              in: 'query',
              required: false,
              schema: { type: 'string', default: 'CPN' },
            },
          ],
          responses: {
            '200': { description: 'Metadatos de reglas activos' },
            '401': { description: 'No autenticado' },
          },
        },
      },
      [`${prefix}/rules/get-bundle`]: {
        get: {
          tags: ['Motor de Reglas'],
          summary: 'Descarga el paquete completo certificado (reglas_cpn.json + parametros + DANE)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [
            { name: 'app', in: 'query', schema: { type: 'string', default: 'CPN' } },
            { name: 'version', in: 'query', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Paquete completo de reglas' },
            '404': { description: 'Version no encontrada' },
          },
        },
      },
      [`${prefix}/sync/push-batch`]: {
        post: {
          tags: ['Sincronizacion'],
          summary: 'Envio idempotente de lote offline (hasta 25 operaciones, sobre OpenPGP obligatorio)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [
            {
              name: 'X-Payload-Encrypted',
              in: 'header',
              required: true,
              schema: { type: 'string', enum: ['openpgp-v1'] },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/EncryptedPayloadEnvelope' },
              },
            },
          },
          responses: {
            '200': { description: 'Lote procesado con recibos individuales' },
            '400': { description: 'Sobre OpenPGP faltante o invalido' },
            '426': { description: 'Llave OpenPGP rotada o revocada (ENCRYPTION_KEY_ROTATED)' },
          },
        },
      },
      [`${prefix}/sync/pull-changes`]: {
        get: {
          tags: ['Sincronizacion'],
          summary: 'Delta incremental paginado por cursor opaco con filtrado RBAC',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 100 } },
          ],
          responses: {
            '200': { description: 'Cambios incrementales y nextCursor' },
          },
        },
      },
      [`${prefix}/sync/resolve-conflict`]: {
        post: {
          tags: ['Sincronizacion'],
          summary: 'Conciliacion explicita de conflicto ROWVERSION (sobre OpenPGP obligatorio)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [
            {
              name: 'X-Payload-Encrypted',
              in: 'header',
              required: true,
              schema: { type: 'string', enum: ['openpgp-v1'] },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/EncryptedPayloadEnvelope' },
              },
            },
          },
          responses: {
            '200': { description: 'Conflicto conciliado' },
            '409': { description: 'Nueva colision de ROWVERSION' },
          },
        },
      },
      [`${prefix}/terms/get-active-version`]: {
        get: {
          tags: ['Terminos'],
          summary: 'Obtiene la version vigente de Terminos y Condiciones (Ley 1581/2012)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          responses: { '200': { description: 'Version activa de terminos' } },
        },
      },
      [`${prefix}/terms/accept-version`]: {
        post: {
          tags: ['Terminos'],
          summary: 'Registra aceptacion idempotente de Terminos y Condiciones',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          responses: { '200': { description: 'Aceptacion registrada' } },
        },
      },
      [`${prefix}/patients/search-patients`]: {
        get: {
          tags: ['Pacientes'],
          summary: 'Busqueda seudonimizada de gestantes (sin PII)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }],
          responses: { '200': { description: 'Listado de gestantes' } },
        },
      },
      [`${prefix}/patients/get-clinical-history/{patientId}`]: {
        get: {
          tags: ['Pacientes'],
          summary: 'Historial clinico seudonimizado con enmascaramiento RBAC y auditoria',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [{ name: 'patientId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Historial clinico' },
            '404': { description: 'Gestante no encontrada' },
          },
        },
      },
      [`${prefix}/exports/register-export`]: {
        post: {
          tags: ['Exportaciones y Auditoria'],
          summary: 'Registra huella SHA-256 de TARJETA_ALARMAS o RESUMEN_REMISION',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          responses: {
            '201': { description: 'Exportacion registrada' },
            '403': { description: 'Sin permiso REFER_EXPORT' },
          },
        },
      },
      [`${prefix}/audit/entries`]: {
        get: {
          tags: ['Exportaciones y Auditoria'],
          summary: 'Consulta bitacora append-only de auditoria CPN',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          responses: { '200': { description: 'Entradas de auditoria' } },
        },
      },
      [`${prefix}/sivigila/{id}/status`]: {
        post: {
          tags: ['Exportaciones y Auditoria'],
          summary: 'Actualiza estado de notificacion SIVIGILA (NOTIFICADA / DESCARTADA)',
          security: [{ ApiKeyAuth: [], BearerAuth: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Estado actualizado' } },
        },
      },
    },
  };
};
