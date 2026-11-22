#!/usr/bin/env node
// PULSE · importa un programa completo desde la plantilla PULSE_carga_programa.xlsx.
//
// Uso:
//   npm run importar -- --excel ./PULSE_carga_programa.xlsx [--carpeta "./PULSE – Programa"] [--probar] [--reemplazar]
//   (usa la base de datos y el almacén de contenido definidos en .env)
//
//   Sin --carpeta  Los archivos ya están en el almacén de contenido (S3_CONTENIDO en S3, o almacen/contenido):
//                  programas/<programa>/modulo-<n>/video.mp4 y material.pdf, donde <programa> sale del nombre
//                  del programa (Programa!B2, p. ej. «performance»). Sólo se registran en la base; no se copia nada.
//   --carpeta      Carpeta con los archivos originales. Las rutas se leen de las columnas F (video) y G (PDF) de
//                  la hoja Modulos; si están vacías se buscan por nombre («MODULO 1.1.mp4», «PDF 1.1 ….pdf») en
//                  cualquier subcarpeta. Se copian a almacen/contenido con la estructura de arriba.
//   --probar      Revisa la plantilla y los archivos sin cargar nada.
//   --reemplazar  Si ya existe un programa con el mismo nombre y nadie ha respondido sus evaluaciones, lo reemplaza.
//   --actualizar-mensajes  Sólo refresca la retroalimentación (columnas L–R de Preguntas) de un programa ya cargado,
//                  aunque ya tenga respuestas. No revisa archivos ni cambia nada más.
import ExcelJS from "exceljs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pool, transaccion } from "../server/db.mjs";
import { config } from "../server/config.mjs";
import { listarContenido, origenContenido } from "../server/contenido.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true] : []).filter((x) => x.length));
if (!args.excel || args.carpeta === true) {
  console.error('Uso: node scripts/importar-programa.mjs --excel <archivo.xlsx> [--carpeta <carpeta>] [--probar] [--reemplazar]');
  process.exit(1);
}
const PROBAR = !!args.probar;
const SOLO_MENSAJES = !!args["actualizar-mensajes"];

const texto = (c) => {
  const v = c?.value;
  if (v == null) return "";
  if (typeof v === "object") return String(v.result ?? v.text ?? v.richText?.map((r) => r.text).join("") ?? "").trim();
  return String(v).trim();
};
const slug = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);

// ---------- 1. Leer la plantilla ----------
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(args.excel);
const hp = wb.getWorksheet("Programa"), hm = wb.getWorksheet("Modulos"), hq = wb.getWorksheet("Preguntas");
if (!hp || !hm || !hq) { console.error("La plantilla debe tener las hojas Programa, Modulos y Preguntas."); process.exit(1); }

const programa = {
  nombre: texto(hp.getCell("B2")),
  objetivo: texto(hp.getCell("B3")),
  conBase: /^s/i.test(texto(hp.getCell("B5"))),
};
if (!programa.nombre) { console.error("Falta el nombre del programa (Programa!B2)."); process.exit(1); }
const PREF = slug(programa.nombre);
const carpetaStorage = `programas/${PREF.toLowerCase()}`;
const numero = (num) => String(num).padStart(2, "0");

// Busca los archivos por nombre, en cualquier subcarpeta: «MODULO 1.1.mp4» y «MODULO 1.1.pdf»
// (también vale Modulo_1.1.mp4, modulo-1-1.pdf, etc.). Mayúsculas, espacios y guiones no importan.
const normalizar = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s_-]+/g, "");
const archivos = [];
if (args.carpeta) (function recorrer(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, e.name);
    if (e.isDirectory()) recorrer(ruta); else archivos.push(ruta);
  }
})(args.carpeta);
function buscar(num, ext) {
  const clave = normalizar(`modulo ${num}`);
  const clavePdf = normalizar(`pdf ${num}`);
  const hallados = archivos.filter((f) => {
    if (path.extname(f).toLowerCase() !== ext) return false;
    const n = normalizar(path.basename(f, path.extname(f)));
    // «MODULO 1.1.mp4», «MODULO 6.3 (Cierre).mp4» o «PDF 2.1 Guia rapida….pdf»
    return n === clave || n.startsWith(clave + "(") || (ext === ".pdf" && n.startsWith(clavePdf) && !/\d/.test(n[clavePdf.length] ?? ""));
  });
  return hallados.length ? path.relative(args.carpeta, hallados[0]) : null;
}
// Columnas F y G: puede ser la ruta («MODULO_1/MODULO 1.1.mp4») o solo el nombre del archivo, que se busca
// en cualquier subcarpeta. Si no aparece, se intenta por número de módulo; si tampoco, se deja para reportar el error.
function resolver(celda, num, ext) {
  const ruta = celda.replace(/\\/g, "/");
  if (!ruta) return buscar(num, ext);
  if (fs.existsSync(path.join(args.carpeta, ruta))) return ruta;
  const nombre = normalizar(path.basename(ruta));
  const hallado = archivos.find((f) => normalizar(path.basename(f)) === nombre);
  if (hallado) return path.relative(args.carpeta, hallado);
  const porNumero = buscar(num, ext);
  if (porNumero) console.log(`Módulo ${num}: «${ruta}» no existe, se usa «${porNumero}»`);
  return porNumero ?? ruta;
}

