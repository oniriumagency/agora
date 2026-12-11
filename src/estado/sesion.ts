import { ClienteSenal } from "@/red/ClienteSenal";
import { ConexionSfu, type FlujosPorPersona } from "@/red/ConexionSfu";
import type { MensajeServidor, ServidorIce } from "@/red/protocolo";
import { componerServidoresIce } from "@/red/servidoresIce";
import { useReunion, LOCAL_INICIAL } from "./useReunion";
import { alternarCamara, alternarMicrofono, fijarMicrofono, pausarCamaraSiOculta, pistasLocales, recuperarPistas, soltarMedios } from "./controlesLocales";
import { anunciarLlamada, reflejarEstadoLlamada, terminarLlamada } from "@/medios/sesionMultimedia";
import { sonarEntrada, sonarSalida } from "@/medios/sonidos";
import { mantenerPantallaEncendida, soltarPantallaEncendida } from "@/medios/pantallaEncendida";
import { cifrarTexto, clavesActuales } from "@/cifrado/claves";
import { detenerCifradoMedios } from "@/cifrado/medios";
import { enOrden } from "@/cifrado/mensajes";
import { olvidarSecreto } from "@/cifrado/secretoSala";

/**
 * Ciclo de vida de una reunión: conectar al servidor, unirse, abrir la conexión WebRTC con el SFU
 * y traducir los mensajes del servidor al estado de la interfaz.
 *
 * En el celular la conexión se corta a menudo sin querer: al bloquear la pantalla, cambiar de app o
 * de red. Entonces se reconecta con la clave de la conexión anterior y el servidor nos devuelve el
 * mismo sitio (los demás solo ven «Reconectando…» un momento). Con la página oculta se sigue
 * intentando sin rendirse, y al volver a verse se reconecta al instante.
 */
const RENDIRSE_TRAS_MS = 3 * 60_000;
const ESPERA_PONG_MS = 3500;
const ESPERA_SERVIDORES_ICE_MS = 2500;

let cliente: ClienteSenal | null = null;
let medios: ConexionSfu | null = null;
let ultimosFlujos: FlujosPorPersona = {};
let ultimaSuscripcion = "";
let servidoresIce: ServidorIce[] | null = null;
let alLlegarIce: (() => void) | null = null;
let reintentos = 0;
let caidaDesde: number | null = null;
let temporizadorReintento: ReturnType<typeof setTimeout> | null = null;
let alPong: (() => void) | null = null;
/** El último cambio de sala lo pedí yo (no hace falta avisarme). */
let cambioPropio = false;
const estado = () => useReunion.getState();

export const enviarAlServidor = (...argumentos: Parameters<ClienteSenal["enviar"]>): void => cliente?.enviar(...argumentos);
export const conexionActual = (): ConexionSfu | null => medios;
const nombreDe = (id: string): string => estado().participantes[id]?.nombre ?? "Alguien";

function crearMedios(): ConexionSfu {
  const conexion = new ConexionSfu(componerServidoresIce(servidoresIce ?? []), {
    enviarSenal: (carga) => cliente?.enviar({ tipo: "SENAL", carga }),
    alCambiarFlujos: (flujos) => {
      ultimosFlujos = flujos;
      estado().ponerFlujos(flujos);
    },
    alFallar: (nuncaConecto) => {
      if (!nuncaConecto) return cliente?.reiniciar();
      // Volver a entrar no lo arreglaría: se avisa y se sigue en la reunión sin medios
      medios?.cerrar();
      estado().fijar({
        avisoMedios:
          "No se pudo conectar el audio y el vídeo con el servidor de la reunión. Tu red no llega a su puerto de vídeo: quien organiza debe abrir el puerto en su router o configurar TURN.",
      });
    },
  });
  void conexion.iniciar(pistasLocales()).catch((error) => console.error("[Sesión] No se pudo iniciar la conexión de medios", error));
  return conexion;
}

/** Pide al servidor el vídeo de las personas que se ven en pantalla (lo demás no se descarga). */
export function suscribir(ids: string[]): void {
  const firma = ids.join(",");
  if (firma === ultimaSuscripcion) return;
  ultimaSuscripcion = firma;
  cliente?.enviar({ tipo: "SUSCRIBIR", videos: ids });
}

