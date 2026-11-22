// Cursos que adquiere una empresa: a qué áreas se aplica cada uno, con qué módulos y cuándo se libera a cada área.
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Area, Empresa, EmpresaPrograma, Modulo, Programa, ProgramaArea, ProgramaModulo } from "../lib/tipos";

const pill = (t: string, k = "") => <span className={`pill ${k}`}>{t}</span>;
const registrar = (accion: string) => api.rpc("registrar", { p_accion: accion });

export interface DatosCursos {
  adquiridos: EmpresaPrograma[];
  asignadas: ProgramaArea[];
  elegidos: ProgramaModulo[];
  /** Módulos de los cursos adquiridos */
  modulos: Modulo[];
}

/** Carga lo que la empresa tiene asignado (para la ficha de empresa). */
export async function cargarCursos(empresaId: string): Promise<DatosCursos> {
  const [ep, pa, pm] = await Promise.all([
    api.from("empresa_programas").select("*").eq("empresa_id", empresaId).order("created_at"),
    api.from("empresa_programa_areas").select("*").eq("empresa_id", empresaId),
    api.from("empresa_programa_modulos").select("*").eq("empresa_id", empresaId),
  ]);
  const adquiridos = (ep.data as EmpresaPrograma[]) ?? [];
  const ids = adquiridos.map((x) => x.programa_id);
  const md = ids.length ? await api.from("modulos").select("*").in("programa_id", ids).order("orden") : { data: [] };
  return { adquiridos, asignadas: (pa.data as ProgramaArea[]) ?? [], elegidos: (pm.data as ProgramaModulo[]) ?? [], modulos: (md.data as Modulo[]) ?? [] };
}

interface Props {
  empresa: Empresa;
  areas: (Area & { n: number })[];
  sinArea: number;
  programas: Programa[];
  datos: DatosCursos;
  recargar: () => Promise<void>;
  aviso: (error: unknown, ok: string) => void;
}

