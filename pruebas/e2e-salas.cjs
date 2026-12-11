// Mini salas: tres navegadores; el anfitrión crea una sala, mueve gente y la cierra.
// Requiere el servidor en marcha (como pruebas/e2e.cjs). Uso: node pruebas/e2e-salas.cjs [carpeta-capturas]
const { chromium } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:8090";
const SALA = `prueba-mesas-${Math.random().toString(36).slice(2, 8)}`;
const CLAVE = `clave-de-prueba-${Math.random().toString(36).slice(2, 8)}`;
const CAPT = process.argv[2];
const ok = (c, m) => { if (!c) throw new Error("FALLO: " + m); console.log("  ok  " + m); };
async function entrar(nav, nombre) {
  const ctx = await nav.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.error(`[${nombre}]`, e.message));
  p.on("console", (m) => m.type() === "error" && console.error(`[${nombre}] consola:`, m.text().slice(0, 300)));
  await p.goto(`${BASE}/${SALA}#${CLAVE}`);
  await p.getByLabel("Tu nombre").fill(nombre);
  await p.waitForSelector("video");
  await p.getByRole("button", { name: "Unirse ahora" }).click();
  await p.getByLabel("Salir de la llamada").waitFor();
  return p;
}
const teselas = (p) => p.$$eval("[data-tesela]", (ts) => ts.map((t) => t.textContent));
const ve = async (p, nombres, no) => {
  try {
    await p.waitForFunction(([si, no]) => { const t = [...document.querySelectorAll("[data-tesela]")].map((x) => x.textContent).join("|"); return si.every((n) => t.includes(n)) && no.every((n) => !t.includes(n)); }, [nombres, no], { timeout: 10000 });
    return true;
  } catch { console.log("    teselas:", await teselas(p)); return false; }
};
const videoVivo = (p, n) => p.waitForFunction((n) => [...document.querySelectorAll("[data-tesela]")].some((t) => t.textContent.includes(n) && t.querySelector("video")?.videoWidth > 0), n, { timeout: 15000 }).then(() => true, () => false);
(async () => {
  const nav = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const ana = await entrar(nav, "Ana");
  const beto = await entrar(nav, "Beto");
  const carla = await entrar(nav, "Carla");
  ok(await ve(beto, ["Ana", "Carla"], []), "al entrar todos se ven en la sala principal");
  await ana.getByLabel("Personas").click();
  ana.once("dialog", (d) => d.accept("Grupo A"));
  await ana.getByRole("button", { name: "Nueva sala" }).click();
  await ana.locator('[data-sala="Grupo A"]').waitFor();
  ok(true, "el anfitrión crea «Grupo A»");
  await ana.getByLabel("Mover a Beto a otra sala").selectOption({ label: "Grupo A" });
  ok(await ve(beto, [], ["Ana", "Carla"]), "Beto, movido a Grupo A, ya no ve a Ana ni a Carla");
  ok(await ve(ana, ["Carla"], ["Beto"]), "Ana y Carla siguen juntas sin Beto");
  await beto.getByLabel("Personas").click();
  await carla.getByLabel("Personas").click();
  await carla.locator('[data-sala="Grupo A"]').getByRole("button", { name: "Entrar" }).click();
  ok(await ve(beto, ["Carla"], ["Ana"]) && await videoVivo(beto, "Carla"), "Carla entra sola a Grupo A y Beto recibe su vídeo");
  ok(await ve(ana, [], ["Beto", "Carla"]), "Ana queda sola en la principal");
  if (CAPT) {
    await ana.screenshot({ path: `${CAPT}/anfitrion.png` });
    await beto.screenshot({ path: `${CAPT}/grupo-a.png` });
  }
  // Cerradas: Carla no puede salir sola
  await ana.getByLabel("Cada persona puede cambiarse de sala").click();
  await carla.locator('[data-sala="Sala principal"]').getByRole("button", { name: "Entrar" }).waitFor({ state: "detached", timeout: 5000 });
  ok(true, "con las salas cerradas desaparece «Entrar» para los demás");
  ana.once("dialog", (d) => d.accept());
  await ana.getByLabel("Cerrar Grupo A").click();
  ok(await ve(ana, ["Beto", "Carla"], []) && await videoVivo(ana, "Beto"), "al cerrar Grupo A todos vuelven a la principal");
  await nav.close();
  console.log("TODO BIEN");
})().catch((e) => { console.error(e); process.exit(1); });
