package main

// Protocolo JSON entre la web y el servidor (espejo de src/red/protocolo.ts).

import "encoding/json"

type EstadoParticipante struct {
	Microfono bool   `json:"microfono"`
	Camara    bool   `json:"camara"`
	Pantalla  bool   `json:"pantalla"`
	Mano      *int64 `json:"mano"`
	// Ausente: se cortó su conexión sin colgar (p. ej. bloqueó el celular); se le guarda el sitio.
	Ausente bool `json:"ausente,omitempty"`
}

type DatosParticipante struct {
	ID        string             `json:"id"`
	Nombre    string             `json:"nombre"`
	Estado    EstadoParticipante `json:"estado"`
	EntradaEn int64              `json:"entradaEn"`
	// Mesa: mini sala en la que está ("" = sala principal). Solo ve y oye a quien está en la misma.
	Mesa string `json:"mesa"`
}

// Mesa: mini sala dentro de la reunión. El nombre llega cifrado como el de las personas.
type Mesa struct {
	ID     string `json:"id"`
	Nombre string `json:"nombre"`
}

type MensajeChat struct {
	ID          string       `json:"id"`
	AutorID     string       `json:"autorId"`
	AutorNombre string       `json:"autorNombre"`
	Texto       string       `json:"texto"`
	EnviadoEn   int64        `json:"enviadoEn"`
	Archivo     *ArchivoChat `json:"archivo,omitempty"`
}

// CargaSenal es una descripción SDP ({tipo, sdp}) o un candidato ICE.
type CargaSenal struct {
	Tipo             string  `json:"tipo,omitempty"`
	SDP              string  `json:"sdp,omitempty"`
	Candidate        *string `json:"candidate,omitempty"`
	SDPMid           *string `json:"sdpMid,omitempty"`
	SDPMLineIndex    *uint16 `json:"sdpMLineIndex,omitempty"`
	UsernameFragment *string `json:"usernameFragment,omitempty"`
}

type ServidorIce struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// Pista describe qué lleva cada transceptor que el servidor envía a un participante.
type Pista struct {
	ID   string `json:"id"`
	Tipo string `json:"tipo"`
}

// MensajeEntrante agrupa todos los campos posibles de un mensaje del cliente.
type MensajeEntrante struct {
	Tipo   string `json:"tipo"`
	Sala   string `json:"sala"`
	Nombre string `json:"nombre"`
	Estado *struct {
		Microfono bool `json:"microfono"`
		Camara    bool `json:"camara"`
		Pantalla  bool `json:"pantalla"`
	} `json:"estado"`
	// Reanudar: clave de una conexión anterior de esta misma persona para retomar su sitio.
	Reanudar string `json:"reanudar"`
	// Acceso: huella de la clave de la reunión. La clave nunca llega al servidor (va en el # del
	// enlace); sin la huella correcta no se entra.
	Acceso string `json:"acceso"`
	// Dispositivo: identificador aleatorio guardado en el navegador (para no dejar volver a un expulsado).
	Dispositivo string          `json:"dispositivo"`
	Accion      string          `json:"accion"`
	ID          string          `json:"id"`
	Carga       *CargaSenal     `json:"carga"`
	Cambios     json.RawMessage `json:"cambios"`
	Texto       string          `json:"texto"`
	Emoji       string          `json:"emoji"`
	Videos      []string        `json:"videos"`
	// MESA: mini sala de destino ("" = principal) y si cada uno puede cambiarse solo.
	Mesa  *string `json:"mesa"`
	Libre *bool   `json:"libre"`
}

type CambiosEstado struct {
	Microfono *bool `json:"microfono"`
	Camara    *bool `json:"camara"`
	Pantalla  *bool `json:"pantalla"`
	Mano      *bool `json:"mano"`
}

// Mensaje saliente genérico: tipo + campos.
type M map[string]any