export function CursosEmpresa({ empresa, areas, sinArea, programas, datos: inicial, recargar, aviso }: Props) {
  const [nuevo, setNuevo] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  // Copia local: las casillas cambian al instante y se guardan en segundo plano, sin recargar toda la ficha.
  const [datos, setDatos] = useState(inicial);
  const [estado, setEstado] = useState<"" | "guardando" | "guardado" | "error">("");
  const cola = useRef<Promise<unknown>>(Promise.resolve());
  const pendientes = useRef(0);
  useEffect(() => { if (!pendientes.current) setDatos(inicial); }, [inicial]);
  const adquiridos = datos.adquiridos.map((x) => programas.find((p) => p.id === x.programa_id)).filter(Boolean) as Programa[];
  const disponibles = programas.filter((p) => !adquiridos.some((a) => a.id === p.id));

  async function ocupado(fn: () => Promise<unknown>) {
    setTrabajando(true);
    try { await fn(); } finally { setTrabajando(false); await recargar(); }
  }
  /** Aplica el cambio en pantalla y lo guarda en orden (sin módulos, el curso deja de aplicarse al área). */
  function guardar(programaId: string, areaId: string, modulos: string[], liberado: boolean, alTerminar?: () => Promise<unknown>) {
    setDatos((d) => ({
      ...d,
      elegidos: [...d.elegidos.filter((x) => !(x.programa_id === programaId && x.area_id === areaId)),
        ...modulos.map((modulo_id) => ({ empresa_id: empresa.id, programa_id: programaId, area_id: areaId, modulo_id }) as ProgramaModulo)],
      asignadas: [...d.asignadas.filter((x) => !(x.programa_id === programaId && x.area_id === areaId)),
        ...(modulos.length ? [{ empresa_id: empresa.id, programa_id: programaId, area_id: areaId, liberado } as ProgramaArea] : [])],
    }));
    pendientes.current++; setEstado("guardando");
    cola.current = cola.current.then(async () => {
      let error: unknown = null;
      try {
        ({ error } = await api.rpc("asignar_programa_area", { p_empresa: empresa.id, p_programa: programaId, p_area: areaId, p_modulos: modulos, p_liberado: liberado }));
        if (!error && alTerminar) await alTerminar();
      } catch (x) { error = x; }
      if (error) aviso(error, "");
      if (--pendientes.current === 0) {
        setEstado(error ? "error" : "guardado");
        setDatos(await cargarCursos(empresa.id)); // confirma con lo que quedó en la base
      } else if (error) setEstado("error");
    });
  }
  const adquirir = () => ocupado(async () => {
    const p = programas.find((x) => x.id === nuevo);
    if (!p) return;
    const { error } = await api.from("empresa_programas").insert({ empresa_id: empresa.id, programa_id: p.id });
    aviso(error, `«${p.nombre}» agregado. Elige las áreas y los módulos que aplican.`);
    if (!error) { await registrar(`Agregó el curso «${p.nombre}» a ${empresa.nombre}`); setNuevo(""); }
  });
  const retirar = (p: Programa) => ocupado(async () => {
    if (!window.confirm(`¿Retirar «${p.nombre}» de ${empresa.nombre}? Se quita de todas sus áreas. El avance de los colaboradores se conserva.`)) return;
    const { error } = await api.from("empresa_programas").delete().eq("empresa_id", empresa.id).eq("programa_id", p.id);
    aviso(error, "Curso retirado");
    if (!error) await registrar(`Retiró el curso «${p.nombre}» de ${empresa.nombre}`);
  });
  return (
    <div className="card form">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Cursos de la empresa{estado && <span className="muted" style={{ fontSize: 12, fontWeight: 500, marginLeft: 10 }} aria-live="polite">
          {estado === "guardando" ? "Guardando…" : estado === "guardado" ? "Cambios guardados" : "No se guardó el último cambio"}</span>}</h2>
        <div className="row">
          <select className="in" style={{ width: "auto" }} value={nuevo} onChange={(x) => setNuevo(x.target.value)} aria-label="Curso por agregar">
            <option value="">Agregar curso…</option>{disponibles.map((p) => <option key={p.id} value={p.id}>{p.nombre} ({p.estado})</option>)}</select>
          <button className="btn sm pri" disabled={!nuevo || trabajando} onClick={adquirir}>Agregar</button>
        </div>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Cada curso se aplica por área: marca los módulos que lleva cada área y libéralo cuando esté lista. Un área sin módulos no lleva el curso.</p>
      {sinArea > 0 && <div className="note">{sinArea} colaborador(es) sin área asignada: no verán ningún curso hasta que se les asigne un área.</div>}
      {!adquiridos.length && <p className="muted">La empresa aún no tiene cursos.</p>}
      {adquiridos.map((p) => (
        <Curso key={p.id} programa={p} areas={areas} datos={datos} trabajando={trabajando}
          guardar={(areaId, mods, lib) => guardar(p.id, areaId, mods, lib)}
          liberar={(area, mods, lib) => guardar(p.id, area.id, mods, lib,
            () => registrar(`${lib ? "Liberó" : "Retiró"} «${p.nombre}» para ${area.nombre} (${empresa.nombre})`))}
          retirar={() => retirar(p)} />
      ))}
    </div>
  );
}

interface CursoProps {
  programa: Programa;
  areas: (Area & { n: number })[];
  datos: DatosCursos;
  trabajando: boolean;
  guardar: (areaId: string, modulos: string[], liberado: boolean) => void;
  liberar: (area: Area, modulos: string[], liberado: boolean) => void;
  retirar: () => void;
}

