import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, mensajeError, urlArchivo } from "../lib/api";
import { useSesion } from "../lib/sesion";
import { construirRuta, useColab } from "../lib/ruta";
import { AVISO_CONFIDENCIALIDAD, MENSAJE_ESCUCHAMOS_DEFAULT } from "../lib/textos";
import { TIPOS_CUESTIONARIO, type Cuestionario, type Modulo, type Reactivo, type Valores } from "../lib/tipos";
import { AppHead, ArchivoLink, Cargando, Icono, Pantalla } from "../ui/comun";
import { useIrAPaso } from "./Principal";

export function Aviso() {
  const { qid } = useParams();
  const { refrescar } = useSesion();
  const { datos } = useColab();
  const nav = useNavigate();
  async function aceptar() {
    await api.rpc("aceptar_aviso");
    await refrescar();
    nav(`/cuestionario/${qid}`, { replace: true });
  }
  return (
    <Pantalla head={<AppHead atras titulo="Antes de comenzar" empresa={datos?.empresa} />}>
      <div className="a-stack">
        <div><div className="a-eyebrow">Confidencialidad</div><h1 className="a-h1">Tu voz es anónima para tu empresa</h1></div>
        <div className="a-card" style={{ color: "var(--a-ink2)", fontSize: 15, lineHeight: 1.6 }}>{AVISO_CONFIDENCIALIDAD}</div>
        <div className="a-card a-stack" style={{ gap: 10, fontSize: 14 }}>
          <div className="step"><span className="ic">{Icono.candado}</span><span><b>Resultados agrupados</b><span>Áreas con menos de 5 respuestas no se reportan</span></span></div>
          <div className="step"><span className="ic">{Icono.evaluaciones}</span><span><b>Guardado automático</b><span>Puedes pausar y continuar después</span></span></div>
          <div className="step"><span className="ic">{Icono.ruta}</span><span><b>Con propósito</b><span>Tus respuestas definen tu ruta de aprendizaje</span></span></div>
        </div>
        <button className="a-btn" onClick={aceptar}>Entendido, comenzar</button>
      </div>
    </Pantalla>
  );
}

export function CuestionarioPantalla() {
  const { qid } = useParams();
  const [sp] = useSearchParams();
  const { datos } = useColab();
  const ruta = useMemo(() => (datos ? construirRuta(datos) : null), [datos]);
  if (!datos || !ruta || !qid) return <Cargando />;
  // Evaluación de módulo: pregunta por pregunta, reintentando hasta acertar
  const modulo = datos.modulos.find((m) => m.evaluacion_id === qid);
  if (modulo) return <EvaluacionModulo key={modulo.id} modulo={modulo} />;
  // Diagnóstico, punto de partida y eventos: respetan el orden de la ruta
  const evento = sp.get("evento");
  const paso = ruta.pasos.find((p) => p.cuestionarioId === qid && (!evento || p.eventoId === evento));
  if (paso?.estado === "bloqueado") return <PasoBloqueado />;
  return <CuestionarioGeneral />;
}

function PasoBloqueado({ texto = "Completa los pasos anteriores de tu ruta para continuar." }: { texto?: string }) {
  const { datos } = useColab();
  const nav = useNavigate();
  return (
    <Pantalla head={<AppHead atras titulo="Paso bloqueado" empresa={datos?.empresa} />}>
      <div className="a-stack"><div className="a-err">{texto}</div><button className="a-btn" onClick={() => nav("/")}>Ir al inicio</button></div>
    </Pantalla>
  );
}

