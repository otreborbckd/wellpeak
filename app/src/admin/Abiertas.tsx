// Respuestas abiertas de las evaluaciones de módulo: las califica el superadmin o el consultor de la empresa.
import { useCallback, useEffect, useState } from "react";
import { api, mensajeError } from "../lib/api";
import type { Empresa } from "../lib/tipos";
import { Aviso, Encabezado } from "./Consola";

interface Abierta {
  id: string; texto: string; calificacion: "aprobada" | "no_aprobada" | null; comentario: string | null;
  created_at: string; calificado_at: string | null; nombre: string; apellido: string | null; area: string | null;
  pregunta: string; modulo: string | null; modulo_orden: number | null; programa: string | null;
}

const fecha = (s: string | null) => (s ? new Date(s).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "");

export function Abiertas() {
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresa, setEmpresa] = useState("");
  const [pendientes, setPendientes] = useState(true);
  const [lista, setLista] = useState<Abierta[] | null>(null);
  const [msg, setMsg] = useState<{ t: string; k?: "error" } | null>(null);

  useEffect(() => {
    api.from("empresas").select("*").order("nombre").then(({ data }) => {
      const l = (data as Empresa[]) ?? [];
      setEmpresas(l); if (l[0]) setEmpresa((e) => e || l[0].id);
    });
  }, []);
  const cargar = useCallback(async () => {
    if (!empresa) return;
    const { data, error } = await api.rpc("abiertas_empresa", { p_empresa: empresa, p_pendientes: pendientes });
    if (error) setMsg({ t: mensajeError(error), k: "error" });
    setLista((data as Abierta[]) ?? []);
  }, [empresa, pendientes]);
  useEffect(() => { setLista(null); cargar(); }, [cargar]);

  async function calificar(a: Abierta, calificacion: Abierta["calificacion"], comentario: string) {
    const { error } = await api.rpc("calificar_abierta", { p_id: a.id, p_calificacion: calificacion, p_comentario: comentario || null });
    setMsg(error ? { t: mensajeError(error), k: "error" } : { t: calificacion ? "Calificación guardada" : "Calificación retirada" });
    if (!error) await cargar();
  }

  return <>
    <Encabezado titulo="Respuestas abiertas" desc="Preguntas abiertas de las evaluaciones de módulo. El colaborador avanza al responder; aquí se revisan y califican.">
      <select className="in" style={{ width: "auto" }} value={empresa} onChange={(x) => setEmpresa(x.target.value)} aria-label="Empresa">
        {empresas.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select>
      <select className="in" style={{ width: "auto" }} value={pendientes ? "p" : "t"} onChange={(x) => setPendientes(x.target.value === "p")} aria-label="Mostrar">
        <option value="p">Pendientes</option><option value="t">Todas</option></select>
    </Encabezado>
    {msg && <Aviso tipo={msg.k}>{msg.t}</Aviso>}
    {!empresas.length ? <p className="muted">No tienes empresas asignadas.</p>
      : lista === null ? <p className="muted">Cargando…</p>
      : !lista.length ? <p className="note">{pendientes ? "No hay respuestas pendientes de calificar." : "Aún no hay respuestas abiertas."}</p>
      : <div className="form">{lista.map((a) => <Tarjeta key={a.id} a={a} calificar={calificar} />)}</div>}
  </>;
}

function Tarjeta({ a, calificar }: { a: Abierta; calificar: (a: Abierta, c: Abierta["calificacion"], comentario: string) => Promise<void> }) {
  const [comentario, setComentario] = useState(a.comentario ?? "");
  const [ocupado, setOcupado] = useState(false);
  const accion = async (c: Abierta["calificacion"]) => { setOcupado(true); try { await calificar(a, c, comentario); } finally { setOcupado(false); } };
  return (
    <div className="card form">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div><b>{a.nombre} {a.apellido ?? ""}</b> <span className="muted" style={{ fontSize: 13 }}>· {a.area ?? "Sin área"} · {fecha(a.created_at)}</span>
          <div className="muted" style={{ fontSize: 12 }}>{a.programa ?? ""}{a.modulo ? ` · Módulo ${a.modulo_orden} · ${a.modulo}` : ""}</div></div>
        {a.calificacion && <span className={`pill ${a.calificacion === "aprobada" ? "good" : "crit"}`}>{a.calificacion === "aprobada" ? "Aprobada" : "No aprobada"} · {fecha(a.calificado_at)}</span>}
      </div>
      <div><div className="muted" style={{ fontSize: 13 }}>{a.pregunta}</div>
        <p style={{ margin: "6px 0 0", whiteSpace: "pre-line", lineHeight: 1.5 }}>{a.texto}</p></div>
      <label className="f">Comentario <small>Opcional; el colaborador lo ve en el resultado del módulo</small>
        <textarea className="in" rows={2} maxLength={2000} value={comentario} onChange={(x) => setComentario(x.target.value)} /></label>
      <div className="row">
        <button className="btn sm pri" disabled={ocupado} onClick={() => accion("aprobada")}>Aprobar</button>
        <button className="btn sm danger" disabled={ocupado} onClick={() => accion("no_aprobada")}>No aprobar</button>
        {a.calificacion && <button className="btn sm" disabled={ocupado} onClick={() => accion(null)}>Quitar calificación</button>}
      </div>
    </div>
  );
}