function Curso({ programa, areas, datos, trabajando, guardar, liberar, retirar }: CursoProps) {
  const mods = datos.modulos.filter((m) => m.programa_id === programa.id);
  const elegidos = (areaId: string) => new Set(datos.elegidos.filter((x) => x.programa_id === programa.id && x.area_id === areaId).map((x) => x.modulo_id));
  const liberada = (areaId: string) => !!datos.asignadas.find((x) => x.programa_id === programa.id && x.area_id === areaId)?.liberado;
  const enOrden = (s: Set<string>) => mods.filter((m) => s.has(m.id)).map((m) => m.id);
  const conCurso = areas.filter((a) => elegidos(a.id).size > 0);

  function marcar(areaId: string, moduloId: string, on: boolean) {
    const s = elegidos(areaId);
    if (on) s.add(moduloId); else s.delete(moduloId);
    guardar(areaId, enOrden(s), s.size > 0 && liberada(areaId));
  }
  const todos = (areaId: string, on: boolean) => guardar(areaId, on ? mods.map((m) => m.id) : [], on && liberada(areaId));

  return (
    <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div><b style={{ fontSize: 16 }}>{programa.nombre}</b> {programa.estado !== "Publicado" && pill(programa.estado, "warn")}
          <div className="muted" style={{ fontSize: 13 }}>{mods.length} módulos · se aplica a {conCurso.length} de {areas.length} áreas · liberado en {conCurso.filter((a) => liberada(a.id)).length}</div></div>
        <button className="btn sm danger" disabled={trabajando} onClick={retirar}>Retirar curso</button>
      </div>
      {!areas.length ? <p className="muted">Agrega áreas a la empresa para asignar el curso.</p> : (
        <div className="tbl-wrap" style={{ marginTop: 10 }}><table>
          <thead>
            <tr><th>Módulo</th>{areas.map((a) => <th key={a.id} style={{ textAlign: "center", minWidth: 96 }}>{a.nombre}<div className="muted" style={{ fontWeight: 500, fontSize: 11 }}>{a.n} colab.</div></th>)}</tr>
            <tr><th className="muted" style={{ fontWeight: 500 }}>Todos los módulos</th>{areas.map((a) => { const n = elegidos(a.id).size; return (
              <th key={a.id} style={{ textAlign: "center" }}><input type="checkbox" disabled={!mods.length} checked={n > 0 && n === mods.length}
                aria-label={`Todos los módulos para ${a.nombre}`} onChange={(x) => todos(a.id, x.target.checked)} /></th>); })}</tr>
          </thead>
          <tbody>
            {mods.map((m) => <tr key={m.id}>
              <td><b className="num">{m.orden}</b> · {m.titulo}{m.duracion_min ? <span className="muted" style={{ fontSize: 12 }}> · {m.duracion_min} min</span> : null}</td>
              {areas.map((a) => <td key={a.id} style={{ textAlign: "center" }}><input type="checkbox" checked={elegidos(a.id).has(m.id)}
                aria-label={`Módulo ${m.orden} para ${a.nombre}`} onChange={(x) => marcar(a.id, m.id, x.target.checked)} /></td>)}
            </tr>)}
          </tbody>
          <tfoot>
            <tr><td><b>Liberado</b><div className="muted" style={{ fontSize: 12 }}>El área ve el curso en su ruta</div></td>
              {areas.map((a) => { const s = elegidos(a.id), on = liberada(a.id); return (
                <td key={a.id} style={{ textAlign: "center" }}>
                  <label className="toggle" style={{ cursor: s.size ? "pointer" : "not-allowed", opacity: s.size ? 1 : 0.5 }}>
                    <input type="checkbox" disabled={!s.size} checked={on} aria-label={`Liberar para ${a.nombre}`}
                      onChange={(x) => liberar(a, enOrden(s), x.target.checked)} /><span /></label>
                  <div className="muted num" style={{ fontSize: 11 }}>{s.size}/{mods.length} · {mods.filter((m) => s.has(m.id)).reduce((t, m) => t + (m.duracion_min ?? 0), 0)} min</div>
                </td>); })}</tr>
          </tfoot>
        </table></div>
      )}
    </div>
  );
}
