package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

const accesoPrueba = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"

func TestValidacion(t *testing.T) {
	if !salaValida("abc-defg-hij") || salaValida("../etc") || salaValida("ABC") || salaValida("abc-def") {
		t.Fatal("validación de sala incorrecta")
	}
	if !accesoValido(accesoPrueba) || accesoValido("corta") || cifradoValido("hola mundo", 100) || !cifradoValido("e1.QUJD-_", 100) {
		t.Fatal("validación de acceso o cifrado incorrecta")
	}
}

func TestClaveVP8(t *testing.T) {
	// Descriptor sin extensiones, S=1, PID=0, cabecera VP8 con bit P=0 (clave)
	if !esClaveVP8([]byte{0x10, 0x00}) {
		t.Fatal("no reconoce un fotograma clave")
	}
	if esClaveVP8([]byte{0x10, 0x01}) || esClaveVP8([]byte{0x00, 0x00}) {
		t.Fatal("marca como clave lo que no lo es")
	}
	// Con extensión X e ID de imagen de 15 bits
	if !esClaveVP8([]byte{0x90, 0x80, 0x81, 0x23, 0x00}) {
		t.Fatal("no salta el PictureID largo")
	}
}

// Cliente WebSocket de prueba contra el servidor real (sin medios).
type clientePrueba struct {
	conn *websocket.Conn
	t    *testing.T
}

func (c *clientePrueba) enviar(m M) {
	if err := c.conn.WriteJSON(m); err != nil {
		c.t.Fatal(err)
	}
}

func (c *clientePrueba) esperar(tipo string) map[string]any {
	_ = c.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		var m map[string]any
		if err := c.conn.ReadJSON(&m); err != nil {
			c.t.Fatalf("esperando %s: %v", tipo, err)
		}
		if m["tipo"] == tipo {
			return m
		}
	}
}

func TestSalaChatYEstado(t *testing.T) {
	api, cerrar, err := crearAPI(18091, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	defer cerrar()
	s := nuevoServidor(Config{carpetaDatos: t.TempDir(), maximoArchivoMB: 1, maximoPorSala: 2, maximoVideos: 9, maximoSalas: 5, maximoConexiones: 10}, api)
	s.fijarIce(nil)
	prueba := httptest.NewServer(s.rutas(manejadorWeb()))
	defer prueba.Close()
	url := "ws" + strings.TrimPrefix(prueba.URL, "http") + "/senal"
	conectar := func(nombre string) *clientePrueba {
		conn, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &clientePrueba{conn, t}
		c.enviar(M{"tipo": "UNIRSE", "sala": "sala-prueba", "nombre": nombre, "acceso": accesoPrueba, "estado": M{"microfono": true, "camara": false}})
		return c
	}
	ana := conectar("e1.Ana")
	claveAna := ana.esperar("BIENVENIDA")["clave"].(string)
	beto := conectar("e1.Beto")
	bienvenida := beto.esperar("BIENVENIDA")
	if lista, _ := json.Marshal(bienvenida["participantes"]); !strings.Contains(string(lista), "Ana") {
		t.Fatal("Beto no ve a Ana")
	}
	ana.esperar("ENTRO")
	ana.enviar(M{"tipo": "ESTADO", "cambios": M{"mano": true}})
	if estado := beto.esperar("ESTADO")["estado"].(map[string]any); estado["mano"] == nil {
		t.Fatal("la mano no llegó")
	}
	ana.enviar(M{"tipo": "CHAT", "texto": "  hola  "})
	if codigo := ana.esperar("ERROR")["codigo"]; codigo != "MENSAJE_INVALIDO" {
		t.Fatalf("aceptó texto sin cifrar: %v", codigo)
	}
	ana.enviar(M{"tipo": "CHAT", "texto": "e1.hola"})
	if texto := beto.esperar("CHAT")["mensaje"].(map[string]any)["texto"]; texto != "e1.hola" {
		t.Fatalf("chat = %v", texto)
	}
	// Archivos: sin clave se rechaza; con clave llega al chat y se descarga como adjunto.
	subir := func(clave string, cuerpo string) int {
		pedido, _ := http.NewRequest("POST", prueba.URL+"/archivos?nombre=e1.notas", strings.NewReader(cuerpo))
		pedido.Header.Set("X-Clave", clave)
		r, err := http.DefaultClient.Do(pedido)
		if err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		return r.StatusCode
	}
	if codigo := subir("inventada", "x"); codigo != http.StatusForbidden {
		t.Fatalf("subida sin clave = %d", codigo)
	}
	if codigo := subir(claveAna, strings.Repeat("x", 2<<20)); codigo != http.StatusRequestEntityTooLarge {
		t.Fatalf("subida enorme = %d", codigo)
	}
	if codigo := subir(claveAna, "<script>hola</script>"); codigo != http.StatusCreated {
		t.Fatalf("subida = %d", codigo)
	}
	archivo := beto.esperar("CHAT")["mensaje"].(map[string]any)["archivo"].(map[string]any)
	if archivo["nombre"] != "e1.notas" || archivo["tamano"].(float64) != 21 {
		t.Fatalf("archivo = %v", archivo)
	}
	r, err := http.Get(prueba.URL + "/archivos/" + archivo["id"].(string) + "?ver=1")
	if err != nil {
		t.Fatal(err)
	}
	contenido, _ := io.ReadAll(r.Body)
	r.Body.Close()
	if string(contenido) != "<script>hola</script>" || !strings.HasPrefix(r.Header.Get("Content-Disposition"), "attachment") || r.Header.Get("Content-Type") != "application/octet-stream" {
		t.Fatalf("descarga insegura: %s %v", contenido, r.Header)
	}
	carla := conectar("e1.Carla")
	if codigo := carla.esperar("ERROR")["codigo"]; codigo != "SALA_LLENA" {
		t.Fatalf("esperaba SALA_LLENA, llegó %v", codigo)
	}
	intruso, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatal(err)
	}
	ci := &clientePrueba{intruso, t}
	ci.enviar(M{"tipo": "UNIRSE", "sala": "sala-prueba", "nombre": "e1.Intruso", "acceso": strings.Repeat("B", 43), "estado": M{"microfono": true, "camara": false}})
	if codigo := ci.esperar("ERROR")["codigo"]; codigo != "CLAVE_INCORRECTA" {
		t.Fatalf("esperaba CLAVE_INCORRECTA, llegó %v", codigo)
	}
	ana.conn.Close()
	beto.esperar("SALIO")
}

