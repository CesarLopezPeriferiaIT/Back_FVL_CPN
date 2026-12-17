# Cifrado OpenPGP de la sincronización CPN — especificación para clientes

> Versión del sobre: `openpgp-v1` · Llave activa: `fvl-cpn-2026-k1` · Verificado contra `Back_FVL_CPN` y `AppMobile_FVL_CPN` (OpenPGP.js 6.3.3) el 17-12-2026.

## 1. Resumen ejecutivo

1. **Qué se cifra:** solo el cuerpo JSON de `POST /sync/push-batch` y `POST /sync/resolve-conflict`. El resto de endpoints viaja en claro sobre TLS.
2. **Cómo:** cifrado híbrido OpenPGP (RFC 4880). Una llave de sesión **AES-256** aleatoria cifra el JSON, y esa llave se cifra con la **llave pública RSA-4096** del CPN.
3. **Quién descifra:** solo el CPN, que tiene la llave privada. **Ningún cliente lleva la llave privada**; la app la rechaza si se la pasan.
4. **Integridad:** el sobre lleva el SHA-256 del JSON en claro. El CPN lo recalcula tras descifrar y rechaza el lote si no coincide.
5. **Requisito obligatorio:** la cabecera `X-Payload-Encrypted: openpgp-v1`. Sin ella, el CPN responde `400 ENCRYPTION_REQUIRED`.

## 2. Parámetros criptográficos

| Elemento | Valor |
|---|---|
| Estándar | OpenPGP RFC 4880, llave v4 |
| Llave primaria | RSA 4096 (`rsaEncryptSign`), huella `B922 0AD7 3788 35DC DB45 FC97 DA3F 021E 2669 7B00` |
| Subllave de cifrado | RSA 4096, huella `7CCF F902 1068 AA86 E6F1 2746 47CA 0523 514D 1A19` |
| Vigencia de la llave | Creada 01-12-2026, vence 28-11-2036 |
| Cifrado simétrico | AES-256 (preferencias de la llave: AES-256, luego AES-128) |
| Paquetes del mensaje | `PKESK v3` (tag 1, RSA) + `SEIPD v1` (tag 18, con MDC/SHA-1). **Sin AEAD** |
| Compresión | Ninguna |
| Formato del mensaje | ASCII armor (`-----BEGIN PGP MESSAGE-----`) |
| Huella del contenido | SHA-256 del JSON en UTF-8, **hex en minúsculas** (64 caracteres) |
| Identificador de llave (`kid`) | `fvl-cpn-2026-k1` (etiqueta lógica, no es el Key ID OpenPGP) |

## 3. Contrato HTTP

### 3.1 Cabeceras

| Cabecera | Valor | Obligatoria |
|---|---|---|
| `X-API-Key` | API key de la instalación (`dbo.api_key`) | Sí |
| `Authorization` | `Bearer <access token del Login>` | Sí |
| `X-Payload-Encrypted` | `openpgp-v1` (exacto) | Sí, en los 2 endpoints cifrados |
| `Idempotency-Key` | UUID estable por operación de la cola | Recomendada |
| `Content-Type` | `application/json` | Sí |

### 3.2 Cuerpo: el sobre

```json
{
  "kid": "fvl-cpn-2026-k1",
  "alg": "OPENPGP_RSA4096_AES256",
  "armoredCiphertext": "-----BEGIN PGP MESSAGE-----\n\nwcFMA...\n-----END PGP MESSAGE-----\n",
  "cleartextSha256Hex": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
}
```

| Campo | Regla (validada con zod en el CPN) |
|---|---|
| `kid` | Texto no vacío. Debe existir en el llavero del CPN |
| `alg` | Literal `OPENPGP_RSA4096_AES256` |
| `armoredCiphertext` | Mensaje OpenPGP con armor, no vacío |
| `cleartextSha256Hex` | Opcional, exactamente 64 caracteres. **Envíelo siempre** |

### 3.3 Contenido en claro (lo que se cifra)

Para `/sync/push-batch`, el JSON en claro es el lote (máximo 25 operaciones):

```json
{
  "batchId": "uuid",
  "installationId": "uuid",
  "sentAtIso": "2026-12-17T21:35:00.000Z",
  "operations": [
    {
      "operationId": "uuid",
      "syncOrder": 1,
      "entityType": "PACIENTE",
      "entityId": "uuid",
      "visitId": null,
      "baseRowVersionHex": null,
      "payloadSha256Hex": "<sha256 hex del payload>",
      "payload": { }
    }
  ]
}
```

Para `/sync/resolve-conflict`: `{ operationId, entityType, entityId, expectedRowVersionHex, resolvedPayload }`.

## 4. Algoritmo del cliente (paso a paso)

