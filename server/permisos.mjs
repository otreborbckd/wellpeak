// PULSE · reglas de acceso. Reemplazan las políticas Row Level Security (RLS) de Supabase.
// Cada regla devuelve un fragmento SQL { sql, params } que se agrega al WHERE de la consulta,
// de modo que la base de datos sólo entrega (o modifica) las filas que el usuario puede ver.
import { pool } from "./db.mjs";
import { estadoPaso } from "./ruta.mjs";

export const T = { sql: "1=1", params: [] };   // permitido
export const F = { sql: "1=0", params: [] };   // denegado

export const o = (...fs) => ({ sql: "(" + fs.map((f) => f.sql).join(" OR ") + ")", params: fs.flatMap((f) => f.params) });
export const y = (...fs) => ({ sql: "(" + fs.map((f) => f.sql).join(" AND ") + ")", params: fs.flatMap((f) => f.params) });
export const igual = (col, valor) => (valor == null ? F : { sql: `${col} = ?`, params: [valor] });
export const crudo = (sql, params = []) => ({ sql, params });

// ---------- Quién es quién ----------
export const esStaff = (u) => ["superadmin", "consultor", "editor"].includes(u.rol);
export const esSuper = (u) => u.rol === "superadmin";
export const puedeEditarContenido = esStaff;
/** Empresa del usuario; nula si su cuenta está suspendida. */
export const miEmpresa = (u) => (u.estado !== "Suspendido" ? u.empresa_id : null);

const asignadas = "(SELECT empresa_id FROM staff_empresas WHERE perfil_id = ?)";

/** ¿Puede operar la empresa `col`? Superadmin: todas. Consultor o editor: las asignadas. */
export function staffDe(u, col) {
  if (esSuper(u)) return T;
  if (u.rol === "consultor" || u.rol === "editor") return crudo(`${col} IN ${asignadas}`, [u.id]);
  return F;
}