function alRecibir(mensaje: MensajeServidor): void {
  const s = estado();
  switch (mensaje.tipo) {
    case "SERVIDORES_ICE":
      servidoresIce = mensaje.servidores;
      alLlegarIce?.();
      return;
    case "PONG":
      alPong?.();
      return;
    case "CAPAS":
      medios?.fijarCapaMaxima(mensaje.maxima);
      return;
    case "ANFITRION":
      s.fijar({ anfitrion: mensaje.id });
      if (mensaje.id === s.miId) s.avisar("Ahora eres el anfitrión de la reunión", "👑");
      return;
    case "SILENCIADO":
      void fijarMicrofono(false);
      s.avisar(`${mensaje.por} silenció tu micrófono`, "🔇");
      return;
    case "EXPULSADO":
      cerrarTodo();
      s.fijar({ fase: "error", error: `${mensaje.por} (anfitrión) te sacó de la reunión.` });
      return;
    case "BIENVENIDA":
      reintentos = 0;
      caidaDesde = null;
      void mantenerPantallaEncendida();
      medios?.cerrar();
      s.fijar({ avisoMedios: null });
      ultimosFlujos = {};
      ultimaSuscripcion = "";
      s.ponerParticipantes(mensaje.participantes.filter((p) => p.id !== mensaje.miId));
      s.fijar({ fase: "reunion", miId: mensaje.miId, chat: mensaje.chat, error: null, entradaEn: s.entradaEn ?? Date.now(), maximoVideos: mensaje.maximoVideos || 9, clave: mensaje.clave ?? null, maximoArchivoMB: mensaje.maximoArchivoMB || 95, anfitrion: mensaje.anfitrion ?? null, mesas: mensaje.mesas ?? [], mesasLibres: mensaje.mesasLibres ?? true, miMesa: mensaje.miMesa ?? "" });
      medios = crearMedios();
      anunciarLlamada(mensaje.sala, { alternarMicrofono: () => void alternarMicrofono(), alternarCamara: () => void alternarCamara(), colgar: salir });
      reflejarEstadoLlamada(s.local.microfono, s.local.camara);
      return;
    case "MESAS": {
      const mesas = mensaje.mesas ?? [];
      // Si borraron la mía, el servidor ya me devolvió a la principal (llega en MESA)
      s.fijar({ mesas, mesasLibres: mensaje.libre });
      return;
    }
    case "MESA": {
      const destino = mensaje.mesa ? s.mesas.find((m) => m.id === mensaje.mesa)?.nombre ?? "otra sala" : "la sala principal";
      if (mensaje.id === s.miId) {
        const antes = s.miMesa;
        s.cambiarMesa(mensaje.id, mensaje.mesa);
        if (antes !== mensaje.mesa && s.anfitrion !== s.miId && !cambioPropio) s.avisar(`${mensaje.por} te llevó a ${destino}`, "🚪");
        cambioPropio = false;
      } else s.cambiarMesa(mensaje.id, mensaje.mesa);
      return;
    }
    case "ENTRO":
      s.agregarParticipante(mensaje.participante);
      s.ponerFlujos(ultimosFlujos);
      s.avisar(`${mensaje.participante.nombre} se unió`, "👋");
      sonarEntrada();
      return;
    case "SALIO":
      if (s.participantes[mensaje.id]) {
        s.avisar(`${nombreDe(mensaje.id)} salió de la reunión`);
        sonarSalida();
      }
      s.quitarParticipante(mensaje.id);
      return;
    case "ESTADO": {
      const anterior = s.participantes[mensaje.id]?.estado;
      if (anterior && anterior.mano === null && mensaje.estado.mano !== null) s.avisar(`${nombreDe(mensaje.id)} levantó la mano`, "✋");
      if (anterior && !anterior.pantalla && mensaje.estado.pantalla) s.avisar(`${nombreDe(mensaje.id)} está presentando`, "🖥️");
      if (mensaje.id === s.miId) s.fijarLocal({ mano: mensaje.estado.mano });
      else s.actualizarEstado(mensaje.id, mensaje.estado);
      return;
    }
    case "CHAT":
      s.agregarChat(mensaje.mensaje);
      if (s.panel !== "chat" && mensaje.mensaje.autorId !== s.miId) s.avisar(
          mensaje.mensaje.archivo
            ? `${mensaje.mensaje.autorNombre} compartió ${mensaje.mensaje.archivo.nombre.slice(0, 60)}`
            : `${mensaje.mensaje.autorNombre}: ${mensaje.mensaje.texto.slice(0, 80)}`,
          mensaje.mensaje.archivo ? "📎" : "💬",
        );
      return;
    case "REACCION":
      s.mostrarReaccion(mensaje.emoji, mensaje.id === s.miId ? "Tú" : nombreDe(mensaje.id));
      return;
    case "SENAL":
      void medios?.recibirSenal(mensaje.carga).catch((error) => console.warn("[Sesión] Señal", error));
      return;
    case "PISTAS":
      medios?.fijarMapa(mensaje.mapa);
      return;
    case "ERROR":
      const alEntrar = mensaje.codigo === "MENSAJE_INVALIDO" && s.fase === "conectando";
      if (["SALA_LLENA", "LIMITE_SALAS", "EXPULSADO", "CLAVE_INCORRECTA"].includes(mensaje.codigo) || alEntrar) {
        if (mensaje.codigo === "CLAVE_INCORRECTA") olvidarSecreto(s.sala); // al volver a intentarlo se pide de nuevo
        s.fijar({ fase: "error", error: mensaje.mensaje });
        cliente?.cerrar();
      } else if (["MESAS_CERRADAS", "LIMITE_MESAS", "NO_ANFITRION"].includes(mensaje.codigo)) {
        cambioPropio = false;
        s.avisar(mensaje.mensaje, "🚪");
      } else console.warn(`[Servidor] ${mensaje.codigo}: ${mensaje.mensaje}`);
  }
}

