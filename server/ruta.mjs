// PULSE · ruta del colaborador en el servidor. Es la misma que arma la app (app/src/lib/ruta.tsx › construirRuta):
// diagnóstico de clima → por cada curso liberado para su área (en el orden en que la empresa lo adquirió):
// punto de partida y sus módulos en orden, con los eventos que van después de cada módulo.
// Sólo se puede trabajar en un paso ya hecho o en el primero pendiente: así nadie se salta módulos llamando a la API.
import { pool } from "./db.mjs";
import { miEmpresa } from "./permisos.mjs";

/** Pasos de la ruta, en orden: { tipo: "cuestionario" | "modulo", id, hecho } */
export async function rutaColaborador(u, db = pool) {
  const empresa = miEmpresa(u);
  if (!empresa) return [];
  const [diag] = await db.query("SELECT cuestionario_id FROM empresa_diagnostico WHERE empresa_id = ? ORDER BY orden", [empresa]);
  const [mods] = u.area_id ? await db.query(
    `SELECT m.id, m.programa_id, p.base_cuestionario_id
       FROM empresa_programa_modulos x
       JOIN empresa_programa_areas a ON a.empresa_id = x.empresa_id AND a.programa_id = x.programa_id AND a.area_id = x.area_id AND a.liberado = 1
       JOIN empresa_programas ep ON ep.empresa_id = x.empresa_id AND ep.programa_id = x.programa_id
       JOIN modulos m ON m.id = x.modulo_id
       JOIN programas p ON p.id = m.programa_id
      WHERE x.empresa_id = ? AND x.area_id = ?
      ORDER BY ep.created_at, m.programa_id, m.orden`, [empresa, u.area_id]) : [[]];
  const [eventos] = await db.query(
    "SELECT despues_de_modulo, cuestionario_id FROM eventos WHERE empresa_id = ? AND cuestionario_id IS NOT NULL AND despues_de_modulo IS NOT NULL ORDER BY fecha",
    [empresa]);
  const [resp] = await db.query("SELECT cuestionario_id FROM respuestas WHERE perfil_id = ?", [u.id]);
  const [av] = await db.query("SELECT modulo_id FROM avance WHERE perfil_id = ?", [u.id]);
  const respondidos = new Set(resp.map((r) => r.cuestionario_id));
  const completados = new Set(av.map((a) => a.modulo_id));

  const pasos = [];
  const cuestionario = (id) => pasos.push({ tipo: "cuestionario", id, hecho: respondidos.has(id) });
  diag.forEach((d) => cuestionario(d.cuestionario_id));
  for (const m of mods) {
    const base = m.base_cuestionario_id;
    if (base && !pasos.some((p) => p.tipo === "cuestionario" && p.id === base)) cuestionario(base);
    pasos.push({ tipo: "modulo", id: m.id, hecho: completados.has(m.id) });
    eventos.filter((e) => e.despues_de_modulo === m.id).forEach((e) => cuestionario(e.cuestionario_id));
  }
  return pasos;
}

/**
 * Estado de un paso para el colaborador: "hecho", "siguiente", "bloqueado" o null si no está en su ruta.
 * Los avances registrados antes de esta regla se conservan: un paso hecho sigue hecho aunque haya pendientes antes.
 */
export async function estadoPaso(u, tipo, id, db = pool) {
  const pasos = await rutaColaborador(u, db);
  const k = pasos.findIndex((p) => p.tipo === tipo && p.id === id);
  if (k < 0) return null;
  if (pasos[k].hecho) return "hecho";
  return pasos.findIndex((p) => !p.hecho) === k ? "siguiente" : "bloqueado";
}