// Sin --carpeta: lo que ya está en el almacén de contenido, con los nombres que genera este mismo importador
let enContenido = new Set();
if (!args.carpeta && !SOLO_MENSAJES) {
  console.log(`Buscando archivos en ${origenContenido}${carpetaStorage}/`);
  try { enContenido = new Set(await listarContenido(`${carpetaStorage}/`)); }
  catch (e) { console.error(`No se pudo leer ${origenContenido}: ${e.message}`); process.exit(1); }
}
const enAlmacen = (ruta) => (enContenido.has(ruta) ? ruta : null);

const modulos = [];
hm.eachRow((row, n) => {
  if (n < 3) return;
  const num = Number(texto(row.getCell(1)));
  const titulo = texto(row.getCell(2));
  if (!num || !titulo) return;
  modulos.push({
    num, titulo,
    duracion_min: Number(texto(row.getCell(3))) || null,
    intro: texto(row.getCell(4)),
    pdf_nombre: texto(row.getCell(5)) || `Material · Módulo ${num}`,
    video: args.carpeta ? resolver(texto(row.getCell(6)), num, ".mp4") : enAlmacen(`${carpetaStorage}/modulo-${numero(num)}/video.mp4`),
    pdf: args.carpeta ? resolver(texto(row.getCell(7)), num, ".pdf") : enAlmacen(`${carpetaStorage}/modulo-${numero(num)}/material.pdf`),
  });
});

const preguntas = new Map(); // codigo -> reactivos[]
const errores = [];
hq.eachRow((row, n) => {
  if (n < 3) return;
  const codigo = texto(row.getCell(1)).toUpperCase();
  const pregunta = texto(row.getCell(4));
  if (!codigo || !pregunta) return;
  const tipo = texto(row.getCell(3)).toLowerCase();
  if (!["likert", "multiple", "abierta"].includes(tipo)) { errores.push(`Preguntas fila ${n}: tipo «${tipo}» no válido`); return; }
  const opciones = [5, 6, 7, 8, 9].map((c) => texto(row.getCell(c))).filter(Boolean);
  const letra = texto(row.getCell(10)).toUpperCase();
  const correcta = letra ? "ABCDE".indexOf(letra) : null;
  if (tipo === "multiple" && opciones.length < 2) errores.push(`Preguntas fila ${n}: opción múltiple necesita al menos 2 opciones`);
  if (correcta !== null && (correcta < 0 || correcta >= opciones.length)) errores.push(`Preguntas fila ${n}: respuesta correcta «${letra}» fuera de las opciones`);
  // Retroalimentación (opcional): L = al acertar, M = al fallar (general), N–R = mensaje por opción A–E
  const msgOpciones = [14, 15, 16, 17, 18].slice(0, opciones.length).map((c) => texto(row.getCell(c)) || null);
  const lista = preguntas.get(codigo) ?? [];
  lista.push({ orden: Number(texto(row.getCell(2))) || lista.length + 1, tipo, texto: pregunta,
    opciones: tipo === "multiple" ? opciones : null, correcta: tipo === "multiple" ? correcta : null,
    dimension: texto(row.getCell(11)) || null,
    msg_acierto: tipo === "multiple" ? texto(row.getCell(12)) || null : null,
    msg_error: tipo === "multiple" ? texto(row.getCell(13)) || null : null,
    msg_opciones: tipo === "multiple" && msgOpciones.some(Boolean) ? msgOpciones : null });
  preguntas.set(codigo, lista);
});

