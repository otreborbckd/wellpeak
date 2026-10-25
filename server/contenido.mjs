// PULSE · almacén de contenido (videos y PDFs). Con S3_CONTENIDO los archivos viven en S3 con la misma
// estructura que almacen/contenido (programas/<programa>/modulo-<n>/video.mp4 y material.pdf); sin ella, en disco.
// Las credenciales de AWS se toman de la cadena estándar: AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY, ~/.aws o rol IAM.
import fs from "node:fs";
import path from "node:path";
import { S3Client, ListObjectsV2Command, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "./config.mjs";

const s3 = config.s3 ? new S3Client({ region: config.s3.region }) : null;

/** Dónde está el contenido, para mensajes: «s3://bucket/prefijo/» o la carpeta local. */
export const origenContenido = config.s3
  ? `s3://${config.s3.bucket}/${config.s3.prefijo}`
  : path.join(config.almacen, "contenido") + path.sep;

/** Rutas (relativas al contenido, con «/») de todos los archivos bajo `prefijo`, p. ej. "programas/performance/". */
export async function listarContenido(prefijo) {
  if (!s3) {
    const rutas = [];
    (function recorrer(dir) {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const ruta = path.join(dir, e.name);
        if (e.isDirectory()) recorrer(ruta); else rutas.push(path.relative(path.join(config.almacen, "contenido"), ruta).split(path.sep).join("/"));
      }
    })(path.join(config.almacen, "contenido", prefijo));
    return rutas;
  }
  const rutas = [];
  let token;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: config.s3.bucket, Prefix: config.s3.prefijo + prefijo, ContinuationToken: token }));
    for (const o of r.Contents ?? []) rutas.push(o.Key.slice(config.s3.prefijo.length));
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return rutas;
}

/** Enlace prefirmado de S3 (1 hora) para una ruta del contenido; `dl` = nombre de descarga. */
export function urlS3(ruta, dl) {
  return getSignedUrl(s3, new GetObjectCommand({
    Bucket: config.s3.bucket,
    Key: config.s3.prefijo + ruta,
    ...(dl ? { ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(dl)}` } : {}),
  }), { expiresIn: 3600 });
}