function esperarServidoresIce(): Promise<void> {
  if (servidoresIce) return Promise.resolve();
  return new Promise((resolver) => {
    alLlegarIce = resolver;
    setTimeout(resolver, ESPERA_SERVIDORES_ICE_MS);
  });
}

function alCerrar(inesperado: boolean): void {
  const s = estado();
  if (!inesperado || (s.fase !== "reunion" && s.fase !== "reconectando")) return;
  medios?.cerrar();
  medios = null;
  // Se conservan las personas en pantalla: al volver, el servidor confirma quién sigue
  s.fijar({ fase: "reconectando" });
  caidaDesde ??= Date.now();
  programarReintento();
}

function programarReintento(): void {
  if (temporizadorReintento) clearTimeout(temporizadorReintento);
  temporizadorReintento = null;
  // Con la página oculta se sigue intentando (Android mantiene la llamada con la pantalla bloqueada),
  // pero sin rendirse nunca: en iOS el navegador está dormido y se reintenta al volver (alVolver).
  if (!document.hidden && caidaDesde !== null && Date.now() - caidaDesde > RENDIRSE_TRAS_MS) {
    estado().fijar({ fase: "error", error: "Se perdió la conexión con el servidor de la reunión." });
    return;
  }
  const espera = Math.min(800 * ++reintentos, 5000);
  temporizadorReintento = setTimeout(() => {
    temporizadorReintento = null;
    void conectarYUnirse().catch(() => programarReintento());
  }, espera);
}

async function conectarYUnirse(): Promise<void> {
  servidoresIce = null;
  const { clave: claveAnterior, fase } = estado();
  const claves = clavesActuales();
  if (!claves) throw new Error("Falta la clave de la reunión.");
  cliente = new ClienteSenal(enOrden(alRecibir), alCerrar);
  await cliente.conectar();
  await esperarServidoresIce();
  const { sala, miNombre, local } = estado();
  cliente.enviar({
    tipo: "UNIRSE",
    sala,
    nombre: await cifrarTexto(miNombre),
    acceso: claves.acceso,
    estado: { microfono: local.microfono, camara: local.camara, pantalla: local.pantalla },
    reanudar: fase === "reconectando" && claveAnterior ? claveAnterior : undefined,
    dispositivo: idDispositivo(),
  });
}

/** Identificador aleatorio de este navegador: permite que un expulsado no vuelva a entrar. */
function idDispositivo(): string {
  try {
    let id = localStorage.getItem("agora.dispositivo");
    if (!id) {
      id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
      localStorage.setItem("agora.dispositivo", id);
    }
    return id;
  } catch {
    return "";
  }
}

/** El anfitrión silencia o expulsa a alguien. */
export function moderar(accion: "silenciar" | "expulsar", id: string): void {
  cliente?.enviar({ tipo: "MODERAR", accion, id });
}