for (const [codigo, lista] of preguntas) {
  if (lista.length > 20) errores.push(`${codigo}: ${lista.length} preguntas (máximo 20)`);
  lista.sort((a, b) => a.orden - b.orden).forEach((r, i) => (r.orden = i + 1));
}
for (const m of modulos) {
  const codigo = `M${String(m.num).padStart(2, "0")}`;
  // Módulo «solo video» (p. ej. el cierre): sin PDF ni texto ni preguntas; el colaborador ve el video y lo marca como visto.
  m.soloVideo = !m.pdf && !m.intro && !preguntas.get(codigo)?.length;
  if (m.soloVideo) console.log(`Módulo ${m.num}: solo video (sin PDF ni evaluación)`);
  else if (!preguntas.get(codigo)?.length) errores.push(`Módulo ${m.num}: sin preguntas de evaluación (${codigo})`);
  for (const [tipo, ruta, ejemplo] of [["video", m.video, `MODULO ${m.num}.mp4`], ["PDF", m.pdf, `PDF ${m.num} ….pdf`]]) {
    if (SOLO_MENSAJES || (!ruta && tipo === "PDF" && m.soloVideo)) continue;
    if (!args.carpeta) {
      if (!ruta) errores.push(`Falta el ${tipo} del módulo ${m.num}: ${origenContenido}${carpetaStorage}/modulo-${numero(m.num)}/${tipo === "video" ? "video.mp4" : "material.pdf"}`);
    } else if (!ruta) errores.push(`Falta el ${tipo} del módulo ${m.num} (escribe su ruta en la hoja Modulos o nombra el archivo «${ejemplo}»)`);
    else if (!fs.existsSync(path.join(args.carpeta, ruta))) errores.push(`Módulo ${m.num}: no existe el archivo «${ruta}» en ${args.carpeta}`);
  }
}

console.log(`Programa: ${programa.nombre}`);
console.log(`Módulos: ${modulos.length} · Cuestionarios: ${[...preguntas.keys()].join(", ") || "ninguno"}`);
if (errores.length) { console.error("\nRevisa antes de importar:\n - " + errores.join("\n - ")); process.exit(1); }
if (PROBAR) { console.log("\nPlantilla y archivos correctos. Ejecuta sin --probar para importar."); process.exit(0); }

// ---------- 2. Cargar a MySQL ----------
const [[existente]] = await pool.query("SELECT id FROM programas WHERE nombre = ?", [programa.nombre]);

// --actualizar-mensajes: sólo actualiza la retroalimentación de las preguntas de un programa ya cargado
// (por cuestionario y número de pregunta). No borra ni cambia nada más, así que sirve aunque ya haya respuestas.
if (SOLO_MENSAJES) {
  if (!existente) { console.error(`No existe «${programa.nombre}»: impórtalo primero sin --actualizar-mensajes.`); process.exit(1); }
  let n = 0, sinPregunta = 0;
  try {
    await transaccion(async (con) => {
      for (const [codigo, lista] of preguntas) {
        for (const r of lista) {
          const [res] = await con.query(
            `UPDATE reactivos x JOIN cuestionarios q ON q.id = x.cuestionario_id
                SET x.msg_acierto = ?, x.msg_error = ?, x.msg_opciones = ?
              WHERE q.codigo = ? AND x.orden = ?`,
            [r.msg_acierto, r.msg_error, r.msg_opciones ? JSON.stringify(r.msg_opciones) : null, `${PREF}-${codigo}`, r.orden]);
          if (res.affectedRows) n += 1; else sinPregunta += 1;
        }
      }
    });
  } finally { await pool.end(); }
  console.log(`Listo: mensajes de ${n} preguntas actualizados en «${programa.nombre}».`);
  if (sinPregunta) console.log(`${sinPregunta} filas del Excel no tienen pregunta equivalente en la base (revisa códigos y orden).`);
  process.exit(0);
}

if (existente) {
  if (!args.reemplazar) { console.error(`Ya existe «${programa.nombre}». Usa --reemplazar para sustituirlo, o --actualizar-mensajes para sólo refrescar la retroalimentación.`); process.exit(1); }
  const [qs] = await pool.query("SELECT id FROM cuestionarios WHERE codigo LIKE ?", [`${PREF}-%`]);
  if (qs.length) {
    const marcas = qs.map(() => "?").join(","), ids = qs.map((q) => q.id);
    const [[r]] = await pool.query(
      `SELECT (SELECT COUNT(*) FROM respuestas WHERE cuestionario_id IN (${marcas}))
            + (SELECT COUNT(*) FROM intentos_reactivo WHERE cuestionario_id IN (${marcas}))
            + (SELECT COUNT(*) FROM respuestas_abiertas WHERE cuestionario_id IN (${marcas})) AS n`, [...ids, ...ids, ...ids]);
    if (r.n) { console.error("Hay respuestas de colaboradores en este programa; no se reemplaza. Para sólo refrescar la retroalimentación usa --actualizar-mensajes."); process.exit(1); }
  }
  await pool.query("DELETE FROM programas WHERE id = ?", [existente.id]);
  await pool.query("DELETE FROM cuestionarios WHERE codigo LIKE ?", [`${PREF}-%`]);
}