func TestReconexionGuardaElSitio(t *testing.T) {
	api, cerrar, err := crearAPI(18092, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	defer cerrar()
	s := nuevoServidor(Config{carpetaDatos: t.TempDir(), maximoPorSala: 5, maximoVideos: 9, maximoSalas: 5, maximoConexiones: 10, graciaReconexion: 400 * time.Millisecond}, api)
	s.fijarIce(nil)
	prueba := httptest.NewServer(s.rutas(manejadorWeb()))
	defer prueba.Close()
	url := "ws" + strings.TrimPrefix(prueba.URL, "http") + "/senal"
	conectar := func(nombre, reanudar string) *clientePrueba {
		conn, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &clientePrueba{conn, t}
		c.enviar(M{"tipo": "UNIRSE", "sala": "sala-vuelta", "nombre": nombre, "reanudar": reanudar, "acceso": accesoPrueba, "estado": M{"microfono": true, "camara": false}})
		return c
	}
	ana := conectar("e1.Ana", "")
	bienvenida := ana.esperar("BIENVENIDA")
	idAna, clave := bienvenida["miId"].(string), bienvenida["clave"].(string)
	beto := conectar("e1.Beto", "")
	beto.esperar("BIENVENIDA")
	ana.esperar("ENTRO")

	// Corte brusco (como al bloquear el celular): Ana queda ausente, no sale
	ana.conn.UnderlyingConn().Close()
	if estado := beto.esperar("ESTADO")["estado"].(map[string]any); estado["ausente"] != true {
		t.Fatalf("esperaba ausente, llegó %v", estado)
	}
	vuelta := conectar("e1.Ana", clave)
	otra := vuelta.esperar("BIENVENIDA")
	if otra["miId"] != idAna || otra["reanudada"] != true {
		t.Fatalf("no retomó su sitio: %v", otra)
	}
	if estado := beto.esperar("ESTADO")["estado"].(map[string]any); estado["ausente"] == true {
		t.Fatal("sigue ausente tras volver")
	}
	time.Sleep(600 * time.Millisecond) // pasa la gracia de la conexión vieja: no debe sacarla
	vuelta.enviar(M{"tipo": "CHAT", "texto": "e1.sigoaqui"})
	if m := beto.esperar("CHAT")["mensaje"].(map[string]any); m["autorId"] != idAna {
		t.Fatalf("chat de otra persona: %v", m)
	}

	// Colgar de verdad: sale al momento
	vuelta.enviar(M{"tipo": "SALIR"})
	if id := beto.esperar("SALIO")["id"]; id != idAna {
		t.Fatalf("salió %v", id)
	}
	// Corte brusco sin volver: sale al acabar la gracia
	carla := conectar("e1.Carla", "")
	carla.esperar("BIENVENIDA")
	beto.esperar("ENTRO")
	carla.conn.UnderlyingConn().Close()
	beto.esperar("SALIO")
}

func TestAnfitrionSilenciaYExpulsa(t *testing.T) {
	api, cerrar, err := crearAPI(18093, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	defer cerrar()
	s := nuevoServidor(Config{carpetaDatos: t.TempDir(), maximoPorSala: 5, maximoVideos: 9, maximoSalas: 5, maximoConexiones: 10}, api)
	s.fijarIce(nil)
	prueba := httptest.NewServer(s.rutas(manejadorWeb()))
	defer prueba.Close()
	url := "ws" + strings.TrimPrefix(prueba.URL, "http") + "/senal"
	conectar := func(nombre, dispositivo string) *clientePrueba {
		conn, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &clientePrueba{conn, t}
		c.enviar(M{"tipo": "UNIRSE", "sala": "sala-moderar", "nombre": nombre, "dispositivo": dispositivo, "acceso": accesoPrueba, "estado": M{"microfono": true, "camara": false}})
		return c
	}
	ana := conectar("e1.Ana", "disp-ana")
	idAna := ana.esperar("BIENVENIDA")["miId"]
	beto := conectar("e1.Beto", "disp-beto")
	b := beto.esperar("BIENVENIDA")
	idBeto := b["miId"]
	if b["anfitrion"] != idAna {
		t.Fatalf("la anfitriona debería ser Ana: %v", b["anfitrion"])
	}
	ana.esperar("ENTRO")
	beto.enviar(M{"tipo": "MODERAR", "accion": "expulsar", "id": idAna})
	if codigo := beto.esperar("ERROR")["codigo"]; codigo != "NO_ANFITRION" {
		t.Fatalf("Beto no es anfitrión: %v", codigo)
	}
	ana.enviar(M{"tipo": "MODERAR", "accion": "silenciar", "id": idBeto})
	beto.esperar("SILENCIADO")
	if e := ana.esperar("ESTADO")["estado"].(map[string]any); e["microfono"] != false {
		t.Fatal("no quedó silenciado")
	}
	ana.enviar(M{"tipo": "MODERAR", "accion": "expulsar", "id": idBeto})
	beto.esperar("EXPULSADO")
	ana.esperar("SALIO")
	otra := conectar("e1.Beto", "disp-beto")
	if codigo := otra.esperar("ERROR")["codigo"]; codigo != "EXPULSADO" {
		t.Fatalf("el expulsado volvió a entrar: %v", codigo)
	}
	// Si la anfitriona se va, pasa al siguiente
	carla := conectar("e1.Carla", "disp-carla")
	carla.esperar("BIENVENIDA")
	ana.enviar(M{"tipo": "SALIR"})
	if id := carla.esperar("ANFITRION")["id"]; id == idAna || id == nil {
		t.Fatalf("anfitrión nuevo = %v", id)
	}
}

func TestMesas(t *testing.T) {
	api, cerrar, err := crearAPI(18093, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	defer cerrar()
	s := nuevoServidor(Config{carpetaDatos: t.TempDir(), maximoPorSala: 5, maximoVideos: 9, maximoSalas: 5, maximoConexiones: 10}, api)
	s.fijarIce(nil)
	prueba := httptest.NewServer(s.rutas(manejadorWeb()))
	defer prueba.Close()
	url := "ws" + strings.TrimPrefix(prueba.URL, "http") + "/senal"
	conectar := func(nombre string) (*clientePrueba, string) {
		conn, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &clientePrueba{conn, t}
		c.enviar(M{"tipo": "UNIRSE", "sala": "sala-mesas-prueba", "nombre": nombre, "acceso": accesoPrueba, "estado": M{"microfono": true, "camara": false}})
		return c, c.esperar("BIENVENIDA")["miId"].(string)
	}
	ana, idAna := conectar("e1.Ana")
	beto, idBeto := conectar("e1.Beto")
	carla, idCarla := conectar("e1.Carla")

	beto.enviar(M{"tipo": "MESA", "accion": "crear", "nombre": "e1.Mesa"})
	if codigo := beto.esperar("ERROR")["codigo"]; codigo != "NO_ANFITRION" {
		t.Fatalf("crear sin ser anfitrión = %v", codigo)
	}
	ana.enviar(M{"tipo": "MESA", "accion": "crear", "nombre": "e1.Mesa"})
	mesas := carla.esperar("MESAS")["mesas"].([]any)
	if len(mesas) != 1 {
		t.Fatalf("mesas = %v", mesas)
	}
	mesa := mesas[0].(map[string]any)["id"].(string)

	// Con las mesas abiertas, cada uno se cambia solo
	beto.enviar(M{"tipo": "MESA", "accion": "unirse", "mesa": mesa})
	if m := ana.esperar("MESA"); m["id"] != idBeto || m["mesa"] != mesa {
		t.Fatalf("cambio de Beto = %v", m)
	}
	// Las reacciones solo llegan a la misma mesa: Ana no ve la de Beto, sí la suya
	beto.enviar(M{"tipo": "REACCION", "emoji": "👍"})
	if m := carla.esperar("MESA"); m["id"] != idBeto {
		t.Fatalf("Carla = %v", m)
	}
	ana.enviar(M{"tipo": "REACCION", "emoji": "🎉"})
	if m := ana.esperar("REACCION"); m["id"] != idAna {
		t.Fatalf("a Ana le llegó la reacción de otra mesa: %v", m)
	}

	// Cerradas: solo mueve el anfitrión
	ana.enviar(M{"tipo": "MESA", "accion": "libre", "libre": false})
	if libre := carla.esperar("MESAS")["libre"]; libre != false {
		t.Fatalf("libre = %v", libre)
	}
	carla.enviar(M{"tipo": "MESA", "accion": "unirse", "mesa": mesa})
	if codigo := carla.esperar("ERROR")["codigo"]; codigo != "MESAS_CERRADAS" {
		t.Fatalf("cambio con mesas cerradas = %v", codigo)
	}
	ana.enviar(M{"tipo": "MESA", "accion": "mover", "id": idCarla, "mesa": mesa})
	if m := carla.esperar("MESA"); m["id"] != idCarla || m["mesa"] != mesa {
		t.Fatalf("mover a Carla = %v", m)
	}
	ana.enviar(M{"tipo": "MESA", "accion": "mover", "id": idCarla, "mesa": "inventada"})

	// Al borrar la mesa, todos vuelven a la sala principal
	ana.enviar(M{"tipo": "MESA", "accion": "borrar", "id": mesa})
	if mesas := carla.esperar("MESAS")["mesas"].([]any); len(mesas) != 0 {
		t.Fatalf("mesas tras borrar = %v", mesas)
	}
	vuelven := map[any]bool{}
	for i := 0; i < 2; i++ {
		m := carla.esperar("MESA")
		if m["mesa"] != "" {
			t.Fatalf("no volvió a la principal: %v", m)
		}
		vuelven[m["id"]] = true
	}
	if !vuelven[idBeto] || !vuelven[idCarla] {
		t.Fatalf("vuelven = %v", vuelven)
	}
	s.mu.Lock()
	sala := s.salas["sala-mesas-prueba"]
	s.mu.Unlock()
	sala.mu.Lock()
	for _, q := range sala.miembros {
		if q.datos.Mesa != "" {
			t.Errorf("%s sigue en la mesa %q", q.id[:6], q.datos.Mesa)
		}
	}
	sala.mu.Unlock()
}