function CuestionarioGeneral() {
  const { qid } = useParams();
  const [sp] = useSearchParams();
  const evento = sp.get("evento");
  const { perfil } = useSesion();
  const { datos, recargar } = useColab();
  const nav = useNavigate();
  const [q, setQ] = useState<Cuestionario | null>(null);
  const [rs, setRs] = useState<Reactivo[]>([]);
  const [idx, setIdx] = useState(0);
  const [val, setVal] = useState<Valores>({});
  const [err, setErr] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const guardarT = useRef<number>();

  useEffect(() => {
    if (!qid || !perfil) return;
    (async () => {
      const [c, r, b] = await Promise.all([
        api.from("cuestionarios").select("*").eq("id", qid).single(),
        api.from("reactivos").select("id,cuestionario_id,orden,tipo,texto,opciones,dimension").eq("cuestionario_id", qid).order("orden"),
        api.from("borradores").select("idx,valores").eq("perfil_id", perfil.id).eq("cuestionario_id", qid).maybeSingle(),
      ]);
      setQ(c.data as Cuestionario); setRs((r.data as Reactivo[]) ?? []);
      if (b.data) { setIdx(Math.min(b.data.idx, ((r.data ?? []).length || 1) - 1)); setVal(b.data.valores as Valores); }
    })();
  }, [qid, perfil]);

  // Guardado automático del borrador en cada respuesta
  function guardar(nIdx: number, nVal: Valores) {
    if (!perfil || !qid) return;
    window.clearTimeout(guardarT.current);
    guardarT.current = window.setTimeout(() => {
      api.from("borradores").upsert({ perfil_id: perfil.id, cuestionario_id: qid, idx: nIdx, valores: nVal, updated_at: new Date().toISOString() }).then(() => {});
    }, 400);
  }

  if (!q || !rs.length || !datos) return <Cargando />;
  if (q.tipo === "modulo") return <PasoBloqueado texto="Esta evaluación no está disponible para tu área." />;
  const r = rs[idx];
  const v = val[r.id];
  const n = rs.length;
  const contestada = r.tipo === "abierta" || v != null;

  function responder(x: number | string) { const nv = { ...val, [r.id]: x }; setVal(nv); guardar(idx, nv); }
  async function siguiente() {
    setErr(null);
    if (idx < n - 1) { setIdx(idx + 1); guardar(idx + 1, val); return; }
    setEnviando(true);
    const limpio = Object.fromEntries(Object.entries(val).filter(([, x]) => x !== ""));
    const { error } = await api.rpc("enviar_respuestas", { p_cuestionario: q!.id, p_valores: limpio, p_evento: evento });
    setEnviando(false);
    if (error) return setErr(mensajeError(error));
    await recargar();
    nav(`/resultado/${q!.id}`, { replace: true });
  }

  return (
    <Pantalla head={<AppHead atras titulo={q.nombre} empresa={datos.empresa} />}>
      <div>
        <div className="a-eyebrow" style={{ marginTop: 6 }}>{TIPOS_CUESTIONARIO[q.tipo]}</div>
        <div className="q-top"><span>Pregunta <b className="num">{idx + 1}</b> de <b className="num">{n}</b></span><span className="num">{Math.round((idx / n) * 100)}%</span></div>
        <div className="a-prog"><i style={{ width: `${Math.round((idx / n) * 100)}%` }} /></div>
        <p className="q-text">{r.texto}</p>
        {r.tipo === "likert" && <>
          <div className="likert" role="group" aria-label="Escala del 1 al 5">
            {[1, 2, 3, 4, 5].map((k) => <button key={k} aria-pressed={v === k} onClick={() => responder(k)}>{k}</button>)}
          </div>
          <div className="lk-lbl"><span>En desacuerdo</span><span>Muy de acuerdo</span></div>
        </>}
        {r.tipo === "multiple" && (
          <div className="a-stack" style={{ gap: 10 }}>
            {(r.opciones ?? []).map((o, k) => <button key={k} className="opt" aria-pressed={v === k} onClick={() => responder(k)}><i />{o}</button>)}
          </div>
        )}
        {r.tipo === "abierta" && (
          <textarea className="a-in" rows={5} style={{ minHeight: 140 }} placeholder="Escribe con libertad; tu respuesta es confidencial."
            value={(v as string) ?? ""} onChange={(e) => responder(e.target.value)} />
        )}
        {err && <div className="a-err" role="alert" style={{ marginTop: 16 }}>{err}</div>}
        <div style={{ display: "flex", gap: 10, marginTop: 26 }}>
          {idx > 0 && <button className="a-btn sec" style={{ width: "40%" }} onClick={() => { setIdx(idx - 1); guardar(idx - 1, val); }}>Anterior</button>}
          <button className="a-btn" disabled={!contestada || enviando} onClick={siguiente}>{enviando ? "Enviando…" : idx === n - 1 ? "Enviar respuestas" : "Continuar"}</button>
        </div>
        <p className="lock-note" style={{ marginTop: 14 }}>{Icono.candado}<span>{q.tipo === "clima" ? "Confidencial. " : ""}Tus respuestas se guardan en cada pregunta.</span></p>
      </div>
    </Pantalla>
  );
}