/** Mini salas: el anfitrión las crea, renombra, borra y mueve a la gente; los demás se cambian solos si está permitido. */
export async function crearMesa(nombre: string): Promise<void> {
  cliente?.enviar({ tipo: "MESA", accion: "crear", nombre: await cifrarTexto(nombre) });
}
export async function renombrarMesa(id: string, nombre: string): Promise<void> {
  cliente?.enviar({ tipo: "MESA", accion: "renombrar", id, nombre: await cifrarTexto(nombre) });
}
export function borrarMesa(id: string): void {
  cliente?.enviar({ tipo: "MESA", accion: "borrar", id });
}
export function moverAMesa(id: string, mesa: string): void {
  if (id === estado().miId) return unirmeAMesa(mesa);
  cliente?.enviar({ tipo: "MESA", accion: "mover", id, mesa });
}
export function unirmeAMesa(mesa: string): void {
  cambioPropio = true;
  cliente?.enviar({ tipo: "MESA", accion: "unirse", mesa });
}
export function permitirCambiarseDeMesa(libre: boolean): void {
  cliente?.enviar({ tipo: "MESA", accion: "libre", libre });
}

/** ¿Sigue viva la conexión? Al volver del segundo plano un WebSocket puede parecer abierto y estar muerto. */
function comprobarConexion(): Promise<boolean> {
  if (!cliente?.abierta()) return Promise.resolve(false);
  return new Promise((resolver) => {
    const tiempo = setTimeout(() => {
      alPong = null;
      resolver(false);
    }, ESPERA_PONG_MS);
    alPong = () => {
      clearTimeout(tiempo);
      alPong = null;
      resolver(true);
    };
    cliente?.enviar({ tipo: "PING" });
  });
}

/** La página vuelve a verse (se desbloqueó el celular, se volvió a la app) o volvió la red. */
async function alVolver(): Promise<void> {
  const s = estado();
  if (s.fase !== "reunion" && s.fase !== "reconectando") return;
  if (document.hidden) {
    await pausarCamaraSiOculta(true); // el audio sigue: se puede hablar con el celular bloqueado
    return;
  }
  await pausarCamaraSiOculta(false);
  await recuperarPistas(); // iOS apaga cámara y micrófono en segundo plano
  void mantenerPantallaEncendida();
  if (s.fase === "reconectando") {
    reintentos = 0;
    caidaDesde = Date.now();
    if (temporizadorReintento) clearTimeout(temporizadorReintento);
    temporizadorReintento = null;
    void conectarYUnirse().catch(() => programarReintento());
    return;
  }
  if (!(await comprobarConexion())) cliente?.reiniciar();
}

if (typeof window !== "undefined") {
  useReunion.subscribe((actual, previo) => {
    if (actual.local.microfono !== previo.local.microfono || actual.local.camara !== previo.local.camara) {
      reflejarEstadoLlamada(actual.local.microfono, actual.local.camara);
    }
  });
  document.addEventListener("visibilitychange", () => void alVolver());
  window.addEventListener("online", () => void alVolver());
  window.addEventListener("pageshow", (evento) => evento.persisted && void alVolver());
  // Cerrar la pestaña o irse a otra página es colgar: que el servidor no guarde el sitio
  window.addEventListener("pagehide", (evento) => {
    if (!evento.persisted) cliente?.enviar({ tipo: "SALIR" });
  });
}

export async function entrar(sala: string, nombre: string): Promise<void> {
  reintentos = 0;
  caidaDesde = null;
  estado().fijar({ fase: "conectando", sala, miNombre: nombre, error: null, chat: [], noLeidos: 0, entradaEn: null });
  try {
    await conectarYUnirse();
  } catch (error) {
    estado().fijar({ fase: "error", error: error instanceof Error ? error.message : String(error) });
  }
}

function cerrarTodo(): void {
  if (temporizadorReintento) clearTimeout(temporizadorReintento);
  temporizadorReintento = null;
  void soltarPantallaEncendida();
  terminarLlamada();
  cliente?.cerrar();
  cliente = null;
  medios?.cerrar();
  medios = null;
  detenerCifradoMedios();
  soltarMedios();
  estado().fijar({ participantes: {}, miId: null, local: LOCAL_INICIAL, fijado: null, enfocado: false, panel: null, entradaEn: null, clave: null, anfitrion: null, mesas: [], miMesa: "" });
}

/** Reintenta el audio y el vídeo volviendo a entrar en la reunión. */
export function reintentarMedios(): void {
  estado().fijar({ avisoMedios: null });
  cliente?.reiniciar();
}

/** Colgar: se cierra todo y se muestra la pantalla final. */
export function salir(): void {
  cerrarTodo();
  estado().fijar({ fase: "fuera" });
}

/** Al abandonar la página de la reunión (navegación): se cierra todo sin cambiar de pantalla. */
export function abandonarPagina(): void {
  cerrarTodo();
}