1. Serializar el cuerpo: `plainJson = JSON.stringify(body)`.
2. Calcular `cleartextSha256Hex = hex(SHA-256(UTF-8(plainJson)))` en minúsculas, **sobre exactamente la misma cadena** que se cifra.
3. Leer la llave pública armored (embebida en el cliente o traída de `GET /crypto/get-public-keys`).
4. Cifrar `plainJson` como mensaje de texto OpenPGP hacia esa llave, con salida armored.
5. Armar el sobre `{ kid, alg, armoredCiphertext, cleartextSha256Hex }`.
6. Enviar `POST` con las cabeceras de la sección 3.1.

### Implementación de referencia (Node 18+ / navegador, `openpgp` ^6)

```ts
import { createHash } from 'node:crypto';
import * as openpgp from 'openpgp';

export const buildEnvelope = async (body: unknown, armoredPublicKey: string, kid = 'fvl-cpn-2026-k1') => {
  const plainJson = JSON.stringify(body);
  const cleartextSha256Hex = createHash('sha256').update(plainJson, 'utf8').digest('hex');
  const encryptionKeys = await openpgp.readKey({ armoredKey: armoredPublicKey });
  const armoredCiphertext = await openpgp.encrypt({
    message: await openpgp.createMessage({ text: plainJson }),
    encryptionKeys,
    format: 'armored',
  });
  return { kid, alg: 'OPENPGP_RSA4096_AES256' as const, armoredCiphertext: String(armoredCiphertext), cleartextSha256Hex };
};

// Envío
await fetch(`${CPN_HOST}/sync/push-batch`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-API-Key': apiKey,
    Authorization: `Bearer ${accessToken}`,
    'X-Payload-Encrypted': 'openpgp-v1',
    'Idempotency-Key': batchId,
  },
  body: JSON.stringify(await buildEnvelope(batch, publicKeyArmored)),
});
```

## 5. Descifrado en el servidor (referencia)

Orden de la cadena en `/sync/push-batch`: `requireApiKey` → `requireJwt` → `decryptPgpEnvelope(required)` → validación zod → servicio.

1. Si falta `X-Payload-Encrypted` → `400 ENCRYPTION_REQUIRED`. Si su valor no es `openpgp-v1` → `400 VALIDATION_ERROR`.
2. Validar el sobre con zod → `400 VALIDATION_ERROR` si no cumple.
3. Buscar la llave por `kid`. Si no existe → `426 ENCRYPTION_KEY_ROTATED`.
4. Leer la llave privada, abrirla con la passphrase y descifrar con formato UTF-8.
5. Si viene `cleartextSha256Hex`, recalcular el SHA-256 y comparar → `400 DECRYPTION_FAILED` si difiere.
6. `JSON.parse` del texto → `400 DECRYPTION_FAILED` si no es JSON válido. El cuerpo descifrado reemplaza a `req.body`.

Código: [security.ts](../src/http/middlewares/security.ts) y [openpgp-payload-crypto.ts](../src/infrastructure/crypto/openpgp-payload-crypto.ts).

## 6. Errores y conducta esperada del cliente

| HTTP | `errorCode` | Causa | Acción del cliente |
|---|---|---|---|
| 400 | `ENCRYPTION_REQUIRED` | Falta la cabecera | Error de programación: corregir el cliente |
| 400 | `VALIDATION_ERROR` | Cabecera o sobre mal formados | Error de programación |
| 400 | `DECRYPTION_FAILED` | Llave equivocada, mensaje corrupto o hash distinto | Marcar el lote como fallido; revisar llave y hash |
| 426 | `ENCRYPTION_KEY_ROTATED` | El `kid` ya no existe en el servidor | Refrescar llaves con `GET /crypto/get-public-keys` y reintentar. *La app actual aún no lo hace: usa solo la llave embebida* |
| 401 | `UNAUTHORIZED` | API key o token inválidos | Renovar sesión |
| 500 / 503 | `INTERNAL_ERROR` | Llave privada ausente o fallo interno | Reintento con backoff |

## 7. Gestión de llaves

| Tema | Regla |
|---|---|
| Distribución | La pública va **embebida** en el cliente (app: `src/core/crypto/public-key-seed.ts`) y también se publica en `GET /crypto/get-public-keys` (requiere `X-API-Key`). Respuesta: `{ keys: [{ kid, alg, status, publicKeyArmored, expiresAt }] }` |
| Selección | Usar la llave con `status: "ACTIVE"`. Una `RETIRING` solo sirve para colas antiguas |
| Rotación | Generar un par nuevo con `kid` nuevo, publicarlo como `ACTIVE`, dejar el anterior como `RETIRING` hasta vaciar las colas offline y luego retirarlo |
| Privada | Solo en el CPN: `PGP_PRIVATE_KEY_ARMORED` (Secrets Manager en ECS) o `PGP_PRIVATE_KEY_PATH` en local, más `PGP_PRIVATE_KEY_PASSPHRASE`. Nunca en apps, repos de clientes ni logs |
| Variables del CPN | `PGP_ACTIVE_KID`, `PGP_PUBLIC_KEY_ARMORED` / `PGP_PUBLIC_KEY_PATH`, `PGP_PRIVATE_KEY_ARMORED` / `PGP_PRIVATE_KEY_PATH`, `PGP_PRIVATE_KEY_PASSPHRASE`. El texto inline tiene prioridad sobre la ruta |
| Defensa en el cliente | Rechazar cualquier material que contenga `BEGIN PGP PRIVATE KEY BLOCK` |

