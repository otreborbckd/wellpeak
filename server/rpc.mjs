// PULSE · POST /api/rpc/:funcion — lógica de negocio (antes funciones SQL de Supabase)
import { pool, transaccion, ErrorNegocio, mensajeDeError } from "./db.mjs";
import { esStaff, puedeEditarContenido, esAnalistaDe, moduloAsignado } from "./permisos.mjs";
import { estadoPaso } from "./ruta.mjs";
import { calcularResultados, calcularComentarios, UMBRAL_CONFIDENCIALIDAD } from "./agregados.mjs";

// Versión vigente del aviso de privacidad. Al cambiarla, a todos los colaboradores se les pedirá
// aceptar de nuevo al entrar. Debe coincidir con AVISO_VERSION en app/src/lib/textos.ts.
const AVISO_VERSION = "2026-12-16";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v, campo = "id") => { if (!UUID.test(String(v ?? ""))) throw new ErrorNegocio(`${campo} no válido`); return v; };
const uuidOpc = (v, campo) => (v == null ? null : uuid(v, campo));

// ---------- Públicas (sin sesión) ----------
async function empresa_por_codigo({ p_codigo }) {
  const codigo = String(p_codigo ?? "").trim();
  if (!codigo || codigo.length > 60) return [];
  const [emp] = await pool.query("SELECT id, nombre, sigla, color, logo_url FROM empresas WHERE UPPER(codigo) = UPPER(?)", [codigo]);
  if (!emp.length) return [];
  const [areas] = await pool.query("SELECT id, nombre FROM areas WHERE empresa_id = ? ORDER BY nombre", [emp[0].id]);
  const { id, ...resto } = emp[0];
  return [{ empresa_id: id, ...resto, areas }];
}

// ---------- Colaborador ----------
async function aceptar_aviso(_a, u) {
  // Guarda la fecha y la versión aceptada. Al re-aceptar una versión nueva se actualizan ambas.
  await pool.query("UPDATE perfiles SET aviso_aceptado_at = NOW(3), aviso_version = ? WHERE id = ?", [AVISO_VERSION, u.id]);
  return { version: AVISO_VERSION };
}

async function enviar_respuestas({ p_cuestionario, p_valores, p_modulo = null, p_evento = null }, u) {
  uuid(p_cuestionario, "Cuestionario"); uuidOpc(p_modulo, "Módulo"); uuidOpc(p_evento, "Evento");
  if (u.estado === "Suspendido") throw new ErrorNegocio("Acceso restringido", 403);
  if (!p_valores || typeof p_valores !== "object" || Array.isArray(p_valores)) throw new ErrorNegocio("Respuestas no válidas");

  return transaccion(async (con) => {
    const [[q]] = await con.query("SELECT tipo FROM cuestionarios WHERE id = ?", [p_cuestionario]);
    if (!q) throw new ErrorNegocio("Cuestionario no encontrado");
    const [reactivos] = await con.query("SELECT id, tipo FROM reactivos WHERE cuestionario_id = ?", [p_cuestionario]);
    const ids = new Set(reactivos.map((r) => r.id));

    // Sólo reactivos del cuestionario
    if (Object.keys(p_valores).some((k) => !ids.has(k))) throw new ErrorNegocio("Respuestas no válidas");
    // Escala 1 a 5
    for (const r of reactivos) {
      if (r.tipo === "likert" && r.id in p_valores) {
        const v = p_valores[r.id];
        if (typeof v !== "number" || ![1, 2, 3, 4, 5].includes(v)) throw new ErrorNegocio("Valor fuera de escala");
      }
    }
    // Obligatorias: todas salvo las abiertas
    if (reactivos.some((r) => r.tipo !== "abierta" && !(r.id in p_valores))) throw new ErrorNegocio("Faltan respuestas");
    // El diagnóstico de clima se responde una sola vez
    if (q.tipo === "clima") {
      const [ya] = await con.query("SELECT 1 FROM respuestas WHERE perfil_id = ? AND cuestionario_id = ?", [u.id, p_cuestionario]);
      if (ya.length) throw new ErrorNegocio("Este cuestionario ya fue respondido");
    }
    // Las evaluaciones de módulo se responden pregunta por pregunta (responder_reactivo)
    if (q.tipo === "modulo" || p_modulo) throw new ErrorNegocio("Esta evaluación se responde pregunta por pregunta");
    // Respeta el orden de la ruta (diagnóstico, punto de partida, eventos)
    if (await estadoPaso(u, "cuestionario", p_cuestionario, con) === "bloqueado") throw new ErrorNegocio("Primero termina el paso anterior de tu ruta", 403);

    await con.query(
      `INSERT INTO respuestas (id, perfil_id, cuestionario_id, valores, empresa_id, area_id, evento_id)
       VALUES (UUID(), ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE valores = VALUES(valores), created_at = NOW(3)`,
      [u.id, p_cuestionario, JSON.stringify(p_valores), u.empresa_id, u.area_id, p_evento]);
    await con.query("DELETE FROM borradores WHERE perfil_id = ? AND cuestionario_id = ?", [u.id, p_cuestionario]);

    const [[fila]] = await con.query("SELECT id FROM respuestas WHERE perfil_id = ? AND cuestionario_id = ?", [u.id, p_cuestionario]);
    return fila.id;
  });
}

