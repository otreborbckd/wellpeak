// Pruebas del almacén de contenido en S3: lectura de S3_CONTENIDO y enlaces prefirmados (no necesitan red ni AWS).
import test from "node:test";
import assert from "node:assert/strict";

process.env.S3_CONTENIDO = "s3://pulse-videos/contenido/";
process.env.AWS_REGION = "us-east-2";
process.env.AWS_ACCESS_KEY_ID = "AKIAPRUEBA";
process.env.AWS_SECRET_ACCESS_KEY = "secreto-de-prueba";
const { leerS3 } = await import("../config.mjs");
const { urlS3, origenContenido } = await import("../contenido.mjs");

test("S3_CONTENIDO: bucket y prefijo, con o sin barra final", () => {
  assert.deepEqual(leerS3("s3://pulse-videos/contenido/"), { bucket: "pulse-videos", prefijo: "contenido/", region: "us-east-2" });
  assert.deepEqual(leerS3("s3://pulse-videos/a/b"), { bucket: "pulse-videos", prefijo: "a/b/", region: "us-east-2" });
  assert.equal(leerS3("s3://pulse-videos").prefijo, "");
  assert.equal(leerS3(""), null);
  assert.equal(origenContenido, "s3://pulse-videos/contenido/");
});

test("enlace prefirmado: clave con el prefijo, 1 hora y nombre de descarga", async () => {
  const url = new URL(await urlS3("programas/performance/modulo-1.1/material.pdf", "Guía 1.1.pdf"));
  assert.match(url.hostname, /^pulse-videos\.s3\.us-east-2\.amazonaws\.com$/);
  assert.equal(decodeURIComponent(url.pathname), "/contenido/programas/performance/modulo-1.1/material.pdf");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "3600");
  assert.match(url.searchParams.get("response-content-disposition"), /^attachment; filename\*=UTF-8''Gu%C3%ADa%201\.1\.pdf$/);
});
