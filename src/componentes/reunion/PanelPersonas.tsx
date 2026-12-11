"use client";
import { useState, type DragEvent } from "react";
import { alternarMano } from "@/estado/controlesLocales";
import { borrarMesa, crearMesa, moderar, moverAMesa, permitirCambiarseDeMesa, renombrarMesa, unirmeAMesa } from "@/estado/sesion";
import { useReunion } from "@/estado/useReunion";
import { LARGO_MAXIMO_NOMBRE } from "@/red/protocolo";
import { Avatar } from "../comunes/Avatar";
import { IconoExpulsar, IconoLapiz, IconoMano, IconoMas, IconoMicro, IconoMicroOff, IconoPapelera, IconoPresentar } from "../comunes/Iconos";

/**
 * Lista de personas agrupada por sala: la principal y las mini salas de la reunión. Arriba, las
 * manos levantadas (por orden de llegada). El anfitrión crea, renombra y borra mini salas y mueve
 * a la gente (con el menú «Mover a» o arrastrando); los demás entran solos si está permitido.
 */
interface Fila {
  id: string;
  nombre: string;
  esLocal: boolean;
  microfono: boolean;
  pantalla: boolean;
  mano: number | null;
  mesa: string;
}

const PRINCIPAL = "";

export function PanelPersonas() {
  const local = useReunion((estado) => estado.local);
  const miNombre = useReunion((estado) => estado.miNombre);
  const miId = useReunion((estado) => estado.miId) ?? "yo";
  const participantes = useReunion((estado) => estado.participantes);
  const anfitrion = useReunion((estado) => estado.anfitrion);
  const mesas = useReunion((estado) => estado.mesas);
  const miMesa = useReunion((estado) => estado.miMesa);
  const mesasLibres = useReunion((estado) => estado.mesasLibres);
  const soyAnfitrion = anfitrion !== null && anfitrion === miId;
  const [sobre, setSobre] = useState<string | null>(null);

  function expulsar(fila: Fila) {
    if (window.confirm(`¿Sacar a ${fila.nombre} de la reunión? No podrá volver a entrar a esta reunión.`)) moderar("expulsar", fila.id);
  }

  function pedirNombre(actual: string): string | null {
    const nombre = window.prompt("Nombre de la sala", actual)?.trim().slice(0, LARGO_MAXIMO_NOMBRE);
    return nombre ? nombre : null;
  }

  function nuevaMesa() {
    const nombre = pedirNombre(`Sala ${mesas.length + 1}`);
    if (nombre) void crearMesa(nombre);
  }

  const filas: Fila[] = [
    { id: miId, nombre: miNombre, esLocal: true, microfono: local.microfono, pantalla: local.pantalla, mano: local.mano, mesa: miMesa },
    ...Object.values(participantes)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
      .map((p) => ({ id: p.id, nombre: p.nombre, esLocal: false, microfono: p.estado.microfono, pantalla: p.estado.pantalla, mano: p.estado.mano, mesa: p.mesa ?? PRINCIPAL })),
  ];
  const manos = filas.filter((fila) => fila.mano !== null).sort((a, b) => a.mano! - b.mano!);
  const grupos = [{ id: PRINCIPAL, nombre: "Sala principal" }, ...mesas];
  const existe = new Set(grupos.map((g) => g.id));
  const mesaDe = (fila: Fila) => (existe.has(fila.mesa) ? fila.mesa : PRINCIPAL);
  const nombreMesa = (id: string) => grupos.find((g) => g.id === id)?.nombre ?? "Sala principal";

  // Arrastrar y soltar (anfitrión): la fila se suelta sobre la sala de destino
  const alSoltar = (destino: string) => (evento: DragEvent) => {
    evento.preventDefault();
    setSobre(null);
    const id = evento.dataTransfer.getData("text/agora-persona");
    const fila = filas.find((f) => f.id === id);
    if (fila && mesaDe(fila) !== destino) moverAMesa(id, destino);
  };

  const renglon = (fila: Fila, conMano: boolean) => (
    <li
      key={`${conMano}-${fila.id}`}
      className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-gray-50"
      draggable={soyAnfitrion && !conMano && grupos.length > 1}
      onDragStart={(evento) => {
        evento.dataTransfer.setData("text/agora-persona", fila.id);
        evento.dataTransfer.effectAllowed = "move";
      }}
    >
      <Avatar nombre={fila.nombre} tam={32} />
      <span className="min-w-0 flex-1 truncate text-sm">
        {fila.nombre}
        {fila.esLocal && <span className="text-gray-500"> (Tú)</span>}
        {fila.id === anfitrion && <span className="block text-xs text-oro-hondo">Anfitrión</span>}
        {conMano && grupos.length > 1 && <span className="block text-xs text-gray-500">{nombreMesa(mesaDe(fila))}</span>}
      </span>
      {soyAnfitrion && !conMano && grupos.length > 1 && (
        <select
          value={mesaDe(fila)}
          onChange={(evento) => moverAMesa(fila.id, evento.target.value)}
          className="max-w-[7.5rem] rounded-md border border-gray-200 bg-white px-1 py-1 text-xs text-gray-700"
          title="Mover a otra sala"
          aria-label={`Mover a ${fila.nombre} a otra sala`}
        >
          {grupos.map((g) => (
            <option key={g.id} value={g.id}>
              {g.nombre}
            </option>
          ))}
        </select>
      )}
      {soyAnfitrion && !fila.esLocal && !conMano && (
        <span className="flex gap-1">
          {fila.microfono && (
            <button
              onClick={() => moderar("silenciar", fila.id)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100"
              title="Silenciar su micrófono"
              aria-label={`Silenciar a ${fila.nombre}`}
            >
              <IconoMicroOff tam={18} />
            </button>
          )}
          <button
            onClick={() => expulsar(fila)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-peligro-fuerte hover:bg-peligro/10"
            title="Sacar de la reunión"
            aria-label={`Sacar a ${fila.nombre} de la reunión`}
          >
            <IconoExpulsar tam={18} />
          </button>
        </span>
      )}
      {fila.pantalla && <IconoPresentar tam={18} className="text-gray-500" aria-label="Presentando" />}
      {conMano && fila.esLocal ? (
        <button onClick={alternarMano} className="rounded-full px-3 py-1 text-xs font-medium text-acento-fuerte hover:bg-acento-suave/50">
          Bajar
        </button>
      ) : fila.microfono ? (
        <IconoMicro tam={18} className="text-gray-500" />
      ) : (
        <IconoMicroOff tam={18} className="text-gray-500" />
      )}
    </li>
  );

  const botonIcono = "flex h-7 w-7 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100";

  return (
    <div className="desplazable flex-1 overflow-y-auto px-3 pb-4">
      {soyAnfitrion && (
        <section className="mb-4 flex flex-col gap-2 rounded-xl bg-gray-50 px-3 py-3">
          <button onClick={nuevaMesa} className="flex items-center justify-center gap-2 rounded-full bg-acento-fuerte px-4 py-2 text-sm font-medium text-white hover:bg-acento-hondo">
            <IconoMas tam={18} /> Nueva sala
          </button>
          {mesas.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-gray-600">
              <input type="checkbox" checked={mesasLibres} onChange={(evento) => permitirCambiarseDeMesa(evento.target.checked)} />
              Cada persona puede cambiarse de sala
            </label>
          )}
        </section>
      )}
      {manos.length > 0 && (
        <section className="mb-4 rounded-xl border border-gray-200 py-2">
          <h3 className="flex items-center gap-2 px-3 pb-1 text-xs font-medium uppercase tracking-wide text-gray-500">
            <IconoMano tam={16} /> Manos levantadas ({manos.length})
          </h3>
          <ol>{manos.map((fila) => renglon(fila, true))}</ol>
        </section>
      )}
      {grupos.length === 1 ? (
        <>
          <h3 className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-gray-500">En la reunión ({filas.length})</h3>
          <ul>{filas.map((fila) => renglon(fila, false))}</ul>
        </>
      ) : (
        grupos.map((grupo) => {
          const miembros = filas.filter((fila) => mesaDe(fila) === grupo.id);
          const estoy = miMesa === grupo.id || (grupo.id === PRINCIPAL && !existe.has(miMesa));
          return (
            <section
              key={grupo.id || "principal"}
              data-sala={grupo.nombre}
              className={`mb-3 rounded-xl border py-2 transition-colors ${sobre === grupo.id ? "border-acento bg-acento-suave/40" : estoy ? "border-oro" : "border-gray-200"}`}
              onDragOver={soyAnfitrion ? (evento) => (evento.preventDefault(), setSobre(grupo.id)) : undefined}
              onDragLeave={soyAnfitrion ? () => setSobre((actual) => (actual === grupo.id ? null : actual)) : undefined}
              onDrop={soyAnfitrion ? alSoltar(grupo.id) : undefined}
            >
              <div className="flex items-center gap-1 px-3 pb-1">
                <h3 className="min-w-0 flex-1 truncate text-xs font-medium uppercase tracking-wide text-gray-500">
                  {grupo.nombre} ({miembros.length})
                </h3>
                {estoy ? (
                  <span className="rounded-full bg-oro-suave px-2 py-0.5 text-xs text-oro-hondo">Estás aquí</span>
                ) : (
                  (mesasLibres || soyAnfitrion) && (
                    <button onClick={() => unirmeAMesa(grupo.id)} className="rounded-full px-2 py-0.5 text-xs font-medium text-acento-fuerte hover:bg-acento-suave/50">
                      Entrar
                    </button>
                  )
                )}
                {soyAnfitrion && grupo.id !== PRINCIPAL && (
                  <>
                    <button
                      className={botonIcono}
                      title="Renombrar sala"
                      aria-label={`Renombrar ${grupo.nombre}`}
                      onClick={() => {
                        const nombre = pedirNombre(grupo.nombre);
                        if (nombre) void renombrarMesa(grupo.id, nombre);
                      }}
                    >
                      <IconoLapiz tam={14} />
                    </button>
                    <button
                      className={botonIcono}
                      title="Cerrar sala (vuelven a la principal)"
                      aria-label={`Cerrar ${grupo.nombre}`}
                      onClick={() => window.confirm(`¿Cerrar ${grupo.nombre}? Quien esté dentro vuelve a la sala principal.`) && borrarMesa(grupo.id)}
                    >
                      <IconoPapelera tam={14} />
                    </button>
                  </>
                )}
              </div>
              {miembros.length > 0 ? <ul>{miembros.map((fila) => renglon(fila, false))}</ul> : <p className="px-3 py-1 text-xs text-gray-400">Vacía</p>}
            </section>
          );
        })
      )}
    </div>
  );
}