async function crearCuestionario(con, codigo, nombre, tipo, lista) {
  const id = crypto.randomUUID();
  await con.query("INSERT INTO cuestionarios (id, codigo, nombre, tipo, instrucciones) VALUES (?, ?, ?, ?, NULL)", [id, codigo, nombre, tipo]);
  for (const r of lista) {
    await con.query(
      `INSERT INTO reactivos (id, cuestionario_id, orden, tipo, texto, opciones, correcta, dimension, msg_acierto, msg_error, msg_opciones)
       VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, r.orden, r.tipo, r.texto, r.opciones ? JSON.stringify(r.opciones) : null, r.correcta, r.dimension,
       r.msg_acierto, r.msg_error, r.msg_opciones ? JSON.stringify(r.msg_opciones) : null]);
  }
  return id;
}

// Con --carpeta los archivos se copian al almacén local (STORAGE_DIR/contenido); la base guarda sólo la ruta.
// Sin --carpeta ya están en el almacén y sólo se registra la ruta.
function subir(local, destino) {
  if (!args.carpeta) return local;
  const origen = path.join(args.carpeta, local);
  const mb = (fs.statSync(origen).size / 1048576).toFixed(1);
  process.stdout.write(`  copiando ${local} (${mb} MB)… `);
  const final = path.join(config.almacen, "contenido", destino);
  fs.mkdirSync(path.dirname(final), { recursive: true });
  fs.copyFileSync(origen, final);
  console.log("listo");
  return destino;
}

try {
  await transaccion(async (con) => {
    let baseId = null;
    if (preguntas.has("BASE")) baseId = await crearCuestionario(con, `${PREF}-BASE`, `Punto de partida · ${programa.nombre}`, "base", preguntas.get("BASE"));
    else if (programa.conBase) baseId = (await con.query("SELECT id FROM cuestionarios WHERE codigo = 'BASE'"))[0][0]?.id ?? null;

    for (const c of ["CLIMA1", "CLIMA2", "CLIMA3", "CLIMA4"]) {
      if (preguntas.has(c)) {
        await crearCuestionario(con, `${PREF}-${c}`, `Diagnóstico de clima · ${c.replace("CLIMA", "Parte ")}`, "clima", preguntas.get(c));
        console.log(`Diagnóstico ${PREF}-${c} creado: asígnalo a la empresa en la consola.`);
      }
    }

    const progId = crypto.randomUUID();
    await con.query("INSERT INTO programas (id, nombre, objetivo, base_cuestionario_id, estado) VALUES (?, ?, ?, ?, 'Borrador')",
      [progId, programa.nombre, programa.objetivo, baseId]);

    // «orden» es un entero consecutivo (1, 2, 3…) aunque el número del módulo sea 1.1, 1.2, 1.3
    let posicion = 0;
    for (const m of modulos) {
      posicion += 1;
      const n = numero(m.num);
      console.log(`Módulo ${n} · ${m.titulo}`);
      const evalId = preguntas.get(`M${n}`)?.length
        ? await crearCuestionario(con, `${PREF}-M${n}`, `Evaluación · Módulo ${m.num}: ${m.titulo}`, "modulo", preguntas.get(`M${n}`))
        : null;
      const video_path = subir(m.video, `${carpetaStorage}/modulo-${n}/video.mp4`);
      const pdf_path = m.pdf ? subir(m.pdf, `${carpetaStorage}/modulo-${n}/material.pdf`) : null;
      await con.query(
        "INSERT INTO modulos (id, programa_id, orden, titulo, duracion_min, intro, video_path, pdf_path, pdf_nombre, evaluacion_id) VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [progId, posicion, m.titulo, m.duracion_min, m.intro || null, video_path, pdf_path, pdf_path ? m.pdf_nombre : null, evalId]);
    }
  });
} catch (e) {
  console.error(`\nNo se cargó nada a la base de datos: ${e.sqlMessage ?? e.message}`);
  if (args.carpeta) console.error(`(Si ya se copiaron archivos a ${path.join(config.almacen, "contenido", carpetaStorage)}, se sobrescriben al reintentar.)`);
  process.exit(1);
} finally {
  await pool.end();
}

console.log(`\nListo: «${programa.nombre}» con ${modulos.length} módulos, en estado Borrador.`);
if (args.carpeta && config.s3) console.log(`Sube ${path.join(config.almacen, "contenido", carpetaStorage)} a ${origenContenido}${carpetaStorage}/ (la app lee de S3).`);
console.log("Siguiente paso: en la consola, revísalo, márcalo como Publicado y asígnalo a la empresa.");