## 8. Guía por plataforma

| Plataforma | Librería recomendada | Notas clave |
|---|---|---|
| **React Native / Expo (Hermes)** | `openpgp` ^6 + `react-native-quick-crypto` ^1.1 (+ `react-native-nitro-modules`, `react-native-quick-base64`) | Hermes **no tiene `crypto.subtle`**; sin el polyfill, OpenPGP no cifra y la cola nunca se envía. Ver sección 9 |
| Web (navegador) | `openpgp` ^6 | WebCrypto nativo. Requiere contexto seguro (HTTPS o localhost) |
| Node / backend | `openpgp` ^6 | `node:crypto` para el SHA-256 |
| Android nativo (Kotlin) | Bouncy Castle (`bcpg-jdk18on`) | `JcePublicKeyKeyEncryptionMethodGenerator` + `PGPDataEncryptorBuilder(AES_256).setWithIntegrityPacket(true)`, salida con `ArmoredOutputStream`, sin compresión |
| iOS nativo (Swift) | ObjectivePGP o GopenPGP (`gomobile`) | Forzar AES-256 e integridad (MDC). Armored |
| .NET | `PgpCore` / Bouncy Castle | `EncryptAsync` con `withIntegrityCheck: true`, armor activado |
| Flutter | `openpgp` (paquete Dart sobre GopenPGP) | `OpenPGP.encrypt(json, publicKey)` devuelve el texto armored |

Reglas comunes para cualquier plataforma:

1. Cifrar con integridad (SEIPD/MDC). No usar el paquete heredado sin integridad (tag 9).
2. Salida **armored**, no binaria.
3. Calcular el hash sobre **la misma cadena exacta** que se cifra, en UTF-8 y hex minúsculas.
4. No firmar el mensaje: el CPN no verifica firmas; la autenticidad la dan la API key y el JWT.
5. No usar AEAD (SEIPD v2 / OCB) mientras el CPN use la llave v4 actual; OpenPGP.js no lo activa por defecto.

## 9. React Native: habilitar WebCrypto en Hermes

1. Instalar: `npx.cmd expo install react-native-quick-crypto react-native-nitro-modules react-native-quick-base64`.
2. Agregar el plugin `'react-native-quick-crypto'` en `app.config.ts`.
3. Cambiar el `main` del `package.json` a `index.ts` y cargar el polyfill **antes** de cualquier otra cosa:

   ```ts
   // index.ts
   import './src/core/crypto/webcrypto-setup';
   import 'expo-router/entry';
   ```

4. Instalar solo si falta (no pisar una implementación nativa):

   ```ts
   import { getRandomValues, subtle } from 'react-native-quick-crypto';

   if (!globalThis.crypto?.subtle) {
     Object.defineProperty(globalThis, 'crypto', {
       configurable: true,
       writable: true,
       value: { subtle, getRandomValues: globalThis.crypto?.getRandomValues ?? getRandomValues },
     });
   }
   ```

5. **Recompilar el binario nativo** (`npx.cmd expo run:android` o un build de EAS). Recargar Metro no basta porque es un módulo nativo.
6. Cargar `openpgp` de forma diferida (`require` dentro de la función de cifrado): la build de navegador lee WebCrypto al importarse.

Funciones de WebCrypto que OpenPGP usa al cifrar: `crypto.getRandomValues`, `subtle.digest` (SHA-1, SHA-256, SHA-512), `subtle.importKey('raw')` y `subtle.encrypt` con AES-CBC (base del modo CFB). El cifrado RSA se hace en JS con BigInt.

## 10. Lista de verificación para una app nueva

- [ ] La llave pública embebida coincide con la huella `B922 0AD7 … 2669 7B00` y el `kid` `fvl-cpn-2026-k1`.
- [ ] El cliente rechaza llaves privadas.
- [ ] Las cabeceras `X-API-Key`, `Authorization`, `X-Payload-Encrypted: openpgp-v1` e `Idempotency-Key` están en los 2 endpoints cifrados.
- [ ] El hash SHA-256 es hex minúsculo y se calcula sobre la cadena exacta cifrada.
- [ ] Un mensaje de prueba se descifra en el CPN: el log muestra `POST /sync/push-batch -> 200` con su resumen.
- [ ] Ante 426, el cliente refresca llaves; ante un 400 de cifrado, no reintenta en bucle.
- [ ] En React Native, existe `globalThis.crypto.subtle` en el arranque del binario instalado.