// ---------- Evaluación de módulo: pregunta por pregunta ----------
// Opción múltiple: si falla, se le indica y reintenta; al acertar ve la explicación y puede pasar a la siguiente.
// Cada intento lo registra el servidor (intentos_reactivo). Las abiertas se guardan para que las califique un administrador.
interface EstadoReactivo { reactivo_id: string; resuelta: boolean; intentos: number; falladas: number[]; opcion: number | null; mensaje: string | null; texto: string | null }
interface EstadoEvaluacion { cuestionario_id: string; estado: "hecho" | "siguiente" | "bloqueado" | null; reactivos: EstadoReactivo[] }
interface Calificado { correcta: boolean | null; intento: number | null; mensaje: string | null; completado: boolean }

function EvaluacionModulo({ modulo }: { modulo: Modulo }) {
  const { datos, recargar } = useColab();
  const nav = useNavigate();
  const qid = modulo.evaluacion_id!;
  const [rs, setRs] = useState<Reactivo[]>([]);
  const [est, setEst] = useState<Map<string, EstadoReactivo>>(new Map());
  const [estado, setEstado] = useState<EstadoEvaluacion["estado"]>(null);
  const [cargado, setCargado] = useState(false);
  const [idx, setIdx] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const [txt, setTxt] = useState("");
  const [fallo, setFallo] = useState<string | null | undefined>(undefined);   // mensaje del último intento fallido
  const [err, setErr] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [completado, setCompletado] = useState(false);

  function irA(k: number, lista = rs, mapa = est) {
    const e = lista[k] ? mapa.get(lista[k].id) : undefined;
    setIdx(k); setFallo(undefined); setErr(null);
    setSel(e?.resuelta ? e.opcion : null);
    setTxt(e?.texto ?? "");
  }

  useEffect(() => {
    (async () => {
      const [r, e] = await Promise.all([
        api.from("reactivos").select("id,cuestionario_id,orden,tipo,texto,opciones,dimension").eq("cuestionario_id", qid).order("orden"),
        api.rpc("estado_evaluacion", { p_modulo: modulo.id }),
      ]);
      if (e.error) { setErr(mensajeError(e.error)); setCargado(true); return; }
      const ev = e.data as EstadoEvaluacion;
      const lista = (r.data as Reactivo[]) ?? [];
      const mapa = new Map(ev.reactivos.map((x) => [x.reactivo_id, x]));
      setRs(lista); setEst(mapa); setEstado(ev.estado);
      const k = lista.findIndex((x) => !mapa.get(x.id)?.resuelta);
      irA(k < 0 ? Math.max(lista.length - 1, 0) : k, lista, mapa);
      setCargado(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qid, modulo.id]);

  if (!datos || !cargado) return <Cargando />;
  if (estado === "hecho") return <Navigate to={`/resultado/${qid}`} replace />;
  if (estado !== "siguiente") return <PasoBloqueado texto={err ?? "Termina el módulo anterior para abrir esta evaluación."} />;
  if (!rs.length) return <PasoBloqueado texto="Esta evaluación aún no tiene preguntas." />;

  const r = rs[idx];
  const e = est.get(r.id);
  const resuelta = !!e?.resuelta;
  const n = rs.length;
  const hechas = rs.filter((x) => est.get(x.id)?.resuelta).length;
  const ultima = idx === n - 1;

  async function comprobar() {
    const valor = r.tipo === "abierta" ? txt.trim() : sel;
    if (valor == null || valor === "") return;
    setEnviando(true); setErr(null);
    const { data, error } = await api.rpc("responder_reactivo", { p_modulo: modulo.id, p_reactivo: r.id, p_valor: valor });
    setEnviando(false);
    if (error) return setErr(mensajeError(error));
    const res = data as Calificado;
    const previo: EstadoReactivo = e ?? { reactivo_id: r.id, resuelta: false, intentos: 0, falladas: [], opcion: null, mensaje: null, texto: null };
    const fallida = res.correcta === false;
    const nuevo: EstadoReactivo = {
      ...previo,
      resuelta: !fallida,
      intentos: res.intento ?? previo.intentos,
      falladas: fallida ? [...previo.falladas, sel!] : previo.falladas,
      opcion: r.tipo === "multiple" && !fallida ? sel : previo.opcion,
      mensaje: r.tipo === "multiple" && !fallida ? res.mensaje : previo.mensaje,
      texto: r.tipo === "multiple" ? null : String(valor),
    };
    setEst(new Map(est).set(r.id, nuevo));
    if (fallida) { setFallo(res.mensaje); setSel(null); } else setFallo(undefined);
    if (res.completado) { setCompletado(true); await recargar(); }
  }
  function avanzar() {
    if (!ultima) return irA(idx + 1);
    if (completado || hechas === n) nav(`/resultado/${qid}`, { replace: true });
  }

  return (
    <Pantalla head={<AppHead atras titulo={`Módulo ${modulo.orden} · Evaluación`} empresa={datos.empresa} />}>
      <div>
        <div className="a-eyebrow" style={{ marginTop: 6 }}>{modulo.titulo}</div>
        <div className="q-top"><span>Pregunta <b className="num">{idx + 1}</b> de <b className="num">{n}</b></span><span className="num">{Math.round((hechas / n) * 100)}%</span></div>
        <div className="a-prog"><i style={{ width: `${Math.round((hechas / n) * 100)}%` }} /></div>
        <p className="q-text">{r.texto}</p>

        {r.tipo === "multiple" && (
          <div className="a-stack" style={{ gap: 10 }}>
            {(r.opciones ?? []).map((o, k) => {
              const mal = e?.falladas.includes(k), bien = resuelta && e?.opcion === k;
              return <button key={k} className={`opt${mal ? " mal" : ""}${bien ? " bien" : ""}`} aria-pressed={!resuelta && sel === k}
                disabled={resuelta || mal || enviando} onClick={() => { setSel(k); setFallo(undefined); }}>
                <i />{o}{mal && <span className="sr-only"> (incorrecta)</span>}{bien && <span className="sr-only"> (correcta)</span>}</button>;
            })}
          </div>
        )}
        {r.tipo === "likert" && <>
          <div className="likert" role="group" aria-label="Escala del 1 al 5">
            {[1, 2, 3, 4, 5].map((k) => <button key={k} aria-pressed={(resuelta ? Number(e?.texto) : sel) === k} disabled={resuelta} onClick={() => setSel(k)}>{k}</button>)}
          </div>
          <div className="lk-lbl"><span>En desacuerdo</span><span>Muy de acuerdo</span></div>
        </>}
        {r.tipo === "abierta" && (
          <textarea className="a-in" rows={5} style={{ minHeight: 140 }} placeholder="Escribe tu respuesta." maxLength={5000}
            value={txt} readOnly={resuelta} onChange={(x) => setTxt(x.target.value)} />
        )}

        <div aria-live="polite">
          {fallo !== undefined && (
            <div className="a-err" style={{ marginTop: 16 }}><b>Respuesta incorrecta.</b> {fallo ?? ""}
              <div style={{ marginTop: 6 }}>Elige otra opción e inténtalo de nuevo.</div></div>
          )}
          {resuelta && r.tipo === "multiple" && (
            <div className="a-ok" style={{ marginTop: 16 }}>{e?.mensaje || "¡Correcto!"}
              {e && e.intentos > 1 && <div style={{ marginTop: 6, opacity: 0.8 }}>Lo lograste en {e.intentos} intentos.</div>}</div>
          )}
          {resuelta && r.tipo === "abierta" && <div className="a-ok" style={{ marginTop: 16 }}>Tu respuesta se guardó. Un administrador la revisará.</div>}
        </div>
        {err && <div className="a-err" role="alert" style={{ marginTop: 16 }}>{err}</div>}

        <div style={{ display: "flex", gap: 10, marginTop: 26 }}>
          {idx > 0 && <button className="a-btn sec" style={{ width: "40%" }} onClick={() => irA(idx - 1)}>Anterior</button>}
          {!resuelta ? (
            <button className="a-btn" disabled={enviando || (r.tipo === "abierta" ? !txt.trim() : sel == null)} onClick={comprobar}>
              {enviando ? "Revisando…" : r.tipo === "multiple" ? "Comprobar" : "Guardar respuesta"}</button>
          ) : (
            <button className="a-btn" disabled={ultima && !(completado || hechas === n)} onClick={avanzar}>
              {ultima ? "Terminar módulo" : "Siguiente pregunta"}</button>
          )}
        </div>
        <p className="lock-note" style={{ marginTop: 14 }}>{Icono.candado}<span>Avanzas a la siguiente pregunta al responder correctamente. Tu progreso se guarda en cada pregunta.</span></p>
      </div>
    </Pantalla>
  );
}

interface Retro {
  reactivo_id: string; orden: number; tipo: string; texto: string; opciones: string[] | null; correcta: number | null;
  mi_respuesta: number | string | null; msg_acierto: string | null; intentos: number;
  calificacion: "aprobada" | "no_aprobada" | null; comentario: string | null;
}

export function Resultado() {
  const { qid } = useParams();
  const { datos } = useColab();
  const ir = useIrAPaso();
  const nav = useNavigate();
  const [retro, setRetro] = useState<Retro[] | null>(null);
  const q = qid ? datos?.cuestionarios.get(qid) : null;
  useEffect(() => {
    if (q?.tipo === "modulo") api.rpc("resultado_evaluacion", { p_cuestionario: q.id }).then(({ data }) => setRetro((data as Retro[]) ?? []));
  }, [q?.id, q?.tipo]);
  const ruta = useMemo(() => (datos ? construirRuta(datos) : null), [datos]);
  if (!datos || !q || !ruta) return <Cargando />;
  let cuerpo;
  if (q.tipo === "modulo") {
    const mc = (retro ?? []).filter((x) => x.tipo === "multiple" && x.correcta != null);
    // Con intentos registrados: nueva regla (se reintenta hasta acertar). Sin intentos: evaluación respondida antes del cambio.
    const nueva = mc.some((x) => x.intentos > 0);
    const primera = mc.filter((x) => (nueva ? x.intentos === 1 : x.mi_respuesta === x.correcta)).length;
    const abiertas = (retro ?? []).filter((x) => x.tipo === "abierta");
    cuerpo = <>
      <div className="a-card a-stack" style={{ textAlign: "center" }}><div className="a-eyebrow">Módulo completado</div>
        <div style={{ font: "500 44px var(--fm)", color: "var(--a-gold)" }}>{primera}/{mc.length}</div>
        <p className="a-sub">{nueva ? "respuestas acertadas al primer intento" : "respuestas correctas"}</p></div>
      <div className="a-stack" style={{ gap: 10 }}>{mc.map((x) => (
        <div key={x.reactivo_id} className="a-card" style={{ padding: 12, fontSize: 14 }}>
          <b>{nueva || x.mi_respuesta === x.correcta ? "✓ " : "✗ "}{x.texto}</b>
          <div className="a-sub" style={{ fontSize: 13, marginTop: 4 }}>Respuesta correcta: {x.opciones?.[x.correcta!]}
            {nueva && <> · {x.intentos === 1 ? "al primer intento" : `${x.intentos} intentos`}</>}</div>
          {x.msg_acierto && <div className="a-sub" style={{ fontSize: 13, marginTop: 6, color: "var(--a-ink2)" }}>{x.msg_acierto}</div>}
        </div>
      ))}
      {abiertas.map((x) => (
        <div key={x.reactivo_id} className="a-card" style={{ padding: 12, fontSize: 14 }}><b>{x.texto}</b>
          <div className="a-sub" style={{ fontSize: 13, marginTop: 4, whiteSpace: "pre-line" }}>{String(x.mi_respuesta ?? "")}</div>
          <div style={{ marginTop: 6, fontSize: 13 }}>{x.calificacion === "aprobada" ? "✓ Revisada: aprobada" : x.calificacion === "no_aprobada" ? "Revisada: no aprobada" : "Pendiente de revisión"}</div>
          {x.comentario && <div className="a-sub" style={{ fontSize: 13, marginTop: 4 }}>{x.comentario}</div>}
        </div>
      ))}</div>
    </>;
  } else if (q.tipo === "clima") {
    cuerpo = <>
      <div className="a-card a-stack" style={{ textAlign: "center" }}><div className="a-eyebrow">¡Gracias!</div>
        <b style={{ fontSize: 18 }}>{ruta.diagnosticoCompleto ? "Completaste tu diagnóstico de clima" : "Guardamos esta parte del diagnóstico"}</b>
        <p className="a-sub">{ruta.diagnosticoCompleto ? "Tus respuestas se suman a las de tu área de forma confidencial." : "Te falta poco: continúa con la siguiente parte."}</p></div>
      {ruta.diagnosticoCompleto && datos.programas.length > 0 && (
        <div className="a-card a-stack"><div className="a-eyebrow">Lo que escuchamos</div><p style={{ margin: 0, fontSize: 15, lineHeight: 1.55 }}>{datos.empresa.mensaje_escuchamos || MENSAJE_ESCUCHAMOS_DEFAULT}</p></div>
      )}
      {ruta.diagnosticoCompleto && <button className="a-btn sec" onClick={() => nav("/reporte")}>Ver mi reporte personal</button>}
    </>;
  } else if (q.tipo === "base") {
    cuerpo = <div className="a-card a-stack" style={{ textAlign: "center" }}><div className="a-eyebrow">Punto de partida registrado</div><b style={{ fontSize: 18 }}>¡Listo para iniciar tu programa!</b><p className="a-sub">Al concluir repetiremos estas preguntas para medir tu avance.</p></div>;
  } else {
    cuerpo = <div className="a-card a-stack" style={{ textAlign: "center" }}><div className="a-eyebrow">Evento presencial</div><b style={{ fontSize: 18 }}>Gracias por evaluar la experiencia</b><p className="a-sub">Tu opinión mejora los próximos talleres.</p></div>;
  }
  return (
    <Pantalla head={<AppHead atras titulo="Resultado" empresa={datos.empresa} />}>
      <div className="a-stack" style={{ paddingTop: 6 }}>
        {cuerpo}
        {ruta.siguiente ? <button className="a-btn" onClick={() => ir(ruta.siguiente)}>Continuar · {ruta.siguiente.titulo}</button>
          : <button className="a-btn" onClick={() => nav("/")}>Ir al inicio</button>}
      </div>
    </Pantalla>
  );
}

export function ModuloPantalla() {
  const { id } = useParams();
  const { datos, recargar } = useColab();
  const nav = useNavigate();
  const [video, setVideo] = useState<string | null>(null);
  const m = datos?.modulos.find((x) => x.id === id);
  useEffect(() => { if (m?.video_path) urlArchivo(m.video_path).then(setVideo); }, [m?.video_path]);
  const programa = datos?.programas.find((p) => p.id === m?.programa_id);
  if (!datos || !m || !programa) return <Cargando />;
  const paso = construirRuta(datos).pasos.find((p) => p.moduloId === m.id);
  const hecho = !!paso?.hecho, bloqueado = paso?.estado === "bloqueado";
  const evaluacion = m.evaluacion_id ? datos.cuestionarios.get(m.evaluacion_id) : null;
  async function sinEvaluacion() { await api.rpc("completar_modulo", { p_modulo: m!.id }); await recargar(); nav("/"); }
  return (
    <Pantalla head={<AppHead atras titulo={programa.nombre} empresa={datos.empresa} />}>
      <div className="a-stack">
        <div style={{ textAlign: "center", paddingTop: 4 }}>
          <div className="a-eyebrow">{programa.nombre}{m.duracion_min ? ` · ${m.duracion_min} min` : ""}</div>
          <div style={{ font: "600 30px/1.1 var(--fd)", marginTop: 8 }}>Módulo {m.orden}</div>
          <div style={{ font: "600 20px/1.3 var(--fd)", color: "var(--a-gold)", marginTop: 4 }}>“{m.titulo}”</div>
          {hecho && <div style={{ marginTop: 8 }}><span className="chip" aria-pressed="true">✓ Completado</span></div>}
        </div>
        {bloqueado && <div className="a-err">Completa los pasos anteriores de tu ruta para abrir este módulo.</div>}
        {!bloqueado && <>
          {m.intro && <div className="a-card"><div className="a-eyebrow" style={{ marginBottom: 8 }}>Introducción</div><p style={{ margin: 0, lineHeight: 1.6, color: "var(--a-ink2)", whiteSpace: "pre-line" }}>{m.intro}</p></div>}
          {m.video_path && <div className="a-stack" style={{ gap: 8 }}><b>Video</b>{video ? <video className="vid" src={video} controls playsInline preload="metadata" /> : <div className="vid" />}</div>}
          {m.pdf_path && (
            <div className="res">
              <span className="ic pdf">PDF</span>
              <span style={{ flex: 1, minWidth: 0 }}><b>{m.pdf_nombre ?? "Material del módulo"}</b><span>Descargable</span></span>
              <ArchivoLink className="chip" path={m.pdf_path}>Ver</ArchivoLink>
              <ArchivoLink className="chip" path={m.pdf_path} descargar={`${m.pdf_nombre ?? "material"}.pdf`} label="Descargar PDF">{Icono.descargar}</ArchivoLink>
            </div>
          )}
          {evaluacion ? (
            <button className="a-btn" onClick={() => nav(hecho ? `/resultado/${evaluacion.id}` : `/cuestionario/${evaluacion.id}`)}>
              {hecho ? "Ver resultado de la evaluación" : "Evaluación del módulo"}
            </button>
          ) : !hecho && <button className="a-btn" onClick={sinEvaluacion}>Marcar como visto</button>}
        </>}
      </div>
    </Pantalla>
  );
}