// Módulos sin evaluación se marcan como vistos
async function completar_modulo({ p_modulo }, u) {
  uuid(p_modulo, "Módulo");
  const asignado = moduloAsignado(u, "id");
  const [[m]] = await pool.query(`SELECT evaluacion_id FROM modulos WHERE id = ? AND ${asignado.sql}`, [p_modulo, ...asignado.params]);
  if (!m) throw new ErrorNegocio("Este módulo no está asignado a tu área", 403);
  if (m.evaluacion_id) throw new ErrorNegocio("Este módulo se completa al terminar su evaluación");
  const estado = await estadoPaso(u, "modulo", p_modulo);
  if (estado === "hecho") return null;
  if (estado !== "siguiente") throw new ErrorNegocio("Primero termina el módulo anterior", 403);
  await pool.query("INSERT IGNORE INTO avance (perfil_id, modulo_id) VALUES (?, ?)", [u.id, p_modulo]);
  return null;
}

// ---------- Evaluación de módulo, pregunta por pregunta ----------
// Opción múltiple: se reintenta hasta acertar y cada intento se registra (intentos_reactivo).
// Abiertas (y de escala): se guardan una vez; las abiertas las califica un administrador (respuestas_abiertas).
// Al resolver la última pregunta el módulo queda completado.

const parsear = (v) => (typeof v === "string" ? JSON.parse(v) : v);

/** Evaluación del módulo y lo que la persona ya resolvió de ella. */
async function cargarEvaluacion(con, u, p_modulo) {
  const asignado = moduloAsignado(u, "id");
  const [[m]] = await con.query(`SELECT id, evaluacion_id FROM modulos WHERE id = ? AND ${asignado.sql}`, [p_modulo, ...asignado.params]);
  if (!m) throw new ErrorNegocio("Este módulo no está asignado a tu área", 403);
  if (!m.evaluacion_id) throw new ErrorNegocio("Este módulo no tiene evaluación");
  const [reactivos] = await con.query(
    "SELECT id, orden, tipo, opciones, correcta, msg_acierto, msg_error, msg_opciones FROM reactivos WHERE cuestionario_id = ? ORDER BY orden",
    [m.evaluacion_id]);
  const [intentos] = await con.query(
    "SELECT reactivo_id, intento, opcion, correcta FROM intentos_reactivo WHERE perfil_id = ? AND cuestionario_id = ? ORDER BY intento",
    [u.id, m.evaluacion_id]);
  const [abiertas] = await con.query(
    "SELECT reactivo_id, texto FROM respuestas_abiertas WHERE perfil_id = ? AND cuestionario_id = ?", [u.id, m.evaluacion_id]);
  const resuelta = (r) => r.tipo === "multiple"
    ? intentos.some((i) => i.reactivo_id === r.id && (i.correcta || r.correcta == null))
    : abiertas.some((a) => a.reactivo_id === r.id);
  return { modulo: m, reactivos, intentos, abiertas, resuelta };
}