/** Superadmin o consultor de la empresa: los únicos que ven resultados y administran la empresa. */
export function analistaDe(u, col) {
  if (esSuper(u)) return T;
  if (u.rol === "consultor") return crudo(`${col} IN ${asignadas}`, [u.id]);
  return F;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Literal SQL seguro para un UUID (cualquier otra cosa se vuelve NULL y se deniega). */
export const literalUuid = (v) => (typeof v === "string" && UUID.test(v) ? `'${v}'` : "NULL");

/** ¿La empresa `empresaId` puede ser operada por este analista? (para el servidor, fuera de las tablas) */
export async function esAnalistaDe(u, empresaId) {
  if (!UUID.test(String(empresaId))) return false;
  const f = analistaDe(u, literalUuid(empresaId));
  if (f === T) return true;
  const [r] = await pool.query(`SELECT 1 AS ok FROM DUAL WHERE ${f.sql}`, f.params);
  return r.length > 0;
}

// Cursos por área: el colaborador ve un módulo si la empresa adquirió el curso, lo liberó para su área
// y eligió ese módulo para ella. Sin área no ve ningún curso.
const ASIGNADOS = `SELECT m.programa_id, m.modulo_id FROM empresa_programa_modulos m
  JOIN empresa_programa_areas a ON a.empresa_id = m.empresa_id AND a.programa_id = m.programa_id AND a.area_id = m.area_id
  WHERE a.liberado = 1 AND m.empresa_id = ? AND m.area_id = ?`;
/** ¿El módulo `col` está asignado y liberado para el área del colaborador? */
export function moduloAsignado(u, col) {
  if (!miEmpresa(u) || !u.area_id) return F;
  return crudo(`${col} IN (SELECT x.modulo_id FROM (${ASIGNADOS}) x)`, [miEmpresa(u), u.area_id]);
}
/** ¿El colaborador tiene al menos un módulo asignado y liberado del programa `col`? */
export function programaAsignado(u, col) {
  if (!miEmpresa(u) || !u.area_id) return F;
  return crudo(`${col} IN (SELECT x.programa_id FROM (${ASIGNADOS}) x)`, [miEmpresa(u), u.area_id]);
}
/** Staff de la empresa, o el colaborador sobre las filas de su propia área. */
const staffOMiArea = (u) => (esStaff(u) ? staffDe(u, "empresa_id") : y(igual("empresa_id", miEmpresa(u)), igual("area_id", u.area_id)));

const editarContenido = (u) => (puedeEditarContenido(u) ? T : F);
const soloSuper = (u) => (esSuper(u) ? T : F);
const empresaPropiaOStaff = (col) => (u) => o(igual(col, miEmpresa(u)), staffDe(u, col));

const porEmpresaAnalista = { empresa_id: (u, lit) => analistaDe(u, lit) };

/**
 * ¿Puede abrir este archivo del contenido? El staff, todo. El colaborador, los recursos visibles y los archivos
 * de sus módulos ya terminados o del que sigue en su ruta (no los de módulos bloqueados).
 */
export async function puedeVerContenido(u, ruta) {
  if (esStaff(u)) return true;
  const r = TABLAS.recursos.leer(u);
  const [rec] = await pool.query(`SELECT 1 AS ok FROM recursos WHERE path = ? AND ${r.sql} LIMIT 1`, [ruta, ...r.params]);
  if (rec.length) return true;
  const m = TABLAS.modulos.leer(u);
  const [mods] = await pool.query(`SELECT id FROM modulos WHERE (video_path = ? OR pdf_path = ?) AND ${m.sql}`, [ruta, ruta, ...m.params]);
  for (const x of mods) if (["hecho", "siguiente"].includes(await estadoPaso(u, "modulo", x.id))) return true;
  return false;
}

// ---------- Tablas expuestas por /api/db ----------
// cols: columnas existentes · leerCols: columnas legibles (por defecto todas) · escribibles: columnas que el cliente puede enviar
// leer/actualizar/borrar: fragmento por fila (null = no permitido) · insertar: fragmento general (null = no permitido)
// porFila: validaciones sobre el VALOR nuevo de una columna (equivalen al WITH CHECK de RLS)
export const TABLAS = {
  cuestionarios: {
    cols: ["id", "codigo", "nombre", "tipo", "instrucciones", "created_at"],
    escribibles: () => ["codigo", "nombre", "tipo", "instrucciones"],
    leer: () => T, insertar: editarContenido, actualizar: editarContenido, borrar: editarContenido,
  },
  reactivos: {
    cols: ["id", "cuestionario_id", "orden", "tipo", "texto", "opciones", "correcta", "dimension", "msg_acierto", "msg_error", "msg_opciones"],
    // La respuesta correcta y los mensajes de retroalimentación (delatan la respuesta) nunca salen por esta vía:
    // el colaborador los recibe de responder_reactivo al comprobar cada opción; el staff, con reactivos_completos.
    leerCols: ["id", "cuestionario_id", "orden", "tipo", "texto", "opciones", "dimension"],
    escribibles: () => ["cuestionario_id", "orden", "tipo", "texto", "opciones", "correcta", "dimension", "msg_acierto", "msg_error", "msg_opciones"],
    json: ["opciones", "msg_opciones"],
    leer: () => T, insertar: editarContenido, actualizar: editarContenido, borrar: editarContenido,
  },
  programas: {
    cols: ["id", "nombre", "objetivo", "base_cuestionario_id", "estado", "created_at"],
    escribibles: () => ["nombre", "objetivo", "base_cuestionario_id", "estado"],
    leer: (u) => (esStaff(u) ? T : programaAsignado(u, "id")),
    insertar: editarContenido, actualizar: editarContenido, borrar: editarContenido,
  },
  modulos: {
    cols: ["id", "programa_id", "orden", "titulo", "duracion_min", "intro", "video_path", "pdf_path", "pdf_nombre", "evaluacion_id"],
    escribibles: () => ["programa_id", "orden", "titulo", "duracion_min", "intro", "video_path", "pdf_path", "pdf_nombre", "evaluacion_id"],
    leer: (u) => (esStaff(u) ? T : moduloAsignado(u, "id")),
    insertar: editarContenido, actualizar: editarContenido, borrar: editarContenido,
  },
  empresas: {
    cols: ["id", "nombre", "sigla", "color", "logo_url", "codigo", "contacto", "estado", "mensaje_escuchamos", "created_at"],
    escribibles: () => ["nombre", "sigla", "color", "logo_url", "codigo", "contacto", "estado", "mensaje_escuchamos"],
    leer: empresaPropiaOStaff("id"),
    insertar: soloSuper,
    actualizar: (u) => analistaDe(u, "id"),
    borrar: soloSuper,
  },
  areas: {
    cols: ["id", "empresa_id", "nombre", "responsable"],
    escribibles: () => ["empresa_id", "nombre", "responsable"],
    leer: empresaPropiaOStaff("empresa_id"),
    insertar: () => T, porFila: porEmpresaAnalista,
    actualizar: (u) => analistaDe(u, "empresa_id"),
    borrar: (u) => analistaDe(u, "empresa_id"),
  },
  empresa_programas: {   // cursos adquiridos; retirarlo borra sus áreas y módulos asignados
    cols: ["empresa_id", "programa_id", "created_at"],
    escribibles: () => ["empresa_id", "programa_id"],
    leer: empresaPropiaOStaff("empresa_id"),
    insertar: () => T, porFila: porEmpresaAnalista,
    actualizar: () => null,
    borrar: (u) => analistaDe(u, "empresa_id"),
  },
  empresa_programa_areas: {   // sólo lectura: se escribe con asignar_programa_area
    cols: ["empresa_id", "programa_id", "area_id", "liberado"],
    escribibles: () => [],
    bool: ["liberado"],
    leer: staffOMiArea,
    insertar: () => null, actualizar: () => null, borrar: () => null,
  },
  empresa_programa_modulos: {   // sólo lectura: se escribe con asignar_programa_area
    cols: ["empresa_id", "programa_id", "area_id", "modulo_id"],
    escribibles: () => [],
    leer: staffOMiArea,
    insertar: () => null, actualizar: () => null, borrar: () => null,
  },
  empresa_diagnostico: {
    cols: ["empresa_id", "cuestionario_id", "orden"],
    escribibles: () => ["empresa_id", "cuestionario_id", "orden"],
    relaciones: { cuestionarios: { tabla: "cuestionarios", local: "cuestionario_id" } },
    leer: empresaPropiaOStaff("empresa_id"),
    insertar: () => T, porFila: porEmpresaAnalista,
    actualizar: (u) => analistaDe(u, "empresa_id"),
    borrar: (u) => analistaDe(u, "empresa_id"),
  },
  eventos: {
    cols: ["id", "empresa_id", "nombre", "fecha", "lugar", "cuestionario_id", "despues_de_modulo"],
    escribibles: () => ["empresa_id", "nombre", "fecha", "lugar", "cuestionario_id", "despues_de_modulo"],
    leer: empresaPropiaOStaff("empresa_id"),
    insertar: () => T, porFila: porEmpresaAnalista,
    actualizar: (u) => analistaDe(u, "empresa_id"),
    borrar: (u) => analistaDe(u, "empresa_id"),
  },
  perfiles: {
    cols: ["id", "rol", "nombre", "apellido", "correo", "empresa_id", "area_id", "puesto", "estado", "aviso_aceptado_at", "aviso_version", "created_at"],
    // Sólo el superadmin cambia roles y empresa; los consultores gestionan a los colaboradores de sus empresas.
    escribibles: (u) => (esSuper(u) ? ["rol", "nombre", "apellido", "empresa_id", "area_id", "puesto", "estado"]
                                    : ["nombre", "apellido", "puesto", "estado", "area_id"]),
    leer: (u) => o(igual("id", u.id), esSuper(u) ? T : F, y(crudo("empresa_id IS NOT NULL"), staffDe(u, "empresa_id"))),
    insertar: () => null,   // las cuentas se crean por registro, invitación o por el programador
    actualizar: (u) => (esSuper(u) ? T : y(crudo("empresa_id IS NOT NULL AND rol = 'colaborador'"), analistaDe(u, "empresa_id"))),
    borrar: () => null,
  },
  staff_empresas: {
    cols: ["perfil_id", "empresa_id"],
    escribibles: () => ["perfil_id", "empresa_id"],
    leer: (u) => o(igual("perfil_id", u.id), esSuper(u) ? T : F),
    insertar: soloSuper, actualizar: soloSuper, borrar: soloSuper,
  },
  recursos: {
    cols: ["id", "nombre", "tipo", "path", "url", "empresa_id", "area_id", "publicado", "created_at"],
    escribibles: () => ["nombre", "tipo", "path", "url", "empresa_id", "area_id", "publicado"],
    bool: ["publicado"],
    leer: (u) => esStaff(u) ? T : y(
      crudo("publicado = 1"),
      o(crudo("empresa_id IS NULL"), igual("empresa_id", miEmpresa(u))),
      o(crudo("area_id IS NULL"), igual("area_id", u.area_id))),
    insertar: editarContenido, actualizar: editarContenido, borrar: editarContenido,
  },
  respuestas: {   // sólo lectura: se escribe con enviar_respuestas
    cols: ["id", "perfil_id", "cuestionario_id", "valores", "empresa_id", "area_id", "evento_id", "created_at"],
    escribibles: () => [],
    json: ["valores"],
    leer: (u) => o(igual("perfil_id", u.id), y(crudo("empresa_id IS NOT NULL"), analistaDe(u, "empresa_id"))),
    insertar: () => null, actualizar: () => null, borrar: () => null,
  },
  borradores: {
    cols: ["perfil_id", "cuestionario_id", "idx", "valores", "updated_at"],
    escribibles: () => ["perfil_id", "cuestionario_id", "idx", "valores", "updated_at"],
    json: ["valores"], fechas: ["updated_at"], upsert: ["perfil_id", "cuestionario_id"],
    leer: (u) => igual("perfil_id", u.id),
    insertar: () => T, porFila: { perfil_id: (u, lit) => crudo(`${lit} = ?`, [u.id]) },
    actualizar: (u) => igual("perfil_id", u.id),
    borrar: (u) => igual("perfil_id", u.id),
  },
  intentos_reactivo: {   // sólo lectura: se escribe con responder_reactivo
    cols: ["id", "perfil_id", "reactivo_id", "cuestionario_id", "modulo_id", "empresa_id", "area_id", "intento", "opcion", "correcta", "created_at"],
    escribibles: () => [],
    bool: ["correcta"],
    leer: (u) => o(igual("perfil_id", u.id), y(crudo("empresa_id IS NOT NULL"), analistaDe(u, "empresa_id"))),
    insertar: () => null, actualizar: () => null, borrar: () => null,
  },
  respuestas_abiertas: {   // sólo lectura: se escribe con responder_reactivo y calificar_abierta
    cols: ["id", "perfil_id", "reactivo_id", "cuestionario_id", "modulo_id", "empresa_id", "area_id", "texto",
           "calificacion", "comentario", "calificado_por", "calificado_at", "created_at"],
    escribibles: () => [],
    leer: (u) => o(igual("perfil_id", u.id), y(crudo("empresa_id IS NOT NULL"), analistaDe(u, "empresa_id"))),
    insertar: () => null, actualizar: () => null, borrar: () => null,
  },
  avance: {       // sólo lectura: se escribe con enviar_respuestas / completar_modulo
    cols: ["perfil_id", "modulo_id", "estado", "completado_at"],
    escribibles: () => [],
    leer: (u) => { const s = staffDe(u, "p.empresa_id");
      return o(igual("perfil_id", u.id),
        crudo(`EXISTS (SELECT 1 FROM perfiles p WHERE p.id = avance.perfil_id AND p.empresa_id IS NOT NULL AND ${s.sql})`, s.params)); },
    insertar: () => null, actualizar: () => null, borrar: () => null,
  },
  bitacora: {     // sólo lectura para el staff: se escribe con la función registrar
    cols: ["id", "perfil_id", "accion", "created_at"],
    escribibles: () => [],
    leer: (u) => (esStaff(u) ? T : F),
    insertar: () => null, actualizar: () => null, borrar: () => null,
  },
};
