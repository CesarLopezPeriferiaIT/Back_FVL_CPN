/**
 * Zod-validated environment configuration for the CPN backend microservice.
 *
 * @author Arquitectura Software FVL
 * @version 1.2.0
 */

import { z } from 'zod';

/** Secreto HS256 ficticio: solo para desarrollo local sin configuración. Es público, no protege nada. */
const DEV_JWT_SECRET = 'fictional-local-dev-jwt-secret-key-32c';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  AMBIENTE: z.enum(['dev', 'qa', 'prd']).default('dev'),
  API_VERSION: z.coerce.number().int().min(1).default(1),
  CORS_ALLOWED_ORIGINS: z.string().default(''),
  TRUSTED_PROXY_CIDRS: z.string().default('loopback'),
  // JWKS del Login: llaves públicas con las que se verifican los tokens RS256.
  JWT_JWKS_URL: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]).default(''),
  // Obsoleto: secreto HS256 compartido con el Login. Se retira al terminar la transición a RS256.
  JWT_SECRET: z.union([z.literal(''), z.string().min(16)]).default(''),
  JWT_ISSUER: z.string().min(1).default('fvl-login'),
  JWT_AUDIENCE: z.string().min(1).default('fvl-clients'),
  DEV_STATIC_API_KEY: z.string().default(''),
  PGP_ACTIVE_KID: z.string().min(1).default('fvl-cpn-2026-k1'),
  PGP_PUBLIC_KEY_ARMORED: z.string().default(''),
  PGP_PUBLIC_KEY_PATH: z.string().default(''),
  PGP_PRIVATE_KEY_ARMORED: z.string().default(''),
  PGP_PRIVATE_KEY_PATH: z.string().default(''),
  PGP_PRIVATE_KEY_PASSPHRASE: z.string().default(''),
  DB_SERVER: z.string().default('localhost'),
  DB_PORT: z.coerce.number().int().default(1433),
  DB_NAME: z.string().default('BD_CONTROL_PRENATAL'),
  DB_USER: z.string().default('usr_cpn_api'),
  DB_PASSWORD: z.string().default(''),
  DB_ENCRYPT: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false'),
  // Usuario SQL de solo lectura del motor de reglas (lineamientos, Seguridad y permisos).
  CPN_RULES_SQL_USER: z.string().default(''),
  CPN_RULES_SQL_PASSWORD: z.string().default(''),
  DB_TRUST_SERVER_CERTIFICATE: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
});

export type AppConfig = {
  readonly port: number;
  readonly ambiente: 'dev' | 'qa' | 'prd';
  readonly apiVersion: number;
  readonly corsAllowedOrigins: readonly string[];
  readonly trustedProxyCidrs: string;
  /** JWKS del Login para tokens RS256; null si no está configurado. */
  readonly jwtJwksUrl: string | null;
  /** Secreto HS256 obsoleto; null si los tokens HS256 no se aceptan. */
  readonly jwtSecret: string | null;
  readonly jwtIssuer: string;
  readonly jwtAudience: string;
  readonly devStaticApiKey: string;
  readonly pgpActiveKid: string;
  readonly pgpPublicKeyArmored: string;
  readonly pgpPublicKeyPath: string;
  readonly pgpPrivateKeyArmored: string;
  readonly pgpPrivateKeyPath: string;
  readonly pgpPrivateKeyPassphrase: string;
  readonly db: {
    readonly server: string;
    readonly port: number;
    readonly database: string;
    readonly user: string;
    readonly password: string;
    readonly encrypt: boolean;
    readonly trustServerCertificate: boolean;
  };
  /** Credenciales de solo lectura del motor de reglas; null si no están configuradas. */
  readonly rulesDb: { readonly user: string; readonly password: string } | null;
};

type JwtKeyEnv = Pick<z.infer<typeof envSchema>, 'AMBIENTE' | 'JWT_JWKS_URL' | 'JWT_SECRET'>;

const resolveJwtKeys = (env: JwtKeyEnv): Pick<AppConfig, 'jwtJwksUrl' | 'jwtSecret'> => {
  const jwtJwksUrl = env.JWT_JWKS_URL || null;
  const jwtSecret = env.JWT_SECRET || null;
  if (env.AMBIENTE === 'dev') {
    return { jwtJwksUrl, jwtSecret: jwtSecret ?? (jwtJwksUrl ? null : DEV_JWT_SECRET) };
  }
  if (!jwtJwksUrl && !jwtSecret) {
    throw new Error('Defina JWT_JWKS_URL para verificar los tokens del Login.');
  }
  // Quien altere la respuesta del JWKS podría emitir tokens propios: fuera de dev se exige TLS.
  if (jwtJwksUrl && !jwtJwksUrl.toLowerCase().startsWith('https://')) {
    throw new Error(`JWT_JWKS_URL debe usar https:// en ${env.AMBIENTE}.`);
  }
  return { jwtJwksUrl, jwtSecret };
};

export const loadConfig = (rawEnv: NodeJS.ProcessEnv = process.env): AppConfig => {
  const parsed = envSchema.parse(rawEnv);
  return {
    port: parsed.PORT,
    ambiente: parsed.AMBIENTE,
    apiVersion: parsed.API_VERSION,
    corsAllowedOrigins: parsed.CORS_ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustedProxyCidrs: parsed.TRUSTED_PROXY_CIDRS,
    ...resolveJwtKeys(parsed),
    jwtIssuer: parsed.JWT_ISSUER,
    jwtAudience: parsed.JWT_AUDIENCE,
    devStaticApiKey: parsed.DEV_STATIC_API_KEY,
    pgpActiveKid: parsed.PGP_ACTIVE_KID,
    pgpPublicKeyArmored: parsed.PGP_PUBLIC_KEY_ARMORED,
    pgpPublicKeyPath: parsed.PGP_PUBLIC_KEY_PATH,
    pgpPrivateKeyArmored: parsed.PGP_PRIVATE_KEY_ARMORED,
    pgpPrivateKeyPath: parsed.PGP_PRIVATE_KEY_PATH,
    pgpPrivateKeyPassphrase: parsed.PGP_PRIVATE_KEY_PASSPHRASE,
    db: {
      server: parsed.DB_SERVER,
      port: parsed.DB_PORT,
      database: parsed.DB_NAME,
      user: parsed.DB_USER,
      password: parsed.DB_PASSWORD,
      encrypt: parsed.DB_ENCRYPT,
      trustServerCertificate: parsed.DB_TRUST_SERVER_CERTIFICATE,
    },
    rulesDb:
      parsed.CPN_RULES_SQL_USER && parsed.CPN_RULES_SQL_PASSWORD
        ? { user: parsed.CPN_RULES_SQL_USER, password: parsed.CPN_RULES_SQL_PASSWORD }
        : null,
  };
};