/** Estado para retomar la evaluación: qué preguntas ya resolvió, qué opciones falló y la explicación de las acertadas. */
async function estado_evaluacion({ p_modulo }, u) {
  uuid(p_modulo, "Módulo");
  const ev = await cargarEvaluacion(pool, u, p_modulo);
  return {
    cuestionario_id: ev.modulo.evaluacion_id,
    estado: await estadoPaso(u, "modulo", p_modulo),
    reactivos: ev.reactivos.map((r) => {
      const mios = ev.intentos.filter((i) => i.reactivo_id === r.id);
      const ok = ev.resuelta(r);
      return {
        reactivo_id: r.id, resuelta: ok, intentos: mios.length,
        falladas: mios.filter((i) => !i.correcta).map((i) => i.opcion),
        // Sólo de las ya resueltas se revela la opción correcta y su explicación
        opcion: ok && r.tipo === "multiple" ? ((mios.find((i) => i.correcta) ?? mios.at(-1))?.opcion ?? null) : null,
        mensaje: ok && r.tipo === "multiple" ? r.msg_acierto ?? null : null,
        texto: ev.abiertas.find((a) => a.reactivo_id === r.id)?.texto ?? null,
      };
    }),
  };
}

async function responder_reactivo({ p_modulo, p_reactivo, p_valor }, u) {
  uuid(p_modulo, "Módulo"); uuid(p_reactivo, "Pregunta");
  if (u.estado === "Suspendido") throw new ErrorNegocio("Acceso restringido", 403);

  return transaccion(async (con) => {
    await con.query("SELECT id FROM perfiles WHERE id = ? FOR UPDATE", [u.id]);   // un intento a la vez por persona
    const estado = await estadoPaso(u, "modulo", p_modulo, con);
    if (estado === "hecho") throw new ErrorNegocio("Ya completaste este módulo", 409);
    if (estado !== "siguiente") throw new ErrorNegocio("Primero termina el paso anterior de tu ruta", 403);

    const ev = await cargarEvaluacion(con, u, p_modulo);
    const k = ev.reactivos.findIndex((r) => r.id === p_reactivo);
    if (k < 0) throw new ErrorNegocio("La pregunta no corresponde a este módulo");
    const r = ev.reactivos[k];
    if (ev.reactivos.slice(0, k).some((x) => !ev.resuelta(x))) throw new ErrorNegocio("Primero responde correctamente la pregunta anterior");
    const base = [u.id, r.id, ev.modulo.evaluacion_id, p_modulo, u.empresa_id, u.area_id];

    let resultado;
    if (r.tipo === "multiple") {
      const opciones = parsear(r.opciones) ?? [];
      if (!Number.isInteger(p_valor) || p_valor < 0 || p_valor >= opciones.length) throw new ErrorNegocio("Opción no válida");
      const mios = ev.intentos.filter((i) => i.reactivo_id === r.id);
      if (ev.resuelta(r)) {   // ya acertada (doble clic o recarga): no cuenta otro intento
        resultado = { correcta: true, intento: mios.length, mensaje: r.msg_acierto ?? null };
      } else {
        const correcta = r.correcta == null || p_valor === r.correcta;
        const intento = mios.length + 1;
        await con.query(
          `INSERT INTO intentos_reactivo (id, perfil_id, reactivo_id, cuestionario_id, modulo_id, empresa_id, area_id, intento, opcion, correcta)
           VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...base, intento, p_valor, correcta ? 1 : 0]);
        const porOpcion = parsear(r.msg_opciones)?.[p_valor] || null;
        resultado = { correcta, intento, mensaje: correcta ? (r.msg_acierto ?? porOpcion) : (porOpcion ?? r.msg_error ?? null) };
        ev.intentos.push({ reactivo_id: r.id, intento, opcion: p_valor, correcta: correcta ? 1 : 0 });
      }
    } else {
      let texto;
      if (r.tipo === "likert") {
        if (![1, 2, 3, 4, 5].includes(p_valor)) throw new ErrorNegocio("Valor fuera de escala");
        texto = String(p_valor);
      } else {
        texto = String(p_valor ?? "").trim();
        if (!texto) throw new ErrorNegocio("Escribe tu respuesta");
        if (texto.length > 5000) throw new ErrorNegocio("La respuesta es demasiado larga (máximo 5000 caracteres)");
      }
      // Se puede corregir mientras no esté calificada
      await con.query(
        `INSERT INTO respuestas_abiertas (id, perfil_id, reactivo_id, cuestionario_id, modulo_id, empresa_id, area_id, texto)
         VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE texto = IF(calificacion IS NULL, VALUES(texto), texto)`, [...base, texto]);
      ev.abiertas.push({ reactivo_id: r.id, texto });
      resultado = { correcta: null, intento: null, mensaje: null };
    }

    // ¿Era la última pendiente? Se cierra la evaluación y el módulo queda completado.
    const completado = ev.reactivos.every((x) => ev.resuelta(x));
    if (completado) {
      const valores = Object.fromEntries(ev.reactivos.map((x) => {
        if (x.tipo !== "multiple") { const t = ev.abiertas.find((a) => a.reactivo_id === x.id)?.texto ?? ""; return [x.id, x.tipo === "likert" ? Number(t) : t]; }
        const i = ev.intentos.filter((y) => y.reactivo_id === x.id);
        return [x.id, (i.find((y) => y.correcta) ?? i.at(-1)).opcion];
      }));
      await con.query(
        `INSERT INTO respuestas (id, perfil_id, cuestionario_id, valores, empresa_id, area_id)
         VALUES (UUID(), ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE valores = VALUES(valores), created_at = NOW(3)`,
        [u.id, ev.modulo.evaluacion_id, JSON.stringify(valores), u.empresa_id, u.area_id]);
      await con.query("DELETE FROM borradores WHERE perfil_id = ? AND cuestionario_id = ?", [u.id, ev.modulo.evaluacion_id]);
      await con.query("INSERT IGNORE INTO avance (perfil_id, modulo_id) VALUES (?, ?)", [u.id, p_modulo]);
    }
    return { ...resultado, completado };
  });
}

// Resumen de una evaluación de módulo, sólo después de terminarla
async function resultado_evaluacion({ p_cuestionario }, u) {
  uuid(p_cuestionario, "Cuestionario");
  const [filas] = await pool.query(
    `SELECT r.id AS reactivo_id, r.orden, r.tipo, r.texto, r.opciones, r.correcta, r.msg_acierto, x.valores,
            (SELECT COUNT(*) FROM intentos_reactivo i WHERE i.perfil_id = x.perfil_id AND i.reactivo_id = r.id) AS intentos,
            a.calificacion, a.comentario
       FROM reactivos r JOIN respuestas x ON x.cuestionario_id = r.cuestionario_id AND x.perfil_id = ?
       LEFT JOIN respuestas_abiertas a ON a.perfil_id = x.perfil_id AND a.reactivo_id = r.id
      WHERE r.cuestionario_id = ? ORDER BY r.orden`, [u.id, p_cuestionario]);
  return filas.map(({ valores, ...f }) => ({ ...f, intentos: Number(f.intentos), mi_respuesta: parsear(valores)?.[f.reactivo_id] ?? null }));
}

// ---------- Calificación de respuestas abiertas (superadmin y consultor de la empresa) ----------
async function abiertas_empresa({ p_empresa, p_pendientes = true }, u) {
  uuid(p_empresa, "Empresa");
  if (!(await esAnalistaDe(u, p_empresa))) throw new ErrorNegocio("Sin acceso a esta empresa", 403);
  const [filas] = await pool.query(
    `SELECT a.id, a.texto, a.calificacion, a.comentario, a.created_at, a.calificado_at,
            p.nombre, p.apellido, ar.nombre AS area, r.texto AS pregunta, m.titulo AS modulo, m.orden AS modulo_orden, pr.nombre AS programa
       FROM respuestas_abiertas a
       JOIN reactivos r ON r.id = a.reactivo_id AND r.tipo = 'abierta'
       JOIN perfiles p ON p.id = a.perfil_id
       LEFT JOIN areas ar ON ar.id = a.area_id
       LEFT JOIN modulos m ON m.id = a.modulo_id
       LEFT JOIN programas pr ON pr.id = m.programa_id
      WHERE a.empresa_id = ? ${p_pendientes ? "AND a.calificacion IS NULL" : ""}
      ORDER BY a.calificacion IS NOT NULL, a.created_at
      LIMIT 500`, [p_empresa]);
  return filas;
}

async function calificar_abierta({ p_id, p_calificacion = null, p_comentario = null }, u) {
  uuid(p_id, "Respuesta");
  if (!["aprobada", "no_aprobada", null].includes(p_calificacion)) throw new ErrorNegocio("Calificación no válida");
  const [[a]] = await pool.query("SELECT empresa_id FROM respuestas_abiertas WHERE id = ?", [p_id]);
  if (!a || !a.empresa_id || !(await esAnalistaDe(u, a.empresa_id))) throw new ErrorNegocio("Sin acceso a esta respuesta", 403);
  const comentario = p_comentario == null ? null : String(p_comentario).trim().slice(0, 2000) || null;
  await pool.query(
    "UPDATE respuestas_abiertas SET calificacion = ?, comentario = ?, calificado_por = ?, calificado_at = ? WHERE id = ?",
    [p_calificacion, comentario, p_calificacion ? u.id : null, p_calificacion ? new Date() : null, p_id]);
  return null;
}

// ---------- Staff ----------
async function reactivos_completos({ p_cuestionario }, u) {
  if (!puedeEditarContenido(u)) throw new ErrorNegocio("Sin acceso", 403);
  uuid(p_cuestionario, "Cuestionario");
  const [f] = await pool.query("SELECT * FROM reactivos WHERE cuestionario_id = ? ORDER BY orden", [p_cuestionario]);
  return f;
}

async function registrar({ p_accion }, u) {
  if (!esStaff(u)) return null;
  await pool.query("INSERT INTO bitacora (perfil_id, accion) VALUES (?, ?)", [u.id, String(p_accion ?? "").slice(0, 500)]);
  return null;
}

// Aplica un curso adquirido a un área con los módulos elegidos y su liberación.
// Sin módulos, el curso deja de aplicarse a esa área. El avance de los colaboradores no se borra.
async function asignar_programa_area({ p_empresa, p_programa, p_area, p_modulos, p_liberado = false }, u) {
  uuid(p_empresa, "Empresa"); uuid(p_programa, "Programa"); uuid(p_area, "Área");
  if (!Array.isArray(p_modulos) || p_modulos.length > 500) throw new ErrorNegocio("Módulos no válidos");
  const modulos = [...new Set(p_modulos.map((m) => uuid(m, "Módulo")))];
  if (!(await esAnalistaDe(u, p_empresa))) throw new ErrorNegocio("Sin acceso a esta empresa", 403);

  return transaccion(async (con) => {
    const [ep] = await con.query("SELECT 1 FROM empresa_programas WHERE empresa_id = ? AND programa_id = ?", [p_empresa, p_programa]);
    if (!ep.length) throw new ErrorNegocio("La empresa no ha adquirido este curso");
    const [ar] = await con.query("SELECT 1 FROM areas WHERE id = ? AND empresa_id = ?", [p_area, p_empresa]);
    if (!ar.length) throw new ErrorNegocio("El área no pertenece a la empresa");
    const clave = [p_empresa, p_programa, p_area];
    if (!modulos.length) {
      await con.query("DELETE FROM empresa_programa_areas WHERE empresa_id = ? AND programa_id = ? AND area_id = ?", clave);
      return null;
    }
    const marcas = modulos.map(() => "?").join(",");
    const [delCurso] = await con.query(`SELECT id FROM modulos WHERE programa_id = ? AND id IN (${marcas})`, [p_programa, ...modulos]);
    if (delCurso.length !== modulos.length) throw new ErrorNegocio("Hay módulos que no pertenecen a este curso");

    await con.query(
      `INSERT INTO empresa_programa_areas (empresa_id, programa_id, area_id, liberado) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE liberado = VALUES(liberado)`, [...clave, p_liberado ? 1 : 0]);
    await con.query(`DELETE FROM empresa_programa_modulos WHERE empresa_id = ? AND programa_id = ? AND area_id = ? AND modulo_id NOT IN (${marcas})`,
      [...clave, ...modulos]);
    await con.query(`INSERT IGNORE INTO empresa_programa_modulos (empresa_id, programa_id, area_id, modulo_id) VALUES ${modulos.map(() => "(?, ?, ?, ?)").join(", ")}`,
      modulos.flatMap((m) => [...clave, m]));
    return null;
  });
}

async function datosDiagnostico(empresaId) {
  const [diagF] = await pool.query("SELECT cuestionario_id FROM empresa_diagnostico WHERE empresa_id = ?", [empresaId]);
  return diagF.map((d) => d.cuestionario_id);
}

async function resultados_empresa({ p_empresa, p_area = null }, u) {
  uuid(p_empresa, "Empresa"); uuidOpc(p_area, "Área");
  if (!(await esAnalistaDe(u, p_empresa))) throw new ErrorNegocio("Sin acceso a resultados de esta empresa", 403);
  const diag = await datosDiagnostico(p_empresa);

  const [colaboradores] = await pool.query(
    `SELECT id, area_id FROM perfiles WHERE empresa_id = ? AND rol = 'colaborador' ${p_area ? "AND area_id = ?" : ""}`,
    p_area ? [p_empresa, p_area] : [p_empresa]);
  const [areas] = await pool.query(
    `SELECT id, nombre FROM areas WHERE empresa_id = ? ${p_area ? "AND id = ?" : ""}`, p_area ? [p_empresa, p_area] : [p_empresa]);
  const respuestas = diag.length
    ? (await pool.query(`SELECT perfil_id, cuestionario_id, valores FROM respuestas WHERE cuestionario_id IN (${diag.map(() => "?").join(",")})
                         AND perfil_id IN (SELECT id FROM perfiles WHERE empresa_id = ?)`, [...diag, p_empresa]))[0]
    : [];
  const reactivos = diag.length
    ? (await pool.query(`SELECT id, cuestionario_id, tipo, dimension FROM reactivos WHERE cuestionario_id IN (${diag.map(() => "?").join(",")})`, diag))[0]
    : [];
  return calcularResultados({ diag, colaboradores, areas, respuestas, reactivos });
}

async function comentarios_empresa({ p_empresa }, u) {
  uuid(p_empresa, "Empresa");
  if (!(await esAnalistaDe(u, p_empresa))) throw new ErrorNegocio("Sin acceso a resultados de esta empresa", 403);
  const diag = await datosDiagnostico(p_empresa);
  if (!diag.length) return [];
  const marcas = diag.map(() => "?").join(",");
  const [respuestas] = await pool.query(
    `SELECT perfil_id, cuestionario_id, area_id, valores FROM respuestas WHERE empresa_id = ? AND cuestionario_id IN (${marcas})`, [p_empresa, ...diag]);
  const [reactivos] = await pool.query(`SELECT id, cuestionario_id, tipo, texto FROM reactivos WHERE tipo = 'abierta' AND cuestionario_id IN (${marcas})`, diag);
  const [areas] = await pool.query("SELECT id, nombre FROM areas WHERE empresa_id = ?", [p_empresa]);
  return calcularComentarios({ diag, respuestas, reactivos, areas });
}

const umbral_confidencialidad = async () => UMBRAL_CONFIDENCIALIDAD;

const FUNCIONES = {
  aceptar_aviso, enviar_respuestas, completar_modulo, resultado_evaluacion, estado_evaluacion, responder_reactivo,
  abiertas_empresa, calificar_abierta,
  reactivos_completos, registrar, asignar_programa_area, resultados_empresa, comentarios_empresa, umbral_confidencialidad,
};
const PUBLICAS = { empresa_por_codigo };

/** POST /api/rpc/:fn — `req.u` existe sólo si la función exige sesión (ver index.mjs). */
export async function manejarRpc(req, res) {
  const nombre = req.params.fn;
  const fn = Object.prototype.hasOwnProperty.call(PUBLICAS, nombre) ? PUBLICAS[nombre]
           : Object.prototype.hasOwnProperty.call(FUNCIONES, nombre) ? FUNCIONES[nombre] : null;
  if (!fn) return res.status(404).json({ data: null, error: { message: "Función no encontrada." } });
  try {
    const data = await fn(req.body?.args ?? {}, req.u);
    res.json({ data, error: null });
  } catch (e) {
    const { estado, mensaje } = mensajeDeError(e);
    res.status(estado).json({ data: null, error: { message: mensaje } });
  }
}
export const esPublica = (nombre) => Object.prototype.hasOwnProperty.call(PUBLICAS, nombre);
